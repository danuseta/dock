import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseDuetReply } from '../integrations/duet-protocol';
import { UatReady, retryBrakeReason, uatReadyFacts, uatReadyMessage, uatReadySignature, type MergedPull, type FinishedRun, type UatReadyDeps } from '../integrations/duet-uat-ready';
import { newestRun, type QaRun } from '../integrations/qa-local';

const OWN_BE = 'https://github.com/qonekid/ms-admin-worker-backend/pull/1552';
const OWN_FE = 'https://github.com/qonekid/ms-client-dashboard-frontend/pull/1348';
const OTHER_FE = 'https://github.com/qonekid/ms-client-dashboard-frontend/pull/1352';

const run = (over: Partial<QaRun> = {}): QaRun => ({
  key: 'QRD-1', runId: '20261202T071800Z', state: 'done', step: 'judge', steps: [], tcs: [], verdict: 'LOLOS', rule: null, followsFe: null, smoke: false,
  passed: 13, failed: 0, blocked: 0, error: null, startedAt: '2026-12-02T07:18:00.000Z', updatedAt: null, finishedAt: null, ...over,
});

function world(over: { runs?: Record<string, QaRun | null>; merge?: string | null; merged?: MergedPull[]; files?: Record<string, string[] | null>; status?: string; gap?: string | null; finished?: FinishedRun[]; brakeOff?: boolean; partial?: number } = {}) {
  const runs = over.runs ?? { 'QRD-1': run() };
  const files: Record<string, string[] | null> = { [OWN_BE]: ['src/tool/service.ts'], [OWN_FE]: ['src/tool/Editor.tsx'], [OTHER_FE]: ['src/other/Page.tsx'], ...over.files };
  const listed: string[] = [];
  const deps: UatReadyDeps = {
    tickets: async () => [...Object.keys(runs).map((key) => ({ key, status: over.status ?? 'UAT MERGED' })), { key: 'QRD-9', status: 'In Progress' }],
    latestRun: (key) => runs[key] ?? null,
    lastMergeAt: async () => (over.merge === null ? null : new Date(over.merge ?? '2026-12-02T03:14:00.000Z')),
    testedGap: async () => over.gap ?? null,
    pulls: async () => [OWN_BE, OWN_FE],
    mergedPulls: async (owner, repo) => {
      listed.push(`${owner}/${repo}`);
      return (over.merged ?? []).filter((pr) => pr.repo === repo);
    },
    changedFiles: async (url) => (url in files ? files[url] : []),
    ...(over.finished ? { finishedRuns: () => over.finished! } : {}),
    ...(over.partial !== undefined ? { partialRun: () => over.partial! } : {}),
    ...(over.brakeOff ? { retryBrake: async () => false } : {}),
  };
  return { ready: new UatReady(deps), listed };
}

const otherFe = (mergedAt: string): MergedPull => ({ url: OTHER_FE, number: 1352, repo: 'ms-client-dashboard-frontend', mergedAt });

