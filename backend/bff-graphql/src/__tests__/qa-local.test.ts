import assert from 'node:assert';
import test from 'node:test';
import { DEAD_RUN, MAX_FIX_ROUNDS, QaAuto, preparingRun, isRunVideo, newestRun, parseProgress, parseQaFix, parseResults, parseTestedHeads, procReaderFrom, runnerPid, qaFixText, qaLocalRows, qaNotRunRows, qaPrompt, readTrigger, revisionPrompt, runPullRequests, type QaAutoDeps, type QaRun, type QaTrigger } from '../integrations/qa-local';
import type { RunPullRequest } from '../integrations/orchestrator';

const NOW = new Date('2026-11-04T08:00:00.000Z');
const BE = 'https://github.com/qonekid/ms-admin-worker-backend/pull/1300';
const FE = 'https://github.com/qonekid/ms-client-dashboard-frontend/pull/1400';
const pr = (url: string): RunPullRequest => ({ url, number: Number(url.split('/').pop()), repo: 'qonekid/x', status: 'open' });

const progress = (extra: Record<string, unknown> = {}) => JSON.stringify({
  key: 'QRD-1286',
  runId: '20261104T071926Z',
  pid: 4242,
  state: 'running',
  step: 'tests',
  steps: [{ id: 'stack', label: 'Stack', state: 'done' }, { id: 'tests', label: 'Tests', state: 'running' }],
  tcs: [
    { id: 'QRD-1286-TC001', title: 'own avatar', ac: [1], state: 'passed', seconds: 23.4, video: 'videos/QRD-1286-TC001.webm', note: null },
    { id: 'QRD-1286-TC002', title: 'two tabs', ac: [1], state: 'running', seconds: null, video: null, note: null },
    { id: 'QRD-1286-TC008', title: 'manual', ac: [4], state: 'skipped', seconds: null, video: null, note: 'manual' },
  ],
  startedAt: '2026-11-04T07:19:26.000Z',
  updatedAt: '2026-11-04T07:21:00.000Z',
  ...extra,
});

test('a running progress file reads as running while its process lives', () => {
  const run = parseProgress(progress(), () => true);
  assert.ok(run);
  assert.strictEqual(run.state, 'running');
  assert.strictEqual(run.step, 'tests');
  assert.deepStrictEqual(run.tcs.map((tc) => tc.state), ['passed', 'running', 'skipped']);
  assert.deepStrictEqual([run.passed, run.failed, run.blocked], [1, 0, 1]);
});

test('a running progress file whose process is gone reads as failed', () => {
  const run = parseProgress(progress(), () => false);
  assert.strictEqual(run?.state, 'failed');
  assert.strictEqual(run?.error, 'The run stopped before it wrote a result');
});

test('a finished progress file keeps its verdict and rule', () => {
  const run = parseProgress(progress({ state: 'done', verdict: 'ESCALATED', rule: 'J-ESCALATED' }), () => false);
  assert.strictEqual(run?.state, 'done');
  assert.strictEqual(run?.verdict, 'ESCALATED');
  assert.strictEqual(run?.rule, 'J-ESCALATED');
});

test('a triage stop of a BE ticket that follows its FE pair reads FOLLOWS_FE with the FE key and status, from progress and from results', () => {
  const run = parseProgress(progress({ state: 'done', verdict: 'FOLLOWS_FE', rule: 'J-FOLLOWS-FE', tcs: [], followsFe: { key: 'qrd-1582', status: 'To Do' } }), () => false);
  assert.strictEqual(run?.verdict, 'FOLLOWS_FE');
  assert.deepStrictEqual(run?.followsFe, { key: 'QRD-1582', status: 'To Do' });
  assert.deepStrictEqual([run?.passed, run?.failed, run?.blocked], [0, 0, 0]);
  const old = parseResults(JSON.stringify({ key: 'QRD-1579', runId: '20261123T131851Z', verdict: { prediction: 'FOLLOWS_FE', rule: 'J-FOLLOWS-FE' }, followsFe: { key: 'QRD-1582', status: null }, tcs: [] }));
  assert.deepStrictEqual(old?.followsFe, { key: 'QRD-1582', status: null });
  assert.strictEqual(parseProgress(progress({ followsFe: { key: 'not a key' } }), () => true)?.followsFe, null);
  assert.strictEqual(parseProgress(progress(), () => true)?.followsFe, null);
});

test('a progress file that is not JSON, or has no key, is no run', () => {
  assert.strictEqual(parseProgress('{', () => true), null);
  assert.strictEqual(parseProgress(JSON.stringify({ runId: 'x' }), () => true), null);
});

test('a run from before progress.json reads from results.json', () => {
  const run = parseResults(JSON.stringify({
    key: 'QRD-1286',
    runId: '20261104T040500Z',
    startedAt: '2026-11-04T04:05:00.000Z',
    finishedAt: '2026-11-04T04:12:00.000Z',
    verdict: { prediction: 'ESCALATED', rule: 'J-ESCALATED' },
    infraError: null,
    tcs: [
      { id: 'QRD-1286-TC001', title: 't1', ac: [1], qaStatus: 'Passed', durationMs: 2000, video: 'videos/a.webm', notes: null },
      { id: 'QRD-1286-TC002', title: 't2', ac: [2], qaStatus: 'Failed', durationMs: 1000, video: null, finding: 'avatar shown\nmore' },
      { id: 'QRD-1286-TC003', title: 't3', ac: [3], qaStatus: 'Blocked', durationMs: 0, video: null, notes: 'setup failed' },
    ],
  }));
  assert.ok(run);
  assert.strictEqual(run.state, 'done');
  assert.deepStrictEqual(run.tcs.map((tc) => tc.state), ['passed', 'failed', 'blocked']);
  assert.strictEqual(run.tcs[0].seconds, 2);
  assert.strictEqual(run.tcs[1].note, 'avatar shown');
  assert.strictEqual(run.verdict, 'ESCALATED');
});

test('the newest run folder wins and other names are ignored', () => {
  assert.strictEqual(newestRun(['20261104T040500Z', 'notes', '20261104T071926Z', '20261104T070645Z']), '20261104T071926Z');
  assert.strictEqual(newestRun(['tmp']), null);
});

test('only webm files under videos/ are served', () => {
  assert.ok(isRunVideo('videos/QRD-1286-TC001.webm'));
  assert.ok(!isRunVideo('videos/../results.json'));
  assert.ok(!isRunVideo('auth/local.json'));
  assert.ok(!isRunVideo('videos/.hidden.webm'));
});

test('the pull requests of a run are deduplicated and sorted', () => {
  assert.deepStrictEqual(runPullRequests({ pullRequests: [pr(FE), pr(BE), pr(FE)] }), [BE, FE]);
});

