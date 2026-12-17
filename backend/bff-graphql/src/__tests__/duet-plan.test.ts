import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyPlanOps, approvalsLine, bugLine, buggedTickets, isQaResultComment, staleRun, buildOrder, classifyRevision, findContract, lateWaits, mergeOrder, moveItem, moveUp, openBlockers, progressOf, ticketOrEpicContract, wibDay, workableToday, type BoardTicket, type PlanRow } from '../integrations/duet-plan';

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

  it('duetProgress buckets: done is UAT CHECK or later, waiting wins over to do, every ticket has a row', () => {
    const t = (key: string, status: string, extra: Partial<BoardTicket> = {}): BoardTicket => ({ key, title: key, status, labels: [], waitsOn: [], waitKeys: [], teammate: false, since: null, reviewWait: null, ...extra });
    const progress = progressOf([
      t('QRD-1', 'UAT CHECK'), t('QRD-2', 'UAT TESTED', { labels: ['QA-DONE-PASSED'] }), t('QRD-3', 'Ready for Production'),
      t('QRD-4', 'In Progress'), t('QRD-5', 'UAT MERGED'), t('QRD-6', 'To Do'), t('QRD-7', 'To Do', { waitsOn: ['QRD-9', 'BE #1'], waitKeys: ['QRD-9'] }),
    ]);
    assert.deepEqual([progress.total, progress.done, progress.running, progress.todo, progress.waiting, progress.percent], [7, 3, 2, 1, 1, 43]);
    assert.deepEqual(progress.tickets.map((row) => row.bucket), ['done', 'done', 'done', 'running', 'running', 'todo', 'waiting']);
    assert.equal(progress.tickets[1].next, 'pindah RFP lewat status gate');
    assert.equal(progress.tickets[6].next, 'nunggu QRD-9, BE #1');
    assert.deepEqual(progress.tickets[6].waitsOn, ['QRD-9', 'BE #1']);
    assert.equal(progressOf([]).percent, 0);
  });

  it('build order puts the ticket that unblocks others first; late waits count days or a close deadline', () => {
    const t = (key: string, status: string, extra: Partial<BoardTicket> = {}): BoardTicket => ({ key, title: key, status, labels: [], waitsOn: [], waitKeys: [], teammate: false, since: null, reviewWait: null, ...extra });
    assert.deepEqual(buildOrder([t('QRD-2', 'To Do'), t('QRD-10', 'To Do'), t('QRD-3', 'To Do', { waitsOn: ['QRD-10'], waitKeys: ['QRD-10'] })]), ['QRD-10', 'QRD-2']);
    const now = new Date('2026-12-05T02:00:00Z');
    const waiting = t('QRD-1', 'To Do', { waitsOn: ['QRD-9'], waitKeys: ['QRD-9'], teammate: true, since: '2026-12-02T01:00:00Z' });
    const fresh = t('QRD-2', 'To Do', { waitsOn: ['QRD-9'], waitKeys: ['QRD-9'], teammate: true, since: '2026-12-04T20:00:00Z' });
    assert.deepEqual(lateWaits([waiting, fresh], now, null).map((row) => [row.key, row.why]), [['QRD-1', 'sudah 3 hari']]);
    assert.deepEqual(lateWaits([fresh], now, '2026-12-05T20:00:00Z').map((row) => row.why), ['deadline sprint kurang dari sehari']);
  });

  it('the urut-NN Jira label orders the build and the progress rows before any other rule', () => {
    const t = (key: string, status: string, labels: string[], extra: Partial<BoardTicket> = {}): BoardTicket => ({ key, title: key, status, labels, waitsOn: [], waitKeys: [], teammate: false, since: null, reviewWait: null, ...extra });
    const board = [t('QRD-1844', 'In Progress', ['urut-01']), t('QRD-1765', 'To Do', ['urut-05']), t('QRD-1761', 'In Progress', ['wave-1', 'urut-02']), t('QRD-1775', 'To Do', ['urut-07']), t('QRD-9', 'To Do', []), t('QRD-1882', 'To Do', ['urut-06'], { waitsOn: [], waitKeys: [] })];
    assert.deepEqual(buildOrder(board), ['QRD-1765', 'QRD-1882', 'QRD-1775', 'QRD-9']);
    assert.deepEqual(progressOf(board).tickets.map((row) => [row.key, row.urut]), [['QRD-1844', 1], ['QRD-1761', 2], ['QRD-1765', 5], ['QRD-1882', 6], ['QRD-1775', 7], ['QRD-9', null]]);
  });

  it('triage sorts a REVISION into code bug, wrong spec or environment with evidence', () => {
    const run = (tcs: Array<{ id: string; state: string; ac: number[]; note: string | null }>, failed: number, blocked = 0) => ({ run: { runId: 'r1', failed, blocked, tcs }, acCount: 7 });
    assert.equal(classifyRevision(run([{ id: 'TC014', state: 'failed', ac: [3], note: 'Copy missing' }], 1)).cause, 'code-bug');
    assert.equal(classifyRevision(run([{ id: 'TC032', state: 'failed', ac: [9], note: 'redirect' }], 1)).cause, 'spec-wrong');
    assert.equal(classifyRevision(run([{ id: 'TC019', state: 'blocked', ac: [2], note: 'executor down' }], 0, 4)).cause, 'environment');
    assert.equal(classifyRevision(run([{ id: 'TC020', state: 'failed', ac: [2], note: 'ECONNREFUSED 127.0.0.1:3000' }], 1)).cause, 'environment');
    assert.equal(classifyRevision({ comment: 'Hasil QA QRD-1: REVISION, tombol Save tidak muncul' }).cause, 'code-bug');
    assert.equal(classifyRevision({ comment: 'Hasil QA QRD-1: REVISION, server UAT 502' }).cause, 'environment');
    assert.equal(classifyRevision({}).cause, 'unknown');
    assert.match(classifyRevision(run([{ id: 'TC032', state: 'failed', ac: [], note: null }], 1)).evidence, /TC032 tests no AC of the ticket \(AC-1\.\.AC-7\)/);
  });

  it('triage reads the runner error, browser connection errors and a stale run as not a code bug', () => {
    const run = (note: string) => ({ run: { runId: 'r1', failed: 1, blocked: 0, tcs: [{ id: 'TC001', state: 'failed', ac: [1], note }] }, acCount: 7 });
    assert.equal(classifyRevision(run('page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:5173')).cause, 'environment');
    assert.equal(classifyRevision(run('vite dev server exited before the test')).cause, 'environment');
    const withError = classifyRevision({ ...run('Copy missing'), error: 'browser executor crashed' });
    assert.equal(withError.cause, 'environment');
    assert.match(withError.evidence, /browser executor crashed/);
    const stale = classifyRevision({ ...run('Copy missing'), stale: 'tested FE 304e0b5 lacks #1349' });
    assert.equal(stale.cause, 'stale');
    assert.match(stale.evidence, /rerun QA on current develop/);
  });

  it('triage reads the run log, the commit gap, the touch map and flaky TCs, and returns its reasons', () => {
    const failed = (id = 'TC001') => ({ run: { runId: 'r1', failed: 1, blocked: 0, tcs: [{ id, state: 'failed', ac: [1], note: 'Copy missing' }] }, acCount: 7 });
    const fromLog = classifyRevision({ ...failed(), logSignals: ['playwright.log: connect ECONNREFUSED 127.0.0.1:5300'] });
    assert.equal(fromLog.cause, 'environment');
    assert.match(fromLog.evidence, /log shows playwright\.log/);
    assert.ok(fromLog.reasons!.length >= 1);
    const fromGap = classifyRevision({ ...failed(), logSignals: [], stale: 'tested FE 304e0b5 lacks #1349' });
    assert.equal(fromGap.cause, 'stale');
    assert.deepEqual(fromGap.reasons, ['tested FE 304e0b5 lacks #1349', 'the run did not test the latest merge']);
    const fromTouch = classifyRevision({ ...failed(), logSignals: [], touch: { files: 5, hits: { TC001: 0 } } });
    assert.equal(fromTouch.cause, 'spec-wrong');
    assert.match(fromTouch.evidence, /TC001 touch none of the 5 files/);
    assert.equal(classifyRevision({ ...failed(), logSignals: [], touch: { files: 4, hits: { TC001: 0 } } }).cause, 'code-bug', 'fewer than 5 changed files never means a wrong spec');
    const code = classifyRevision({ ...failed(), logSignals: [], touch: { files: 5, hits: { TC001: 3 } }, flaky: ['TC009'] });
    assert.equal(code.cause, 'code-bug');
    assert.deepEqual(code.reasons, ['1 failed TC maps to AC of the ticket', 'a failed TC touches a changed file', 'no infrastructure line in the run log', 'no failed TC is flaky']);
    assert.equal(classifyRevision({ ...failed(), touch: { files: 0, hits: {} } }).reasons!.length, 1);
  });

  it('the code-bug reasons say when some failed TCs are flaky', () => {
    const tc = (id: string) => ({ id, state: 'failed', ac: [1], note: 'Copy missing' });
    const mixed = classifyRevision({ run: { runId: 'r1', failed: 2, blocked: 0, tcs: [tc('TC001'), tc('TC002')] }, acCount: 7, flaky: ['TC001'] });
    assert.equal(mixed.cause, 'code-bug');
    assert.ok(mixed.reasons!.includes('not every failed TC is flaky (TC001 is)'));
    assert.ok(!mixed.reasons!.includes('no failed TC is flaky'));
  });

  it('a failed TC that is flaky is quarantined, not a code bug; a mixed failure still is one', () => {
    const tc = (id: string) => ({ id, state: 'failed', ac: [1], note: 'Copy missing' });
    const run = (ids: string[]) => ({ run: { runId: 'r1', failed: ids.length, blocked: 0, tcs: ids.map(tc) }, acCount: 7 });
    const quarantined = classifyRevision({ ...run(['TC001', 'TC002']), flaky: ['TC001', 'TC002'] });
    assert.equal(quarantined.cause, 'environment');
    assert.match(quarantined.evidence, /flaky, quarantined: TC001, TC002/);
    assert.equal(classifyRevision({ ...run(['TC001', 'TC002']), flaky: ['TC001'] }).cause, 'code-bug');
    assert.equal(classifyRevision({ ...run(['TC001']) }).cause, 'code-bug', 'quarantine off passes no flaky list');
  });

  it('a partial run is no REVISION bug, like a smoke run', () => {
    const qa = { 'QRD-2': { runId: '20261203T091000Z', verdict: 'REVISION', state: 'done', smoke: false, failed: 2, partial: true }, 'QRD-3': { runId: '20261203T091100Z', verdict: 'REVISION', state: 'done', smoke: false, failed: 1, partial: false } };
    assert.deepEqual(buggedTickets([], qa).map((bug) => bug.key), ['QRD-3']);
  });

  it('a run started before the latest merge is stale; one after it is not', () => {
    const merge = new Date('2026-12-02T05:00:00.000Z');
    assert.match(staleRun({ runId: 'r1', startedAt: '2026-12-02T04:00:00.000Z' }, 'QRD-1001', merge, null)!, /started before the latest merge/);
    assert.equal(staleRun({ runId: 'r2', startedAt: '2026-12-02T06:00:00.000Z' }, 'QRD-1001', merge, null), null);
    assert.equal(staleRun({ runId: 'r2', startedAt: '2026-12-02T06:00:00.000Z' }, 'QRD-1001', merge, 'tested BE abc lacks #7'), 'tested BE abc lacks #7');
  });

  it('a comment written by the owner, or not starting like a QA result, is not a QA finding', () => {
    const text = 'Hasil QA QRD-1001: REVISION, QRD-1001-TC001 [Failed] tombol hilang';
    assert.equal(isQaResultComment({ text, authorId: 'qa-bot' }, 'owner'), true);
    assert.equal(isQaResultComment({ text, authorId: 'owner' }, 'owner'), false);
    assert.equal(isQaResultComment({ text: `Laptop: earlier QA said\n${text}`, authorId: 'qa-bot' }, 'owner'), false);
    assert.equal(isQaResultComment({ text, authorId: 'owner' }, null), true);
    assert.equal(isQaResultComment({ text: `@QA ${text}`, authorId: 'qa-bot' }, 'owner'), true);
    assert.equal(isQaResultComment({ text: `🔴 ${text}`, authorId: 'qa-bot' }, 'owner'), true);
    assert.equal(isQaResultComment({ text: `Owner note: ${text}`, authorId: 'qa-bot' }, 'owner'), false);
    assert.equal(classifyRevision({ comment: `Laptop: earlier QA said ${text}` }).cause, 'unknown');
  });

  it('a bug line carries its triage and the QA comment path; approvals read BE 1/2, FE 2/2', () => {
    const bug = { key: 'QRD-1001', why: 'QA comment on Jira', kind: 'Fix UAT' as const, signal: 'qa-comment:9' };
    const line = bugLine(bug, { cause: 'environment', evidence: 'net::ERR_CONNECTION_REFUSED' }, '/tmp/duet-qa/QRD-1001.txt');
    assert.equal(line, 'QRD-1001: QA comment on Jira; triage: environment (net::ERR_CONNECTION_REFUSED); QA comment text: /tmp/duet-qa/QRD-1001.txt');
    assert.equal(bugLine(bug, null, null), 'QRD-1001: QA comment on Jira');
    assert.equal(approvalsLine([{ side: 'be', number: 1, have: 1, needed: 2 }, { side: 'fe', number: 2, have: 2, needed: 2 }]), 'BE 1/2, FE 2/2');
  });
});
