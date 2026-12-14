import assert from 'node:assert/strict';
import test from 'node:test';
import { LightConflicts, conflictPrompt, lightStats, parseLightRun, parseStages, type LightConflictsDeps, type LightRun } from '../integrations/light-conflict';
import { lightSettings } from '../integrations/light-runner';

const PR = 'https://github.com/qonekid/ms-client-dashboard-frontend/pull/1670';
const settings = lightSettings(new Map());

function world(over: { saved?: Record<string, string>; enqueue?: string; replies?: Record<string, string>; session?: string | null; ledgerFails?: boolean } = {}) {
  let runs: LightRun[] = [];
  const jobs: Array<{ ticketKey: string; prompt: string; dedupKey: string }> = [];
  const records: string[] = [];
  const ledgerCalls: string[][] = [];
  const notified: Array<{ title: string; body: string }> = [];
  let now = new Date('2026-12-09T10:31:00.000Z');
  const deps: LightConflictsDeps = {
    settings: async () => lightSettings(new Map(Object.entries(over.saved ?? {}))),
    runs: async () => runs.map((run) => ({ ...run })),
    save: async (next) => { runs = next; },
    enqueue: async (job) => { jobs.push(job); return { state: over.enqueue ?? 'done', jobId: 'job-1', reason: over.enqueue === 'dropped' ? 'already queued' : null }; },
    jobSession: async () => (over.session === undefined ? 'chat-1' : over.session),
    message: async (_sessionId, contains) => Object.values(over.replies ?? {}).find((text) => text.includes(contains)) ?? null,
    record: async (_key, detail) => { records.push(detail); },
    ledger: async (args) => {
      ledgerCalls.push(args);
      if (over.ledgerFails) throw new Error('ledger down');
    },
    notify: async (message) => { notified.push(message); },
    now: () => now,
    id: () => 'r1',
  };
  return { conflicts: new LightConflicts(deps), jobs, records, ledgerCalls, notified, runs: () => runs, setNow: (date: Date) => { now = date; } };
}

const reply = (result: string, files = 'src/a.ts,src/b.ts') => [
  'DOCK-LIGHT-STAGE r1 scout 25',
  'DOCK-LIGHT-STAGE r1 brief 15',
  'DOCK-LIGHT-STAGE r1 merge 20',
  'DOCK-LIGHT-STAGE r1 resolve 110',
  'DOCK-LIGHT-STAGE r1 verifier 75',
  'DOCK-LIGHT-STAGE r2 push 9',
  `DOCK-LIGHT-RUN r1 result=${result} files=${files}`,
].join('\n');

test('the conflict prompt merges the base branch in, never rebases or force pushes, keeps checks to changed files and holds a failed run', () => {
  const prompt = conflictPrompt({ key: 'QRD-1670', runId: 'r1', pr: PR, settings });
  assert.match(prompt, /sous-light-runner on ticket QRD-1670 \(source conflict\)/);
  assert.match(prompt, /git merge origin\/<base>/);
  assert.match(prompt, /Never rebase, never force push/);
  assert.match(prompt, /Over 3 files or 150 lines: git merge --abort, push nothing, and end with result=over-limit/);
  assert.match(prompt, /verifier and the browser check cover only the files this run changed/);
  assert.match(prompt, /failing test or type check: push nothing and end with result=tests-failed/);
  assert.match(prompt, /DOCK-LIGHT-STAGE r1 <scout\|brief\|merge\|resolve\|verifier\|browser\|push> <seconds>/);
  assert.match(prompt, /Write each stage and its time to the ledger too/);
  assert.match(prompt.split('\n').at(-1)!, /^DOCK-LIGHT-RUN r1 result=/);
});

test('stage times and the result are read from the run lines of this run only', () => {
  assert.deepEqual(parseStages(reply('pushed'), 'r1').map((stage) => [stage.name, stage.seconds]), [['scout', 25], ['brief', 15], ['merge', 20], ['resolve', 110], ['verifier', 75]]);
  assert.deepEqual(parseLightRun(reply('pushed'), 'r1')?.files, ['src/a.ts', 'src/b.ts']);
  assert.equal(parseLightRun(reply('odd'), 'r1')?.result, 'failed');
  assert.equal(parseLightRun('DOCK-LIGHT-STAGE r1 scout 25', 'r1'), null, 'no result line yet');
  assert.deepEqual(parseLightRun(reply('over-limit', '<changed files, comma separated>'), 'r1')?.files, []);
});

test('a conflict starts a light run once; the switch or the light runner off refuses it', async () => {
  const t = world();
  const out = await t.conflicts.start('QRD-1670', PR, 'gate');
  assert.equal(out.started, true);
  assert.equal(t.jobs[0].dedupKey, `light-conflict:${PR}:r1`);
  assert.equal((await t.conflicts.start('QRD-1670', PR, 'owner')).reason, 'a light run is already on this conflict');
  assert.equal(t.jobs.length, 1);
  assert.match(t.records[0], /^Light run r1 started on .*\(merge gate conflict\)$/);
  for (const saved of [{ lightForConflicts: 'false' }, { lightRunnerOn: 'false' }] as Array<Record<string, string>>) {
    const off = world({ saved });
    assert.equal((await off.conflicts.start('QRD-1670', PR, 'owner')).started, false);
    assert.equal(off.jobs.length, 0);
  }
  const dropped = world({ enqueue: 'dropped' });
  assert.deepEqual(await dropped.conflicts.start('QRD-1670', PR, 'owner'), { started: false, reason: 'already queued', run: null });
});