test('the QA prompt names the ticket, the command and what it must not touch', () => {
  const prompt = qaPrompt('QRD-1286', [BE]);
  assert.match(prompt, /QRD-1286 setelah PR https:/);
  assert.match(prompt, /Agent step" v2 di ~\/\.claude\/kit\/qa-local\/README\.md/);
  assert.match(prompt, /qonflo-qa-local QRD-1286/);
  assert.match(prompt, /Dilarang: menulis ke ~\/qa, UAT, Jira/);
  assert.match(prompt, /deploy-gate\.cjs QRD-1286/);
  assert.match(prompt, /UAT CHECK setelah QA lokal lolos DAN deploy-gate menjawab ready/);
});

test('with a QA sandbox the run commands carry QA_SANDBOX_SLOT; without one they stay as they were', () => {
  const prompt = qaPrompt('QRD-1286', [BE], null, false, null, 2);
  assert.match(prompt, /2\. Jalankan: QA_SANDBOX_SLOT=2 qonflo-qa-local QRD-1286 /);
  assert.match(prompt, /QA_SANDBOX_SLOT=2 setsid nohup qonflo-qa-local QRD-1286/);
  assert.match(prompt, /QA_SANDBOX_SLOT=2 qonflo-qa-local QRD-1286 --smoke/);
  assert.strictEqual(qaPrompt('QRD-1286', [BE], null, false, null, null), qaPrompt('QRD-1286', [BE]));
  assert.doesNotMatch(qaPrompt('QRD-1286', [BE]), /QA_SANDBOX_SLOT/);
});

test('a QA session opens with the sandbox the Conductor gives the ticket', async () => {
  const opened: string[] = [];
  const auto = new QaAuto({
    available: () => true, enabled: async () => true, machine: async () => 'workspace', last: async () => null, save: async () => undefined,
    open: async (_key, prompt) => { opened.push(prompt); return 's-1'; },
    now: () => NOW, latest: () => null, runDir: (key, runId) => `/r/${key}/${runId}`, head: async () => null,
    message: async () => undefined, tickets: async () => [], openPrs: async () => [],
    sandbox: async () => 2,
  });
  assert.strictEqual(await auto.start('QRD-1286', [BE]), true);
  assert.match(opened[0], /QA_SANDBOX_SLOT=2 qonflo-qa-local QRD-1286/);
});

const trig = (extra: Partial<QaTrigger> = {}): QaTrigger => ({ prs: [BE, FE], sessionId: 'old', at: '2026-11-04T07:00:00.000Z', error: null, round: 0, fixFor: null, heads: {}, ...extra });

function world(options: { available?: boolean; enabled?: boolean; machine?: string; last?: QaTrigger | null; failOpen?: boolean; run?: QaRun | null; heads?: Record<string, string | null>; failMessage?: boolean; open?: string[]; github?: Record<string, boolean | null>; extra?: Partial<QaAutoDeps> } = {}) {
  const saved: Array<{ key: string; trigger: QaTrigger }> = [];
  const opened: Array<{ key: string; prompt: string }> = [];
  const messages: Array<{ key: string; prompt: string }> = [];
  const deps: QaAutoDeps = {
    available: () => options.available ?? true,
    enabled: async () => options.enabled ?? true,
    machine: async () => options.machine ?? 'workspace',
    last: async () => options.last ?? null,
    save: async (key, trigger) => { saved.push({ key, trigger }); },
    open: async (key, prompt) => {
      if (options.failOpen) throw new Error('Turns are full');
      opened.push({ key, prompt });
      return 'session-1';
    },
    now: () => NOW,
    latest: () => options.run ?? null,
    runDir: (key, runId) => `/home/dock/qa-local/runs/${key}/${runId}`,
    head: async (url) => (options.heads ?? {})[url] ?? null,
    message: async (key, prompt) => {
      if (options.failMessage) throw new Error('No session');
      messages.push({ key, prompt });
    },
    tickets: async () => ['QRD-1286'],
    openPrs: async () => options.open ?? [BE, FE],
    ...(options.github ? { prOpen: async (url: string) => { const state = options.github![url]; if (state === undefined) throw new Error("GitHub down"); return state; } } : {}),
    ...options.extra,
  };
  return { auto: new QaAuto(deps), saved, opened, messages };
}

type BuildRun = Parameters<QaAuto['ledger']>[0];
const build = (extra: Partial<BuildRun> = {}): BuildRun => ({ key: 'QRD-1286', kind: 'build', machine: 'workspace', pullRequests: [pr(BE), pr(FE)], updatedAt: '2026-11-04T07:30:00.000Z', ...extra });

test('a build that gets its pull requests starts one QA session and remembers them', async () => {
  const { auto, saved, opened } = world();
  assert.strictEqual(await auto.ledger(build()), true);
  assert.strictEqual(opened.length, 1);
  assert.strictEqual(opened[0].key, 'QRD-1286');
  assert.deepStrictEqual(saved[0].trigger, { prs: [BE, FE], sessionId: 'session-1', at: NOW.toISOString(), error: null, round: 0, fixFor: null, heads: {} });
});

test('the same pull requests do not start QA twice', async () => {
  const { auto, opened } = world({ last: trig({ prs: [BE, FE] }) });
  assert.strictEqual(await auto.ledger(build()), false);
  assert.strictEqual(opened.length, 0);
});

test('a new pull request starts QA again', async () => {
  const { auto, opened } = world({ last: trig({ prs: [BE] }) });
  assert.strictEqual(await auto.ledger(build()), true);
  assert.strictEqual(opened.length, 1);
});

test('nothing starts when the setting is off, the tool is missing, or the run is not a build here with pull requests', async () => {
  for (const [options, run] of [
    [{ enabled: false }, build()],
    [{ available: false }, build()],
    [{ machine: 'laptop' }, build()],
    [{}, build({ kind: 'review' })],
    [{}, build({ pullRequests: [] })],
    [{}, build({ updatedAt: '2026-11-03T20:00:00.000Z' })],
    [{}, build({ key: 'CARD-qa-local' })],
  ] as const) {
    const { auto, opened } = world(options);
    assert.strictEqual(await auto.ledger(run), false);
    assert.strictEqual(opened.length, 0);
  }
});

test('a session that does not start is remembered with its error', async () => {
  const { auto, saved } = world({ failOpen: true });
  assert.strictEqual(await auto.start('QRD-1286', [BE]), false);
  assert.strictEqual(saved[0].trigger.sessionId, null);
  assert.strictEqual(saved[0].trigger.error, 'Turns are full');
});

const RUN_ID = '20261104T073000Z';
const finished = (verdict: string): QaRun => {
  const base = parseProgress(progress({ state: 'done', verdict, startedAt: '2026-11-04T07:30:00.000Z', tcs: [
    { id: 'QRD-1286-TC001', title: 'own avatar', ac: [1, 2], state: 'failed', video: 'videos/QRD-1286-TC001.webm', note: 'avatar missing' },
    { id: 'QRD-1286-TC002', title: 'rename', ac: [3], state: 'passed', video: null, note: null },
  ] }), () => true)!;
  return { ...base, runId: RUN_ID };
};
const HEADS = { [BE]: 'aaa111', [FE]: 'bbb222' };
const DIR = `/home/dock/qa-local/runs/QRD-1286/${RUN_ID}`;

test('a finished REVISION run sends its failed test cases to the Task session once per run', async () => {
  const { auto, saved, messages } = world({ last: trig(), run: finished('REVISION'), heads: HEADS });
  assert.strictEqual(await auto.revision('QRD-1286'), true);
  assert.strictEqual(messages.length, 1);
  const lines = messages[0].prompt.split('\n');
  assert.strictEqual(lines[0], 'QA lokal REVISION QRD-1286 round 1');
  assert.ok(lines.includes(`Folder run: ${DIR}`));
  assert.ok(lines.includes(`summary.md: ${DIR}/summary.md`));
  assert.ok(lines.includes(`- QRD-1286-TC001 | AC 1, 2 | own avatar | catatan: avatar missing | video: ${DIR}/videos/QRD-1286-TC001.webm`));
  assert.ok(!messages[0].prompt.includes('TC002'));
  assert.ok(lines.some((line) => line.startsWith('Sebelum mengubah kode, reproduksi tiap TC:') && line.includes(`${DIR}/pw-output/<TC>/error-context.md`)), 'each TC is reproduced first');
  assert.ok(lines.some((line) => line.includes('Kalau PR itu sudah merged: lanjutkan di branch yang sama') && line.includes('buka PR baru dari branch itu ke develop')));
  assert.strictEqual(lines[lines.length - 1], 'Baris terakhir balasanmu persis: QA-FIX 20261104T073000Z lalu satu entri per TC gagal, dipisah spasi: <TC>=fixed:<sha pendek>, <TC>=not-a-bug, <TC>=out-of-scope, atau <TC>=flaky (contoh: QA-FIX 20261104T073000Z QRD-1286-TC001=fixed:1a2b3c4).');
  assert.ok(lines.some((line) => line.includes('Tiga syarat owner') && line.includes('komponen bersama') && line.includes('Jangan membuat Decision')), 'a code bug is fixed here, shared component included, with no Decision');
  assert.ok(lines.some((line) => line.includes('out-of-scope') && line.includes('menunggu tiket lain')), 'out-of-scope is only a wait on another ticket');
  assert.deepStrictEqual(saved[0].trigger, { ...trig(), fixFor: RUN_ID, heads: HEADS });
  const again = world({ last: saved[0].trigger, run: finished('REVISION'), heads: HEADS });
  assert.strictEqual(await again.auto.revision('QRD-1286'), false);
  assert.strictEqual(again.messages.length, 0);
});

test('LOLOS, AC-GAP, ESCALATED, a running run and a run from before the trigger send nothing', async () => {
  for (const run of [finished('LOLOS'), finished('AC-GAP'), finished('ESCALATED'), { ...finished('REVISION'), state: 'running' as const }, { ...finished('REVISION'), startedAt: '2026-11-04T06:00:00.000Z' }, null]) {
    const { auto, messages } = world({ last: trig(), run, heads: HEADS });
    assert.strictEqual(await auto.revision('QRD-1286'), false);
    assert.strictEqual(messages.length, 0);
  }
});

test('a REVISION at round 2 sends nothing', async () => {
  const { auto, messages } = world({ last: trig({ round: 2 }), run: finished('REVISION'), heads: HEADS });
  assert.strictEqual(await auto.revision('QRD-1286'), false);
  assert.strictEqual(messages.length, 0);
});

test('a head SHA GitHub cannot give or a message that fails is not recorded', async () => {
  const noHead = world({ last: trig(), run: finished('REVISION'), heads: { [BE]: 'aaa111' } });
  assert.strictEqual(await noHead.auto.revision('QRD-1286'), false);
  assert.strictEqual(noHead.messages.length, 0);
  const failing = world({ last: trig(), run: finished('REVISION'), heads: HEADS, failMessage: true });
  await assert.rejects(failing.auto.revision('QRD-1286'), /No session/);
  assert.strictEqual(failing.saved.length, 0);
});

test('the tick looks at each ticket for a REVISION run, and only while QA is on', async () => {
  const { auto, messages } = world({ last: trig(), run: finished('REVISION'), heads: HEADS });
  await auto.tick();
  assert.strictEqual(messages.length, 1);
  const off = world({ enabled: false, last: trig(), run: finished('REVISION'), heads: HEADS });
  await off.auto.tick();
  assert.strictEqual(off.messages.length, 0);
});

test('QA runs again, one round on, only after a pull request head changed since the fix message', async () => {
  const waiting = trig({ fixFor: RUN_ID, heads: HEADS });
  const same = world({ last: waiting, heads: HEADS });
  assert.strictEqual(await same.auto.ledger(build()), false);
  assert.strictEqual(same.opened.length, 0);
  const moved = world({ last: waiting, heads: { [BE]: 'aaa111', [FE]: 'ccc333' } });
  assert.strictEqual(await moved.auto.ledger(build()), true);
  assert.strictEqual(moved.opened.length, 1);
  assert.deepStrictEqual(moved.saved[0].trigger, { prs: [BE, FE], sessionId: 'session-1', at: NOW.toISOString(), error: null, round: 1, fixFor: null, heads: {} });
  const unknown = world({ last: waiting, heads: {} });
  assert.strictEqual(await unknown.auto.ledger(build()), false);
  assert.strictEqual(unknown.opened.length, 0);
});

test('a fix on a new pull request, after the old one merged, starts QA one round on that pull request', async () => {
  const NEW = 'https://github.com/qonekid/ms-client-dashboard-frontend/pull/1500';
  const waiting = trig({ prs: [FE], fixFor: RUN_ID, heads: { [FE]: 'bbb222' } });
  const merged = world({ last: waiting, heads: { [FE]: 'bbb222', [NEW]: 'ddd444' } });
  assert.strictEqual(await merged.auto.ledger(build({ pullRequests: [{ ...pr(FE), status: 'merged' }, pr(NEW)] })), true);
  assert.deepStrictEqual([merged.opened.length, merged.saved[0].trigger.prs, merged.saved[0].trigger.round], [1, [NEW], 1]);
  const ticked = world({ last: waiting, open: [NEW], heads: { [FE]: 'bbb222' } });
  await ticked.auto.tick();
  assert.deepStrictEqual([ticked.opened.length, ticked.saved[0].trigger.prs], [1, [NEW]]);
});

test('the tick starts QA after a fix only when a head moved, and not while a run is going', async () => {
  const waiting = trig({ fixFor: RUN_ID, heads: HEADS });
  const same = world({ last: waiting, heads: HEADS });
  await same.auto.tick();
  assert.strictEqual(same.opened.length, 0);
  const moved = world({ last: waiting, heads: { [BE]: 'aaa111', [FE]: 'ccc333' } });
  await moved.auto.tick();
  assert.deepStrictEqual([moved.opened.length, moved.saved[0].trigger.round], [1, 1]);
  const running = world({ last: waiting, run: { ...finished('REVISION'), state: 'running' }, heads: { [BE]: 'aaa111', [FE]: 'ccc333' } });
  await running.auto.tick();
  assert.strictEqual(running.opened.length, 0);
});

test('a QA-FIX line with a fixed TC starts QA at once when the head already moved', async () => {
  const waiting = trig({ fixFor: RUN_ID, heads: HEADS });
  const moved = world({ last: waiting, heads: { [BE]: 'aaa111', [FE]: 'ccc333' } });
  assert.strictEqual(await moved.auto.fixReported('QRD-1286', `QA-FIX ${RUN_ID} QRD-1286-TC001=fixed:ccc333`), true);
  assert.strictEqual(moved.opened.length, 1);
  assert.strictEqual(moved.saved[1].trigger.round, 1);
  const flaky = world({ last: waiting, heads: { [BE]: 'aaa111', [FE]: 'ccc333' } });
  assert.strictEqual(await flaky.auto.fixReported('QRD-1286', `QA-FIX ${RUN_ID} QRD-1286-TC001=flaky`), true);
  assert.strictEqual(flaky.opened.length, 0);
  const unpushed = world({ last: waiting, heads: HEADS });
  assert.strictEqual(await unpushed.auto.fixReported('QRD-1286', `QA-FIX ${RUN_ID} QRD-1286-TC001=fixed:ccc333`), true);
  assert.strictEqual(unpushed.opened.length, 0);
  const spec = world({ last: waiting, heads: HEADS });
  assert.strictEqual(await spec.auto.fixReported('QRD-1286', `QA-FIX ${RUN_ID} QRD-1286-TC001=not-a-bug`), true);
  assert.strictEqual(spec.opened.length, 1, 'a wrong spec with nothing pushed starts QA again so the QA session fixes the spec');
  assert.strictEqual(spec.saved[1].trigger.round, 1);
  assert.match(spec.opened[0].prompt, /not-a-bug QRD-1286-TC001/);
  const waits = world({ last: waiting, heads: HEADS });
  assert.strictEqual(await waits.auto.fixReported('QRD-1286', `QA-FIX ${RUN_ID} QRD-1286-TC001=out-of-scope`), true);
  assert.strictEqual(waits.opened.length, 0, 'a wait on another ticket does not start QA again');
});

test('a trigger cached before fix rounds existed reads with the defaults', async () => {
  const old = { prs: [BE], sessionId: 's1', at: '2026-11-04T07:00:00.000Z', error: null };
  assert.deepStrictEqual(readTrigger(old), { ...old, round: 0, fixFor: null, heads: {} });
  assert.strictEqual(readTrigger(null), null);
  const { auto, opened } = world({ last: old as unknown as QaTrigger });
  assert.strictEqual(await auto.ledger(build({ pullRequests: [pr(BE)] })), false);
  assert.strictEqual(opened.length, 0);
  assert.match(revisionPrompt('QRD-1', 2, finished('REVISION'), '/d'), /^QA lokal REVISION QRD-1 round 2\n/);
});

test('Send fix from the QA queue says why it cannot go, and past the fix-round limit only with the owner confirming', async () => {
  const sent = world({ last: trig(), run: finished('REVISION'), heads: HEADS });
  assert.strictEqual(await sent.auto.sendFix('QRD-1286'), null);
  assert.strictEqual(sent.messages.length, 1);
  assert.strictEqual(await world({ last: trig({ fixFor: RUN_ID }), run: finished('REVISION'), heads: HEADS }).auto.sendFix('QRD-1286'), 'The fix for this run was already sent');
  assert.strictEqual(await world({ last: trig(), run: finished('LOLOS'), heads: HEADS }).auto.sendFix('QRD-1286'), 'The newest QA run is not a finished REVISION');
  const spent = world({ last: trig({ round: MAX_FIX_ROUNDS }), run: finished('REVISION'), heads: HEADS });
  assert.strictEqual(await spent.auto.sendFix('QRD-1286'), 'The 2 fix rounds are used; confirm to send one more');
  assert.strictEqual(spent.messages.length, 0);
  assert.strictEqual(await spent.auto.sendFix('QRD-1286', true), null);
  assert.match(spent.messages[0].prompt, /^QA lokal REVISION QRD-1286 round 3/);
  assert.strictEqual(await world({ last: trig({ round: MAX_FIX_ROUNDS }), run: finished('REVISION'), heads: HEADS }).auto.revision('QRD-1286'), false, 'the automatic path never goes past the limit');
});

test('a run with TCs that have no spec yet sends no fix, and a smoke run is marked as one', async () => {
  const base = finished('REVISION');
  const partial = { ...base, tcs: [...base.tcs, { id: 'QRD-1286-TC003', title: 'later', ac: [4], state: 'blocked' as const, seconds: null, video: null, note: 'declared in ac.json but no Playwright test carries this id' }] };
  const half = world({ last: trig(), run: partial, heads: HEADS });
  assert.strictEqual(await half.auto.sendFix('QRD-1286'), 'Some test cases of this run have no spec yet; QA has not finished writing them');
  assert.strictEqual(await half.auto.revision('QRD-1286'), false);
  assert.strictEqual(half.messages.length, 0);
  assert.strictEqual(parseProgress(progress({ state: 'done', smoke: true }), () => true)?.smoke, true);
  assert.strictEqual(base.smoke, false);
  assert.match(qaPrompt('QRD-1286', [FE]), /2c\. .*exit 5.*tunggu 60 detik/);
  assert.match(qaPrompt('QRD-1286', [FE]), /2d\. .*--smoke/);
});

test('Run again opens a new QA session and keeps the fix rounds already used; not while a run is going', async () => {
  const again = world({ last: trig({ round: 1, fixFor: RUN_ID }), run: finished('REVISION') });
  assert.strictEqual(await again.auto.runAgain('QRD-1286', [BE]), null);
  assert.strictEqual(again.opened.length, 1);
  assert.deepStrictEqual([again.saved[0].trigger.round, again.saved[0].trigger.prs, again.saved[0].trigger.fixFor], [1, [BE], null]);
  const running = world({ last: trig(), run: { ...finished('REVISION'), state: 'running' } });
  assert.strictEqual(await running.auto.runAgain('QRD-1286', [BE]), 'A QA run is still going for this ticket');
  assert.strictEqual(running.opened.length, 0);
  const noPrs = world({ last: trig() , run: finished('LOLOS') });
  assert.strictEqual(await noPrs.auto.runAgain('QRD-1286', []), null);
  assert.deepStrictEqual(noPrs.saved[0].trigger.prs, [BE, FE], 'the pull requests of the last trigger when none are known now');
});

test('the QA queue rows leave out RFP and Done tickets and folders that are no ticket, running first then newest', () => {
  const run = (state: 'running' | 'done', startedAt: string) => ({ ...finished('LOLOS'), state, startedAt });
  const { rows, hidden } = qaLocalRows([
    { key: 'QRD-1559', run: run('done', '2026-11-19T11:56:27Z'), runs: 2, trigger: null, title: 'old', jiraStatus: 'ReadyForProduction' },
    { key: 'QRD-1570', run: run('done', '2026-11-23T14:45:49Z'), runs: 2, trigger: trig({ round: 1, fixFor: RUN_ID, sessionId: 'qa-1' }), title: 'Lab page', jiraStatus: 'UAT MERGED' },
    { key: 'QRD-1594', run: run('running', '2026-11-27T12:37:09Z'), runs: 1, trigger: null, title: 'Skill authoring', jiraStatus: 'UAT MERGED' },
    { key: 'QRD-1565', run: run('done', '2026-11-25T11:59:03Z'), runs: 2, trigger: null, title: null, jiraStatus: 'Done' },
    { key: 'QRD-1600', run: null, runs: 0, trigger: null, title: null, jiraStatus: null },
    { key: 'PROBE-1x', run: run('done', '2026-11-27T00:00:00Z'), runs: 1, trigger: null, title: null, jiraStatus: null },
  ]);
  assert.deepStrictEqual(rows.map((row) => row.key), ['QRD-1594', 'QRD-1570']);
  assert.strictEqual(hidden, 2);
  assert.deepStrictEqual([rows[1].fixRound, rows[1].fixSent, rows[1].sessionId], [1, true, 'qa-1']);
});

test('the QA queue rows hide UAT TESTED tickets labelled QA-DONE-PASSED and no other UAT status', () => {
  const run = { ...finished('LOLOS'), state: 'done' as const, startedAt: '2026-11-27T10:00:00Z' };
  const source = (key: string, jiraStatus: string, jiraLabels?: string[]) => ({ key, run, runs: 1, trigger: null, title: null, jiraStatus, jiraLabels });
  const { rows, hidden } = qaLocalRows([
    source('QRD-1', 'UAT TESTED', ['QA-DONE-PASSED']),
    source('QRD-2', 'UAT TESTED', ['other']),
    source('QRD-3', 'UAT TESTED'),
    source('QRD-4', 'UAT CHECK', ['QA-DONE-PASSED']),
    source('QRD-5', 'ReadyForProduction', []),
    source('QRD-6', 'Done / MERGED', ['QA-DONE-PASSED']),
  ]);
  assert.deepStrictEqual(rows.map((row) => row.key).sort(), ['QRD-2', 'QRD-3', 'QRD-4']);
  assert.strictEqual(hidden, 3);
});

test('a QA session still preparing shows as a live row before its run folder exists, and only while its session runs', () => {
  const trigger = trig({ at: '2026-11-27T12:09:01.000Z', sessionId: 'qa-1593' });
  const old = { ...finished('LOLOS'), startedAt: '2026-11-26T08:00:00.000Z' };
  const { rows } = qaLocalRows([
    { key: 'QRD-1593', run: null, runs: 0, trigger, title: 'MCP server copy', jiraStatus: 'UAT MERGED', sessionRunning: true },
    { key: 'QRD-1596', run: old, runs: 1, trigger, title: null, jiraStatus: null, sessionRunning: true },
    { key: 'QRD-1597', run: null, runs: 0, trigger, title: null, jiraStatus: null, sessionRunning: false },
    { key: 'QRD-1559', run: finished('LOLOS'), runs: 1, trigger: null, title: null, jiraStatus: 'Done' },
  ]);
  assert.deepStrictEqual(rows.map((row) => [row.key, row.run.state, row.run.step]), [['QRD-1593', 'preparing', 'stack'], ['QRD-1596', 'preparing', 'stack']]);
  assert.strictEqual(rows[0].run.startedAt, '2026-11-27T12:09:01.000Z');
  assert.strictEqual(rows[0].fixSent, false);
  const newer = qaLocalRows([{ key: 'QRD-1596', run: { ...finished('LOLOS'), startedAt: '2026-11-27T12:30:00.000Z' }, runs: 2, trigger, title: null, jiraStatus: null, sessionRunning: true }]);
  assert.strictEqual(newer.rows[0].run.state, 'done', 'a run started after the trigger is that session\'s run');
});

test('the QA-FIX line of a Task session reads per TC, and lands on the trigger only for the run its fix message was about', async () => {
  const text = 'Selesai.\nQA-FIX 20261104T073000Z QRD-1286-TC013=fixed:18b53dd7e TC015=not-a-bug QRD-1286-TC018=flaky junk=x';
  const report = parseQaFix(text)!;
  assert.deepStrictEqual(report, { runId: RUN_ID, items: [{ tc: 'QRD-1286-TC013', result: 'fixed', sha: '18b53dd7e' }, { tc: 'TC015', result: 'not-a-bug', sha: null }, { tc: 'QRD-1286-TC018', result: 'flaky', sha: null }] });
  assert.strictEqual(qaFixText(report), 'TC013 fixed 18b53dd · TC015 not a bug · TC018 flaky');
  const scoped = parseQaFix('QA-FIX 20261127T145642Z QRD-1593-TC012=out-of-scope QRD-1593-TC013=fixed:1a2b3c4')!;
  assert.deepStrictEqual(scoped.items.map((item) => item.result), ['out-of-scope', 'fixed']);
  assert.strictEqual(qaFixText(scoped), 'TC012 out of scope · TC013 fixed 1a2b3c4');
  assert.strictEqual(parseQaFix('no marker here'), null);
  assert.strictEqual(parseQaFix('QA-FIX notarun TC1=fixed:abcdef1'), null);
  const sent = world({ last: trig({ fixFor: RUN_ID }) });
  assert.strictEqual(await sent.auto.fixReported('QRD-1286', text), true);
  assert.deepStrictEqual(sent.saved[0].trigger.fixResult, report);
  assert.strictEqual(readTrigger(sent.saved[0].trigger)?.fixResult?.items.length, 3, 'the saved result reads back');
  const other = world({ last: trig({ fixFor: '20261105T000000Z' }) });
  assert.strictEqual(await other.auto.fixReported('QRD-1286', text), false, 'a QA-FIX for another run changes nothing');
  const { rows } = qaLocalRows([{ key: 'QRD-1286', run: finished('REVISION'), runs: 1, trigger: { ...trig({ fixFor: RUN_ID }), fixResult: report }, title: null, jiraStatus: null }]);
  assert.strictEqual(rows[0].fixResult, 'TC013 fixed 18b53dd · TC015 not a bug · TC018 flaky');
});

test('QA starts on its own only for pull requests still open; Run again always checks the tests against the current UI', async () => {
  const merged = world();
  assert.strictEqual(await merged.auto.ledger(build({ pullRequests: [{ ...pr(BE), status: 'merged' }, { ...pr(FE), status: 'merged' }] })), false);
  assert.strictEqual(merged.opened.length, 0);
  const one = world();
  assert.strictEqual(await one.auto.ledger(build({ pullRequests: [{ ...pr(BE), status: 'merged' }, pr(FE)] })), true);
  assert.match(one.opened[0].prompt, new RegExp('setelah PR ' + FE.replace(/[/.]/g, '\$&') + '\.'));
  assert.match(qaPrompt('QRD-1286', [FE]), /1b\. Test yang sudah ada mungkin ditulis untuk UI lama.*Kalau file itu tidak ada atau head-nya berbeda, cek setup dijalankan\./);
  const again = world({ last: trig(), run: finished('LOLOS') });
  assert.strictEqual(await again.auto.runAgain('QRD-1286', [FE]), null);
  assert.match(again.opened[0].prompt, /\(Run again dari owner\)\./);
  assert.match(again.opened[0].prompt, /Karena ini Run again, cek setup selalu dijalankan\./);
});

test('tickets with no run and no trigger list as not run, hidden ones and known ones left out, with their sprint and pull requests', () => {
  const prs: Record<string, { prs: number; openPrs: number }> = { 'QRD-1711': { prs: 1, openPrs: 1 }, 'QRD-1684': { prs: 1, openPrs: 0 } };
  const rows = qaNotRunRows([
    { key: 'QRD-1711', title: 'Lab folder', status: 'PR Review', sprintName: 'QRD Sprint 28' },
    { key: 'QRD-1684', title: 'Warn on switch', status: 'UAT MERGED', sprintName: 'QRD Sprint 28' },
    { key: 'QRD-1698', title: 'Mentions', status: 'To Do', sprintName: 'QRD Sprint 28' },
    { key: 'QRD-1593', title: 'Online', status: 'UAT MERGED', sprintName: 'QRD Sprint 28' },
    { key: 'QRD-1275', title: 'Version store', status: 'Done / MERGED', sprintName: 'QRD Sprint 26' },
    { key: 'QRD-1600', title: 'Passed', status: 'UAT TESTED', sprintName: 'QRD Sprint 28', labels: ['QA-DONE-PASSED'] },
    { key: 'QRD-1601', title: 'Tested, not passed yet', status: 'UAT TESTED', sprintName: null },
    { key: 'CARD-notes', title: 'card', status: 'To Do' },
  ], new Set(['QRD-1593']), (key) => prs[key] ?? { prs: 0, openPrs: 0 });
  assert.deepStrictEqual(rows.map((row) => [row.key, row.sprint, row.prs, row.openPrs]), [
    ['QRD-1711', 'QRD Sprint 28', 1, 1], ['QRD-1684', 'QRD Sprint 28', 1, 0], ['QRD-1698', 'QRD Sprint 28', 0, 0], ['QRD-1601', null, 0, 0],
  ]);
});

test('the QA prompt runs qonflo-qa-local apart from the session and waits in the foreground', () => {
  const prompt = qaPrompt('QRD-1593', []);
  assert.match(prompt, /setsid nohup qonflo-qa-local QRD-1593/);
  assert.match(prompt, /Jangan memakai run_in_background atau Monitor lalu mengakhiri giliran/);
});

test('a ticket whose QA session ended before the first run lists as not run, marked stopped', () => {
  const rows = qaNotRunRows([{ key: 'QRD-1647', title: 'Agent Hub', status: 'UAT MERGED', sprintName: 'QRD Sprint 28' }, { key: 'QRD-1711', title: 'Lab', status: 'PR Review' }], new Set(), () => ({ prs: 1, openPrs: 1 }), new Set(['QRD-1647']));
  assert.deepStrictEqual(rows.map((row) => [row.key, row.stopped]), [['QRD-1647', true], ['QRD-1711', false]]);
});

test('Run again carries the previous QA-FIX: not-a-bug specs get fixed, waits on another ticket are Blocked', async () => {
  const report = { runId: RUN_ID, items: [{ tc: 'QRD-1286-TC001', result: 'not-a-bug' as const, sha: null }, { tc: 'QRD-1286-TC002', result: 'out-of-scope' as const, sha: null }] };
  const { auto, opened } = world({ last: trig({ fixFor: RUN_ID, fixResult: report }) });
  assert.strictEqual(await auto.runAgain('QRD-1286', [BE]), null);
  const prompt = opened[0].prompt;
  assert.match(prompt, /Ronde sebelumnya \(QA-FIX 20261104T073000Z\) menurut Task session: not-a-bug QRD-1286-TC001; out-of-scope QRD-1286-TC002;/);
  assert.match(prompt, /Then boleh diubah hanya kalau Then lama tidak berasal dari kalimat AC/);
  assert.match(prompt, /Blocked \[DEPENDENSI\]/);
  const plain = world({ last: trig() });
  await plain.auto.runAgain('QRD-1286', [BE]);
  assert.doesNotMatch(plain.opened[0].prompt, /Ronde sebelumnya/);
});

test('a run that died before it wrote a result starts QA again once, same round, and nothing else does', async () => {
  const dead = parseProgress(progress({ startedAt: '2026-11-04T07:30:00.000Z' }), () => false)!;
  assert.strictEqual(dead.error, DEAD_RUN);
  const { auto, opened, saved } = world({ last: trig({ round: 1 }), run: dead, open: [BE] });
  await auto.tick();
  assert.strictEqual(opened.length, 1);
  assert.deepStrictEqual(saved[0].trigger.prs, [BE]);
  assert.strictEqual(saved[0].trigger.round, 1);
  assert.strictEqual(saved[0].trigger.at, NOW.toISOString(), 'the new trigger is newer than the dead run, so the next tick leaves it');
  const again = world({ last: trig({ at: NOW.toISOString() }), run: dead });
  assert.strictEqual(await again.auto.resumeDead('QRD-1286'), false);
  for (const run of [finished('LOLOS'), parseProgress(progress(), () => true)!, parseProgress(progress({ state: 'failed', error: 'stack did not start' }), () => true)!]) {
    const other = world({ last: trig(), run });
    assert.strictEqual(await other.auto.resumeDead('QRD-1286'), false, run.error ?? run.state);
  }
  const off = world({ enabled: false, last: trig(), run: dead });
  await off.auto.tick();
  assert.strictEqual(off.opened.length, 0);
});

test('a finished build whose pull requests GitHub has merged starts no QA; an open one, or one GitHub cannot answer for, does', async () => {
  const merged = world({ github: { [BE]: false, [FE]: false } });
  assert.strictEqual(await merged.auto.ledger(build()), false, 'the ledger says open, GitHub says merged');
  assert.strictEqual(merged.opened.length, 0);
  const one = world({ github: { [BE]: false, [FE]: true } });
  assert.strictEqual(await one.auto.ledger(build()), true);
  assert.deepStrictEqual(one.saved[0].trigger.prs, [FE]);
  const unknown = world({ github: { [BE]: null } });
  assert.strictEqual(await unknown.auto.ledger(build()), true, 'null and a failing lookup keep the pull request');
  assert.deepStrictEqual(unknown.saved[0].trigger.prs, [BE, FE]);
});

test('a run that died after a resume is not resumed again, and a run stopped by a signal is never resumed', async () => {
  const dead = parseProgress(progress({ startedAt: '2026-11-04T07:30:00.000Z' }), () => false)!;
  const looped = world({ last: trig({ resumed: true }), run: dead });
  assert.strictEqual(await looped.auto.resumeDead('QRD-1286'), false, 'once per trigger');
  const stopped = parseProgress(progress({ state: 'failed', error: 'Stopped by SIGTERM', startedAt: '2026-11-04T07:30:00.000Z' }), () => false)!;
  const owner = world({ last: trig(), run: stopped });
  assert.strictEqual(await owner.auto.resumeDead('QRD-1286'), false, 'the owner stopped it');
  const first = world({ last: trig(), run: dead });
  assert.strictEqual(await first.auto.resumeDead('QRD-1286'), true);
  assert.strictEqual(first.saved[0].trigger.resumed, true, 'the trigger it starts is marked, so a second death stops there');
});

test('one QA session at a time: a start while another QA session runs is queued, shown Waiting, and opened by the tick once the slot frees', async () => {
  const store = new Map<string, QaTrigger>();
  const opened: Array<{ key: string; prompt: string }> = [];
  let busy = true;
  const auto = new QaAuto({
    available: () => true, enabled: async () => false, machine: async () => 'workspace',
    last: async (key) => store.get(key) ?? null, save: async (key, trigger) => { store.set(key, trigger); },
    open: async (key, prompt) => { opened.push({ key, prompt }); return `s-${key}`; },
    now: () => NOW, latest: () => null, runDir: (key, runId) => `/r/${key}/${runId}`, head: async () => null,
    message: async () => undefined, tickets: async () => [], openPrs: async () => [],
    qaBusy: async () => busy,
    queuedKeys: async () => [...store.entries()].filter(([, t]) => t.queued && !t.sessionId).sort((a, b) => Date.parse(a[1].at) - Date.parse(b[1].at)).map(([k]) => k),
  });
  assert.strictEqual(await auto.runAgain('QRD-1286', [BE]), null, 'Run again is accepted');
  assert.strictEqual(opened.length, 0, 'no session while another QA runs');
  const queued = store.get('QRD-1286')!;
  assert.deepStrictEqual(queued.queued, { rerun: true, prior: null });
  assert.strictEqual(preparingRun({ run: null, trigger: queued, sessionRunning: false })?.state, 'waiting');
  await auto.tick();
  assert.strictEqual(opened.length, 0, 'still busy: still waiting, even with QA auto off');
  busy = false;
  await auto.tick();
  assert.deepStrictEqual(opened.map((item) => item.key), ['QRD-1286']);
  assert.strictEqual(store.get('QRD-1286')!.sessionId, 's-QRD-1286');
  assert.strictEqual(store.get('QRD-1286')!.queued, undefined, 'the trigger is a normal one again');
  await auto.tick();
  assert.strictEqual(opened.length, 1, 'opened once');
});

test('the tested BE and FE commits come from results.json, else from the Stack line of summary.md', () => {
  const results = JSON.stringify({ stack: { be: { branch: 'HEAD', commit: 'ee76c9678' }, fe: { branch: 'develop', commit: '304e0b5d6' } } });
  assert.deepStrictEqual(parseTestedHeads(results, null), { be: 'ee76c9678', fe: '304e0b5d6' });
  const summary = '# Run summary\n- Stack: be /home/coder/projects/ms-admin-worker-backend HEAD@ee76c9678 http://localhost:3200; fe /home/coder/projects/ms-client-dashboard-frontend develop@304e0b5d6 http://localhost:5300. Stopped: fe: stopped.\n';
  assert.deepStrictEqual(parseTestedHeads(null, summary), { be: 'ee76c9678', fe: '304e0b5d6' });
  assert.deepStrictEqual(parseTestedHeads('{not json', summary), { be: 'ee76c9678', fe: '304e0b5d6' });
  assert.deepStrictEqual(parseTestedHeads(JSON.stringify({ stack: { mode: 'external', be: { dir: null }, fe: { dir: null } } }), '- Stack: be  @ ; fe  @ . Stopped: nothing.'), { be: null, fe: null });
});

test('E4/L11: with Duet on every QA start goes to the Conductor qa job; the qa job opens it with direct', async () => {
  const opened: string[] = [];
  const routed: Array<{ key: string; round: number; rerun: boolean }> = [];
  let duet = true;
  let refuse = false;
  const auto = new QaAuto({
    available: () => true, enabled: async () => true, machine: async () => 'workspace', last: async () => null, save: async () => undefined,
    open: async (key) => { opened.push(key); return `qa-${key}`; },
    now: () => NOW, latest: () => null, runDir: () => '', head: async () => null, message: async () => undefined, tickets: async () => [], openPrs: async () => [],
    viaConductor: async (key, run) => { if (!duet) return null; routed.push({ key, round: run.round, rerun: run.rerun }); return !refuse; },
  });
  assert.strictEqual(await auto.start('QRD-1', [BE], 1), true);
  assert.strictEqual(await auto.runAgain('QRD-2', [FE]), null);
  assert.deepStrictEqual([routed, opened], [[{ key: 'QRD-1', round: 1, rerun: false }, { key: 'QRD-2', round: 0, rerun: true }], []], 'nothing opens outside the queue');
  refuse = true;
  assert.strictEqual(await auto.start('QRD-1', [BE]), false, 'a duplicate the Conductor dropped');
  assert.strictEqual(await auto.start('QRD-1', [BE], 1, false, null, false, true), true, 'the qa job itself opens the session');
  assert.strictEqual(await auto.runAgain('QRD-3', [BE], true), null);
  duet = false;
  assert.strictEqual(await auto.start('QRD-4', [BE]), true, 'Duet off: opened here as before');
  assert.deepStrictEqual(opened, ['QRD-1', 'QRD-3', 'QRD-4']);
});

test('E2: the QA prompt fetches origin/develop in both worktrees and reports the tested heads', () => {
  assert.match(qaPrompt('QRD-1582', [BE]), /^0\. Sebelum run: .*git fetch origin develop.*QA-HEADS be=<sha> fe=<sha>/m);
});

test('E5/B1: with Duet on a REVISION goes to the Task session only after Duet triaged it as a code bug', async () => {
  const asked: Array<[string, string | null]> = [];
  let allowed = false;
  const held = world({ last: trig(), run: finished('REVISION'), heads: HEADS, extra: { fixAllowed: (key, runId) => { asked.push([key, runId]); return allowed; } } });
  assert.strictEqual(await held.auto.revision('QRD-1286'), false);
  assert.deepStrictEqual([held.messages.length, held.saved.length], [0, 0], 'no fix order, no trigger change');
  assert.strictEqual(asked[0][1], finished('REVISION').runId);
  const owner = world({ last: trig(), run: finished('REVISION'), heads: HEADS, extra: { fixAllowed: () => false } });
  assert.strictEqual(await owner.auto.sendFix('QRD-1286'), null, 'the owner Send fix bypasses the triage gate');
  assert.strictEqual(owner.messages.length, 1);
  allowed = true;
  assert.strictEqual(await held.auto.revision('QRD-1286'), true);
  assert.strictEqual(held.messages.length, 1);
  const off = world({ last: trig(), run: finished('REVISION'), heads: HEADS });
  assert.strictEqual(await off.auto.revision('QRD-1286'), true, 'without the dep (Duet off) as before');
});

test('a queued QA trigger the Conductor refuses stays queued', async () => {
  const queued = trig({ sessionId: null, queued: { rerun: false, prior: null } });
  const w = world({ last: queued, extra: { qaBusy: async () => false, queuedKeys: async () => ['QRD-1286'], viaConductor: async () => false } });
  assert.strictEqual(await w.auto.startQueued(), false);
  assert.deepStrictEqual([w.saved.length, w.opened.length], [0, 0]);
  const taken = world({ last: queued, extra: { qaBusy: async () => false, queuedKeys: async () => ['QRD-1286'], viaConductor: async () => true } });
  assert.strictEqual(await taken.auto.startQueued(), true);
  assert.strictEqual(taken.saved[0].trigger.queued, undefined, 'handed to the Conductor: the queued mark goes');
});

test('G0-3: a conductor-routed queued QA keeps the trigger the qa job wrote (sessionId, queued) instead of overwriting it', async () => {
  const queued = trig({ sessionId: null, queued: { rerun: false, prior: null } });
  let current: QaTrigger = queued;
  const w = world({ last: queued, extra: {
    qaBusy: async () => false,
    queuedKeys: async () => ['QRD-1286'],
    last: async () => current,
    viaConductor: async () => { current = { ...queued, at: '2026-11-04T08:05:00.000Z', sessionId: 'session-9', queued: undefined }; return true; },
  } });
  assert.strictEqual(await w.auto.startQueued(), true);
  assert.strictEqual(w.saved.length, 0, 'nothing written over what the job saved');
  current = { ...queued, at: '2026-11-04T08:05:00.000Z', sessionId: null, queued: { rerun: true, prior: null } };
  assert.strictEqual(await w.auto.startQueued(), true);
  assert.strictEqual(w.saved.length, 0, 'queued again by the job: the flag stays');
});

test('G0-3: runnerPid gives the pid only for a running run of the same ticket', () => {
  const text = (extra: Record<string, unknown> = {}) => JSON.stringify({ key: 'QRD-1286', runId: '20261104T080000Z', state: 'running', pid: 4242, ...extra });
  assert.strictEqual(runnerPid(text(), 'QRD-1286'), 4242);
  assert.strictEqual(runnerPid(text(), 'QRD-9'), null, 'another ticket');
  assert.strictEqual(runnerPid(text({ state: 'done' }), 'QRD-1286'), null);
  assert.strictEqual(runnerPid(text({ state: 'failed' }), 'QRD-1286'), null);
  assert.strictEqual(runnerPid(text({ pid: 1 }), 'QRD-1286'), null);
  assert.strictEqual(runnerPid(text({ pid: 'x' }), 'QRD-1286'), null);
  assert.strictEqual(runnerPid(text({ pid: undefined }), 'QRD-1286'), null);
  assert.strictEqual(runnerPid('{broken', 'QRD-1286'), null);
  assert.strictEqual(runnerPid(null, 'QRD-1286'), null);
});

test('B2: a pid is the runner only when its cmdline is this ticket\'s qa-local and the process is not newer than the run', () => {
  const startedAt = '2026-11-04T08:00:00.000Z';
  const text = JSON.stringify({ key: 'QRD-1286', runId: '20261104T080000Z', state: 'running', pid: 4242, startedAt });
  const bootSec = Date.parse(startedAt) / 1000 - 1000;
  const proc = (cmdline: string | null, startSec: number) => procReaderFrom((file) => {
    if (file === '/proc/4242/cmdline') return cmdline;
    if (file === '/proc/4242/stat') return `4242 (qa local) S ${Array.from({ length: 18 }, () => '0').join(' ')} ${Math.round((startSec - bootSec) * 100)} 0`;
    if (file === '/proc/stat') return `cpu 1 2 3\nbtime ${bootSec}\n`;
    return null;
  });
  const runnerLine = 'node\0/home/u/.claude/kit/qa-local/bin/qonflo-qa-local\0QRD-1286\0';
  const at = Date.parse(startedAt) / 1000;
  assert.strictEqual(runnerPid(text, 'QRD-1286', proc(runnerLine, at + 1)), 4242, 'genuine');
  assert.strictEqual(runnerPid(text, 'QRD-1286', proc('/usr/bin/vim\0notes.txt\0', at - 100)), null, 'reused pid with another cmdline');
  assert.strictEqual(runnerPid(text, 'QRD-1286', proc('node\0qonflo-qa-local\0QRD-9\0', at - 100)), null, 'another ticket\'s runner');
  assert.strictEqual(runnerPid(text, 'QRD-1286', proc(runnerLine, at + 600)), null, 'a process newer than the run');
  assert.strictEqual(runnerPid(text, 'QRD-1286', procReaderFrom(() => null)), null, 'no /proc: not ours');
  assert.strictEqual(runnerPid(text, 'QRD-1286', proc(runnerLine, at), new Date(at * 1000 + 60_000)), null, 'the run began before the job');
});

test('B2: the QA prompt tells the session to report a preflight refusal and leave the worktree alone', () => {
  assert.match(qaPrompt('QRD-1286', [BE]), /Preflight refused.*jangan stash, commit, rebase/);
});

test('the QA prompt sets QA_AUTO_HEAL=0 only when auto-heal is off', () => {
  assert.ok(!qaPrompt('QRD-1001', [], null, false, null, 2).includes('QA_AUTO_HEAL'));
  assert.match(qaPrompt('QRD-1001', [], null, false, null, 2, false), /QA_SANDBOX_SLOT=2 QA_AUTO_HEAL=0 qonflo-qa-local QRD-1001/);
  assert.match(qaPrompt('QRD-1001', [], null, false, null, null, false), /QA_AUTO_HEAL=0 qonflo-qa-local QRD-1001/);
});