describe('UatReady', () => {
  it('a UAT BUG ticket whose fix merged after the QA UAT result is ready without a local QA run; an older merge or no result leaves it out', async () => {
    const fix = (failed: string | null, merge: string | null) => new UatReady({
      tickets: async () => [{ key: 'QRD-2', status: 'UAT BUG / Improvement' }],
      latestRun: () => null,
      lastMergeAt: async () => (merge ? new Date(merge) : null),
      testedGap: async () => null,
      pulls: async () => [],
      mergedPulls: async () => [],
      changedFiles: async () => [],
      uatFailedAt: async () => (failed ? new Date(failed) : null),
    }).report();
    const [row] = await fix('2026-12-16T08:56:00.000Z', '2026-12-17T03:43:00.000Z');
    assert.deepEqual([row.key, row.kind, row.runId], ['QRD-2', 'ready', null]);
    assert.match(row.why, /QA UAT checks it, no local QA/);
    assert.deepEqual(await fix('2026-12-17T08:56:00.000Z', '2026-12-17T03:43:00.000Z'), []);
    assert.deepEqual(await fix(null, '2026-12-17T03:43:00.000Z'), []);
    assert.deepEqual(await fix('2026-12-16T08:56:00.000Z', null), []);
  });

  it('a partial run is never ready or a rerun: it names the TCs without a spec', async () => {
    const [row] = await world({ partial: 3 }).ready.report();
    assert.deepEqual(row, { key: 'QRD-1', kind: 'not-ready', runId: '20261202T071800Z', why: 'partial run: 3 TC without a spec (QA run 02 Dec 14:18)' });
    assert.equal((await world({ partial: 0 }).ready.report())[0].kind, 'ready');
  });

  it('a LOLOS run after the last merge with nothing merged on it after is ready; other statuses are left out', async () => {
    const t = world({ merged: [otherFe('2026-12-02T09:00:00.000Z')] });
    assert.deepEqual(await t.ready.report(), [{ key: 'QRD-1', kind: 'ready', runId: '20261202T071800Z', why: 'QA LOLOS 13/13 02 Dec 14:18, nothing merged on it after' }]);
    assert.deepEqual(t.listed, ['qonekid/ms-admin-worker-backend', 'qonekid/ms-client-dashboard-frontend'], 'one list per repository of the own pull requests');
    assert.deepEqual(await world({ status: 'UAT CHECK' }).ready.report(), []);
  });

  it('a LOLOS run before the ticket\'s own last merge is stale: rerun', async () => {
    const [row] = await world({ merge: '2026-12-02T08:00:00.000Z' }).ready.report();
    assert.equal(row.kind, 'rerun');
    assert.equal(row.why, 'QA run 02 Dec 14:18 is older than its own merge 02 Dec 15:00');
  });

  it('an ESCALATED run with no failed TC, blocked only on a test account or test data, is ready; a dependency or failed TC is not', async () => {
    const tc = (id: string, state: 'passed' | 'blocked' | 'failed', note: string | null = null) => ({ id, title: id, ac: [], state, seconds: null, video: null, note });
    const setup = run({ verdict: 'ESCALATED', passed: 21, blocked: 1, tcs: [tc('TC001', 'passed'), tc('TC009', 'blocked', '[DATA_PRASYARAT] Anggota Sinta tidak ada di workspace lokal')] });
    const [ready] = await world({ runs: { 'QRD-1': setup } }).ready.report();
    assert.equal(ready.kind, 'ready');
    assert.equal(ready.why, 'QA 0 failed, 1 blocked on test account/data 21/2 02 Dec 14:18, nothing merged on it after');
    const dependency = run({ verdict: 'ESCALATED', passed: 21, blocked: 1, tcs: [tc('TC009', 'blocked', '[DEPENDENSI] Fitur tidak ada di develop')] });
    assert.equal((await world({ runs: { 'QRD-1': dependency } }).ready.report())[0].kind, 'not-ready');
    const failed = run({ verdict: 'ESCALATED', passed: 20, failed: 1, blocked: 1, tcs: [tc('TC002', 'failed', 'x'), tc('TC009', 'blocked', '[AKUN_KEDUA] x')] });
    assert.equal((await world({ runs: { 'QRD-1': failed } }).ready.report())[0].kind, 'not-ready');
  });

  it('a pull request of another ticket merged after the run on a file of this ticket: rerun, naming the PR and the file', async () => {
    const t = world({ merged: [otherFe('2026-12-02T09:00:00.000Z')], files: { [OTHER_FE]: ['src/other/Page.tsx', 'src/tool/Editor.tsx'] } });
    const [row] = await t.ready.report();
    assert.equal(row.kind, 'rerun');
    assert.equal(row.why, 'QA run 02 Dec 14:18 was before ms-client-dashboard-frontend #1352 merged 02 Dec 16:00, which changed src/tool/Editor.tsx');
  });

  it('the same overlap merged before the run, or the ticket\'s own pull request, does not count', async () => {
    const before = world({ merged: [otherFe('2026-12-02T07:00:00.000Z')], files: { [OTHER_FE]: ['src/tool/Editor.tsx'] } });
    assert.equal((await before.ready.report())[0].kind, 'ready');
    const own = world({ merged: [{ url: OWN_FE, number: 1348, repo: 'ms-client-dashboard-frontend', mergedAt: '2026-12-02T09:00:00.000Z' }] });
    assert.equal((await own.ready.report())[0].kind, 'ready');
  });

  it('a run that started after the merge but tested commits without the own fix of the ticket: rerun', async () => {
    const [row] = await world({ gap: 'tested FE 304e0b5d6 lacks #1349' }).ready.report();
    assert.deepEqual(row, { key: 'QRD-1', kind: 'rerun', runId: '20261202T071800Z', why: 'tested FE 304e0b5d6 lacks #1349' });
  });

  it('a later pull request that removed a file of this ticket counts as an overlap', async () => {
    const t = world({ merged: [otherFe('2026-12-02T09:00:00.000Z')], files: { [OWN_FE]: ['src/tool/custom-tool-editor.tsx'], [OTHER_FE]: ['src/tool/custom-tool-editor.tsx'] } });
    assert.equal((await t.ready.report())[0].kind, 'rerun');
  });

  it('files GitHub cannot read leave the ticket not ready instead of ready', async () => {
    const [row] = await world({ merged: [otherFe('2026-12-02T09:00:00.000Z')], files: { [OTHER_FE]: null } }).ready.report();
    assert.equal(row.kind, 'not-ready');
    assert.match(row.why, /could not read the files of ms-client-dashboard-frontend #1352/);
  });

  it('REVISION, ESCALATED, a cut-off run, a running run and no run are not ready, each with why', async () => {
    const t = world({ runs: {
      'QRD-1': run({ verdict: 'REVISION', passed: 6, failed: 3, tcs: Array.from({ length: 9 }, (_, i) => ({ id: `TC${i}`, title: '', ac: [], state: i < 3 ? 'failed' as const : 'passed' as const, seconds: null, video: null, note: null })) }),
      'QRD-2': run({ verdict: 'ESCALATED', tcs: [{ id: 'TC1', title: '', ac: [], state: 'blocked', seconds: null, video: null, note: 'needs a second WhatsApp number' }] }),
      'QRD-3': run({ state: 'failed', verdict: null, error: 'The run stopped before it wrote a result' }),
      'QRD-4': run({ verdict: null }),
      'QRD-5': run({ state: 'running', verdict: null }),
      'QRD-6': null,
    } });
    assert.deepEqual((await t.ready.report()).map((row) => [row.key, row.kind, row.why]), [
      ['QRD-1', 'not-ready', 'REVISION 3/9 failed (QA run 02 Dec 14:18)'],
      ['QRD-2', 'not-ready', 'ESCALATED: needs a second WhatsApp number (QA run 02 Dec 14:18)'],
      ['QRD-3', 'not-ready', 'QA run 02 Dec 14:18 was cut off: The run stopped before it wrote a result'],
      ['QRD-4', 'not-ready', 'QA run 02 Dec 14:18 was cut off: no status line'],
      ['QRD-5', 'not-ready', 'QA run 02 Dec 14:18 is still running'],
      ['QRD-6', 'not-ready', 'no QA run'],
    ]);
  });

  it('the newest run is picked by folder name, not by modification time', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uat-ready-'));
    try {
      const old = '20261201T020000Z';
      const fresh = '20261202T071800Z';
      fs.mkdirSync(path.join(dir, fresh));
      fs.mkdirSync(path.join(dir, old));
      fs.utimesSync(path.join(dir, fresh), new Date('2026-12-02T07:30:00Z'), new Date('2026-12-02T07:30:00Z'));
      fs.utimesSync(path.join(dir, old), new Date('2026-12-03T01:00:00Z'), new Date('2026-12-03T01:00:00Z'));
      const byMtime = fs.readdirSync(dir).sort((a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs);
      assert.equal(byMtime[0], old, 'video pruning made the old run look newest');
      assert.equal(newestRun(byMtime), fresh);
      assert.equal(newestRun([...byMtime, 'notes.txt']), fresh);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the signature changes with the set and the run ids only', () => {
    const a = [{ key: 'QRD-1', kind: 'ready' as const, runId: 'r1', why: 'x' }];
    assert.equal(uatReadySignature(a), uatReadySignature([{ ...a[0], why: 'y' }]));
    assert.notEqual(uatReadySignature(a), uatReadySignature([{ ...a[0], runId: 'r2' }]));
    assert.notEqual(uatReadySignature(a), uatReadySignature([{ ...a[0], kind: 'rerun' }]));
    assert.deepEqual(uatReadyFacts(a), ['QRD-1 ready for UAT CHECK: x']);
  });

  it('one ready ticket gets its Move button only; the Move and Rerun ops are status UAT CHECK and qa', () => {
    const { actions } = uatReadyMessage([
      { key: 'QRD-1', kind: 'ready', runId: 'r1', why: 'x' },
      { key: 'QRD-2', kind: 'rerun', runId: 'r2', why: 'y' },
    ]);
    assert.deepEqual(actions.map((action) => [action.id, action.op]), [
      ['uat-move-QRD-1', { type: 'status', ticketKey: 'QRD-1', target: 'UAT CHECK' }],
      ['uat-rerun-QRD-2', { type: 'qa', ticketKey: 'QRD-2', prs: [] }],
    ]);
  });

  it('Duet cannot put a uat-* button on its own message', () => {
    const parsed = parseDuetReply('```duet\n{"say":[{"text":"x","actions":[{"id":"uat-move-all","label":"Move all"}]}]}\n```');
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.reply.say[0].actions, []);
    assert.match(parsed.reply.refused[0], /kept for DOCK's own buttons/);
  });

  it('G0-3: a stale run is not rerun a third time when the last two runs were identical on the same commit', async () => {
    const pair = (second: Partial<QaRun> = {}, commit = 'aaa:bbb'): FinishedRun[] => [{ run: run({ runId: '20261202T071800Z' }), commit: 'aaa:bbb' }, { run: run({ runId: '20261201T071800Z', ...second }), commit }];
    const stale = { merge: '2026-12-02T08:00:00.000Z' };
    const [braked] = await world({ ...stale, finished: pair() }).ready.report();
    assert.equal(braked.kind, 'not-ready');
    assert.match(braked.why, /^retry brake: the last two runs \(20261201T071800Z, 20261202T071800Z\) gave LOLOS 13\/0\/0 on the same commit; QA run/);
    assert.equal((await world({ ...stale, finished: pair({ passed: 12 }) }).ready.report())[0].kind, 'rerun', 'different counts');
    assert.equal((await world({ ...stale, finished: pair({}, 'ccc:bbb') }).ready.report())[0].kind, 'rerun', 'different commit');
    assert.equal((await world({ ...stale, finished: pair({ verdict: 'REVISION' }) }).ready.report())[0].kind, 'rerun', 'different verdict');
    assert.equal((await world({ ...stale, finished: pair(), brakeOff: true }).ready.report())[0].kind, 'rerun', 'setting off');
    assert.equal((await world({ ...stale, finished: pair().slice(0, 1) }).ready.report())[0].kind, 'rerun', 'one run is no pattern');
    assert.equal(retryBrakeReason([{ run: run(), commit: null }, { run: run(), commit: null }]), null, 'unknown commit never brakes');
  });
});

