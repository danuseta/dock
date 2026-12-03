import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyPlanOps, buggedTickets, findContract, mergeOrder, moveItem, moveUp, openBlockers, ticketOrEpicContract, wibDay, workableToday, type PlanRow } from '../integrations/duet-plan';

const row = (id: string, position: number, locked = false, ticketKey: string | null = null): PlanRow => ({
  id, position, kind: 'Fix', ticketKey, title: `item ${id}`, why: '', after: null, weight: 'heavy', state: 'queued', locked,
  gate: null, mergeOrder: null, mergeText: null, removed: false, updatedBy: 'duet',
});
const order = (items: PlanRow[]) => items.filter((item) => !item.removed).sort((a, b) => a.position - b.position).map((item) => item.id);
let n = 0;
const newId = () => `new${++n}`;

describe('duet plan', () => {
  it('Duet never edits, removes or moves a locked item', () => {
    const items = [row('a', 0), row('b', 1, true, 'QRD-2'), row('c', 2)];
    const applied = applyPlanOps(items, [
      { op: 'upsert', id: 'b', ticketKey: 'QRD-2', kind: 'Fix', title: 'renamed', why: '', weight: 'heavy', state: 'done', after: null, gate: null, mergeOrder: null, mergeText: null },
      { op: 'remove', id: 'b' },
      { op: 'order', ids: ['c', 'b', 'a'] },
    ], 'duet', newId);
    const b = applied.items.find((item) => item.id === 'b')!;
    assert.equal(b.title, 'item b');
    assert.equal(b.removed, false);
    assert.deepEqual(order(applied.items), ['c', 'b', 'a']);
    assert.equal(applied.refused.length, 3);
  });

  it('order keeps locked items at their positions', () => {
    const items = [row('a', 0, true), row('b', 1), row('c', 2), row('d', 3, true), row('e', 4)];
    const applied = applyPlanOps(items, [{ op: 'order', ids: ['e', 'c', 'b'] }], 'duet', newId);
    assert.deepEqual(order(applied.items), ['a', 'e', 'c', 'd', 'b']);
  });

  it('upserts by ticket and kind, appends new items', () => {
    const items = [row('a', 0, false, 'QRD-1')];
    const applied = applyPlanOps(items, [
      { op: 'upsert', id: null, ticketKey: 'QRD-1', kind: 'Fix', title: 'Fix 1', why: 'QA', weight: 'heavy', state: 'running', after: null, gate: null, mergeOrder: null, mergeText: null },
      { op: 'upsert', id: null, ticketKey: 'QRD-2', kind: 'QA', title: 'QA 2', why: '', weight: 'light', state: 'queued', after: null, gate: null, mergeOrder: null, mergeText: null },
    ], 'duet', newId);
    assert.equal(applied.items.length, 2);
    assert.equal(applied.items[0].title, 'Fix 1');
    assert.equal(applied.items[1].position, 1);
  });

  it('developer moves refuse locked items and crossing them', () => {
    const items = [row('a', 0), row('b', 1, true), row('c', 2), row('d', 3)];
    assert.throws(() => moveItem(items, 'b', 0), /locked item keeps/);
    assert.throws(() => moveItem(items, 'c', 0), /crosses a locked/);
    const moved = moveItem(items, 'd', 2);
    assert.deepEqual(order(moved), ['a', 'b', 'd', 'c']);
    assert.equal(moved.find((item) => item.id === 'd')!.updatedBy, 'developer');
  });

  it('moveUp puts a fix first among the free items', () => {
    const items = [row('a', 0, true), row('b', 1), row('c', 2)];
    assert.deepEqual(order(moveUp(items, 'c')), ['a', 'c', 'b']);
  });

  it('workable today holds blocked, AC-less and contract-less tickets with reasons', () => {
    const base = { title: 't', status: 'In Progress', sprintState: 'ACTIVE', acceptanceCriteria: '- AC 1', blockedBy: [] as string[], contract: true };
    const result = workableToday([
      { ...base, key: 'QRD-1' },
      { ...base, key: 'QRD-2', blockedBy: ['QRD-9'] },
      { ...base, key: 'QRD-3', acceptanceCriteria: '' },
      { ...base, key: 'QRD-4', contract: false },
      { ...base, key: 'QRD-5', sprintState: 'FUTURE' },
      { ...base, key: 'QRD-6', status: 'Done' },
    ], (key) => (key === 'QRD-9' ? 'waits BE #1552' : null));
    assert.deepEqual(result.workable.map((ticket) => ticket.key), ['QRD-1']);
    assert.deepEqual(result.held, [
      { key: 'QRD-2', reason: 'waits BE #1552' },
      { key: 'QRD-3', reason: 'AC missing' },
      { key: 'QRD-4', reason: 'no contract found' },
    ]);
  });

  it('a blocker a teammate already merged does not hold the ticket; one still in progress does', () => {
    const base = { title: 't', status: 'In Progress', sprintState: 'ACTIVE', acceptanceCriteria: '- AC 1', contract: true };
    const teammates: Record<string, string> = { 'QRD-1635': 'UAT MERGED', 'QRD-1642': 'Done / MERGED', 'QRD-1569': 'In Progress', 'QRD-1570': 'UAT BUG / Improvement' };
    const statusOf = (key: string) => teammates[key] ?? null;
    const result = workableToday([
      { ...base, key: 'QRD-1653', blockedBy: openBlockers(['QRD-1635', 'QRD-1642'], statusOf) },
      { ...base, key: 'QRD-1584', blockedBy: openBlockers(['QRD-1569'], statusOf) },
      { ...base, key: 'QRD-1585', blockedBy: openBlockers(['QRD-1570', 'QRD-1999'], statusOf) },
    ]);
    assert.deepEqual(result.workable.map((ticket) => ticket.key), ['QRD-1653']);
    assert.deepEqual(result.held, [
      { key: 'QRD-1584', reason: 'waits QRD-1569' },
      { key: 'QRD-1585', reason: 'waits QRD-1570, waits QRD-1999' },
    ]);
  });

  it('tickets waiting on QA are neither workable nor held without a real blocker', () => {
    const base = { title: 't', sprintState: 'ACTIVE', acceptanceCriteria: '', blockedBy: [] as string[], contract: false };
    const result = workableToday([
      { ...base, key: 'QRD-1', status: 'UAT MERGED' },
      { ...base, key: 'QRD-2', status: 'UAT CHECK' },
      { ...base, key: 'QRD-3', status: 'UAT MERGED', blockedBy: ['QRD-9'] },
      { ...base, key: 'QRD-4', status: 'UAT BUG / Improvement' },
    ]);
    assert.deepEqual(result.workable, []);
    assert.deepEqual(result.held, [
      { key: 'QRD-3', reason: 'waits QRD-9' },
      { key: 'QRD-4', reason: 'AC missing; no contract found' },
    ]);
  });

  it('finds the contract from a linked page, then a CQL search for the key, contract or RFC titles only', async () => {
    const searched: string[] = [];
    const titles: Record<string, string> = { '111': 'Design notes', '510754830': 'Agent Hub contract (QRD-1634) · §2' };
    const pages = {
      page: async (id: string) => (titles[id] ? { id, title: titles[id] } : null),
      search: async (cql: string) => {
        searched.push(cql);
        return cql.includes('QRD-1700') ? [{ id: '7', title: 'Standup notes' }, { id: '8', title: 'RFC 022 playbook runs' }] : [];
      },
    };
    assert.equal(await findContract('QRD-1634', JSON.stringify({ description: 'see https://x.atlassian.net/wiki/spaces/Q/pages/111/Design and /pages/510754830/Agent' }), pages), '510754830');
    assert.deepEqual(searched, []);
    assert.equal(await findContract('QRD-1700', '{}', pages), '8');
    assert.deepEqual(searched, ['type = page AND text ~ "QRD-1700" ORDER BY lastmodified DESC']);
    assert.equal(await findContract('QRD-1701', JSON.stringify({ description: '/pages/111/Design' }), pages), null);
  });

  it('falls back to the epic contract when the ticket has none', async () => {
    const pages = {
      page: async (id: string) => (id === '509902849' ? { id, title: 'V3 Playbook contract' } : null),
      search: async () => [],
    };
    const fields: Record<string, string> = {
      'QRD-1653': JSON.stringify([{ parent: { key: 'QRD-1600' } }, []]),
      'QRD-1600': JSON.stringify([{}, [{ globalId: 'appId=abc&pageId=509902849', object: { url: 'https://x.atlassian.net/wiki/pages/viewpage.action?pageId=509902849' } }]]),
    };
    const issue = async (key: string) => ({ id: await findContract(key, fields[key] ?? '{}', pages), parent: key === 'QRD-1653' ? 'QRD-1600' : null });
    assert.equal(await ticketOrEpicContract('QRD-1653', issue), '509902849');
    assert.equal(await ticketOrEpicContract('QRD-1700', issue), null);
  });

  it('merge order: BE before FE, then blocking most, then ready', () => {
    const pr = (url: string, side: 'be' | 'fe', number: number, ready = true) => ({ url, side, number, checks: ready ? 'passing' : 'pending', approved: ready, merged: false });
    const steps = mergeOrder([
      { ticketKey: 'QRD-3', prs: [pr('u3', 'fe', 1343)], blocks: 0 },
      { ticketKey: 'QRD-1', prs: [pr('u1f', 'fe', 1350), pr('u1b', 'be', 1568)], blocks: 1 },
      { ticketKey: 'QRD-2', prs: [pr('u2', 'be', 1570, false)], blocks: 3 },
    ]);
    assert.deepEqual(steps.map((step) => step.ticketKey), ['QRD-2', 'QRD-1', 'QRD-3']);
    assert.equal(steps[1].mergeText, 'merge 2/3: BE #1568 then FE #1350');
    assert.equal(steps[0].ready, false);
  });

  it('bugged tickets come from UAT BUG, a REVISION run and impact hits', () => {
    const bugs = buggedTickets(
      [{ key: 'QRD-1', status: 'UAT BUG / Improvement' }, { key: 'QRD-2', status: 'In Progress' }],
      { 'QRD-2': { runId: '20261203-0910', verdict: 'REVISION', state: 'done', smoke: false, failed: 2 }, 'QRD-3': { runId: 'x', verdict: 'REVISION', state: 'done', smoke: true, failed: 1 } },
      [{ key: 'QRD-4', by: 'QRD-1582' }],
    );
    assert.deepEqual(bugs.map((bug) => [bug.key, bug.kind]), [['QRD-1', 'Fix UAT'], ['QRD-2', 'Fix'], ['QRD-4', 'Fix']]);
  });

  it('WIB day turns at 17:00 UTC', () => {
    assert.equal(wibDay(new Date('2026-12-02T16:59:00Z')), '2026-12-02');
    assert.equal(wibDay(new Date('2026-12-02T17:00:00Z')), '2026-12-03');
  });
});