test('a pushed run writes its stage times to the ticket record; a failed or over-limit run is reported to the owner', async () => {
  const pushed = world({ replies: { a: reply('pushed') } });
  await pushed.conflicts.start('QRD-1670', PR, 'gate');
  await pushed.conflicts.onTurnEnded({ sessionId: 'chat-1', ticketKey: 'QRD-1670' });
  assert.equal(pushed.runs()[0].state, 'done');
  assert.equal(pushed.records[1], 'Light run r1 pushed: scout 0:25 · brief 0:15 · merge 0:20 · resolve 1:50 · verifier 1:15 · files src/a.ts, src/b.ts');
  assert.equal(pushed.notified.length, 0);
  for (const result of ['tests-failed', 'over-limit']) {
    const t = world({ replies: { a: reply(result) } });
    await t.conflicts.start('QRD-1670', PR, 'gate');
    await t.conflicts.onTurnEnded({ sessionId: 'chat-1', ticketKey: 'QRD-1670' });
    assert.equal(t.notified[0].title, `QRD-1670: light run ${result}`);
    assert.match(t.notified[0].body, /pushed|by hand/);
  }
  const quiet = world();
  await quiet.conflicts.start('QRD-1670', PR, 'gate');
  await quiet.conflicts.onTurnEnded({ sessionId: 'chat-1', ticketKey: 'QRD-1670' });
  assert.equal(quiet.runs()[0].state, 'running', 'a turn without the result line keeps the run open');
});

test('a finished run writes every parsed stage with its seconds to the ledger', async () => {
  const t = world({ replies: { a: reply('pushed') } });
  await t.conflicts.start('QRD-1670', PR, 'gate');
  await t.conflicts.onTurnEnded({ sessionId: 'chat-1', ticketKey: 'QRD-1670' });
  assert.deepEqual(t.ledgerCalls, [[
    'handoff', 'QRD-1670', 'light-run',
    'status=done',
    'summary=Light run r1 pushed: scout 25s, brief 15s, merge 20s, resolve 110s, verifier 75s',
    `evidence=${PR}`,
    'unverified=none',
  ]]);
  const blocked = world({ replies: { a: reply('tests-failed') } });
  await blocked.conflicts.start('QRD-1670', PR, 'gate');
  await blocked.conflicts.onTurnEnded({ sessionId: 'chat-1', ticketKey: 'QRD-1670' });
  assert.equal(blocked.ledgerCalls[0][3], 'status=blocked');
});

test('a finished run with no parsed stages writes a handoff that says no stage times', async () => {
  const t = world({ replies: { a: 'DOCK-LIGHT-RUN r1 result=failed files=' } });
  await t.conflicts.start('QRD-1670', PR, 'gate');
  await t.conflicts.onTurnEnded({ sessionId: 'chat-1', ticketKey: 'QRD-1670' });
  assert.equal(t.ledgerCalls[0][4], 'summary=Light run r1 failed: no stage times');
  assert.equal(t.ledgerCalls[0][6], 'unverified=no stage times');
});

test('a failing ledger write still saves the run, keeps the record and notifies the owner', async () => {
  const t = world({ replies: { a: reply('tests-failed') }, ledgerFails: true });
  await t.conflicts.start('QRD-1670', PR, 'gate');
  await t.conflicts.onTurnEnded({ sessionId: 'chat-1', ticketKey: 'QRD-1670' });
  assert.equal(t.ledgerCalls.length, 1);
  assert.equal(t.runs()[0].state, 'done');
  assert.match(t.records[1], /^Light run r1 tests-failed: /);
  assert.equal(t.notified[0].title, 'QRD-1670: light run tests-failed');
});

test('the running light run shows the stages reported so far; the average covers finished runs of the last 7 days', async () => {
  const t = world({ replies: { a: 'DOCK-LIGHT-STAGE r1 scout 25\nDOCK-LIGHT-STAGE r1 brief 15' } });
  await t.conflicts.start('QRD-1670', PR, 'gate');
  assert.deepEqual((await t.conflicts.current('QRD-1670'))?.stages, [{ name: 'scout', seconds: 25 }, { name: 'brief', seconds: 15 }]);
  assert.equal(await t.conflicts.current('QRD-1'), null);
  const run = (endedAt: string, seconds: number[]): LightRun => ({ id: endedAt, ticketKey: 'QRD-1', pr: PR, by: 'gate', state: 'done', startedAt: endedAt, endedAt, jobId: null, stages: seconds.map((value, index) => ({ name: `s${index}`, seconds: value })), files: [], result: 'pushed' });
  const now = new Date('2026-12-09T10:00:00.000Z');
  assert.deepEqual(lightStats([run('2026-12-08T10:00:00.000Z', [100, 200]), run('2026-12-07T10:00:00.000Z', [500]), run('2026-11-30T10:00:00.000Z', [9000])], now), { runs: 2, averageSeconds: 400 });
  assert.deepEqual(lightStats([], now), { runs: 0, averageSeconds: null });
});
