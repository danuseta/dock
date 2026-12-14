import assert from 'node:assert';
import test from 'node:test';
import { AUTO_KEEP_REASON, DecisionGate, keepFinishedGuesses, ownerPending, stillWorking, sweepReleases, type GateDeps } from '../integrations/decision-gate';
import { normalizeDecisions } from '../integrations/orchestrator';

const decision = (n: number, status: string) => ({ n, at: '', text: `D${n}`, status, by: 'sous', issue: null, cancelNote: null, effect: null, alts: [], replaces: null, supersededBy: null }) as never;
const issue = (n: number, status: 'open' | 'resolved') => ({ n, at: '', type: 'QUESTION', text: `I${n}`, level: 'owner', status, resolvedBy: null, resolvedAt: null, options: [], effects: [] }) as never;

const build = (overrides: Record<string, unknown> = {}) => ({
  key: 'ZED-1',
  kind: 'build' as const,
  productionData: false,
  prBe: 'https://github.com/o/be/pull/1',
  prFe: 'https://github.com/o/fe/pull/2',
  issues: [issue(1, 'resolved')],
  decisions: [decision(1, 'DECIDED'), decision(2, 'GUESS'), decision(3, 'USULAN'), decision(4, 'SUPERSEDED')],
  ...overrides,
});

function world(markReady: GateDeps['markReady'] = async () => true) {
  const cache = new Map<string, unknown>();
  const calls: string[] = [];
  const events: string[] = [];
  let broadcasts = 0;
  const gate = new DecisionGate({
    getCache: async (namespace, key) => cache.get(`${namespace}:${key}`) ?? null,
    upsertCache: async (namespace, key, value) => { cache.set(`${namespace}:${key}`, JSON.parse(JSON.stringify(value))); },
    markReady: async (owner, repo, number) => { calls.push(`${owner}/${repo}#${number}`); return markReady(owner, repo, number); },
    event: async (_key, kind, detail) => { events.push(`${kind} ${detail}`); },
    afterReady: async () => { broadcasts += 1; },
  });
  return { gate, calls, events, broadcasts: () => broadcasts };
}

test('only open issues and guessed decisions the owner has not confirmed wait on the owner', () => {
  const run = build({ issues: [issue(1, 'resolved'), issue(2, 'open')] });
  assert.deepStrictEqual(ownerPending(run, []), { issues: [2], decisions: [2, 3] });
  assert.deepStrictEqual(ownerPending(run, [2]), { issues: [2], decisions: [3] });
});

test('a ledger decision sent as SHOV by an older kit is read as GUESS and waits on the owner', () => {
  const decisions = normalizeDecisions([{ n: 1, text: 'Keep the export', status: 'SHOV', by: 'arbiter' }, { n: 2, text: 'Drop the cache', status: 'shov' }]);
  assert.deepStrictEqual(decisions.map((item) => item.status), ['GUESS', 'GUESS']);
  assert.deepStrictEqual(ownerPending(build({ decisions }), [2]), { issues: [], decisions: [1] });
});

test('the pull requests stay draft until every guessed decision is confirmed, then go up for review once', async () => {
  const w = world();
  assert.deepStrictEqual(await w.gate.settle(build()), [], 'D-2 and D-3 wait on the owner');
  assert.deepStrictEqual(w.calls, [], 'GitHub is not asked while something waits');

  await assert.rejects(w.gate.confirm(build(), [1, 4]), /D-1, D-4 is not a decision sous took on your behalf/);
  assert.deepStrictEqual(await w.gate.confirm(build(), [2]), [2]);
  assert.deepStrictEqual(await w.gate.settle(build()), [], 'D-3 still waits');
  assert.deepStrictEqual(await w.gate.confirm(build(), [3, 2]), [2, 3]);
  assert.deepStrictEqual(await w.gate.confirmed('ZED-1'), [2, 3]);

  assert.deepStrictEqual(await w.gate.settle(build()), ['https://github.com/o/be/pull/1', 'https://github.com/o/fe/pull/2']);
  assert.deepStrictEqual(w.calls, ['o/be#1', 'o/fe#2']);
  assert.strictEqual(w.broadcasts(), 1, 'the broadcast is told once the pull requests are up');
  assert.ok(w.events.includes('OWNER_CONFIRMED D-3, D-2') && w.events.includes('PR_READY https://github.com/o/be/pull/1 https://github.com/o/fe/pull/2'));

  assert.deepStrictEqual(await w.gate.settle(build()), [], 'a later ledger push asks GitHub nothing');
  assert.deepStrictEqual(w.calls.length, 2);
});

test('an open issue holds the gate, and a ready pull request is checked once without a broadcast', async () => {
  const w = world(async () => false);
  const run = build({ decisions: [decision(1, 'DECIDED')], issues: [issue(1, 'open')] });
  assert.deepStrictEqual(await w.gate.settle(run), []);
  assert.deepStrictEqual(w.calls, []);
  assert.deepStrictEqual(await w.gate.settle({ ...run, issues: [issue(1, 'resolved')] }), []);
  assert.deepStrictEqual([w.calls, w.broadcasts()], [['o/be#1', 'o/fe#2'], 0], 'not drafts: nothing marked');
  await w.gate.settle({ ...run, issues: [issue(1, 'resolved')] });
  assert.strictEqual(w.calls.length, 2, 'checked pull requests are not asked again');
});

test('reviews and builds without a pull request are never released; a GitHub failure is retried on the next push', async () => {
  const w = world();
  const settled = { decisions: [decision(1, 'DECIDED')] };
  assert.deepStrictEqual(await w.gate.settle(build({ ...settled, kind: 'review' })), []);
  assert.deepStrictEqual(await w.gate.settle(build({ ...settled, prBe: null, prFe: null })), []);
  assert.deepStrictEqual(w.calls, []);

  let fail = true;
  const flaky = world(async () => { if (fail) throw Object.assign(new Error('x'), { response: { status: 502 } }); return true; });
  assert.deepStrictEqual(await flaky.gate.settle(build({ ...settled, prFe: null })), []);
  assert.ok(flaky.events.includes('PR_READY_FAILED https://github.com/o/be/pull/1: 502'));
  fail = false;
  assert.deepStrictEqual(await flaky.gate.settle(build({ ...settled, prFe: null })), ['https://github.com/o/be/pull/1']);
});

test('a production-data build with no blocker goes up for review and out to Discord like any other', async () => {
  const w = world();
  const run = build({ productionData: true, decisions: [decision(39, 'GUESS')], issues: [issue(17, 'resolved')] });
  assert.deepStrictEqual(await w.gate.settle(run), [], 'D-39 still waits on the owner');
  await w.gate.confirm(run, [39]);
  assert.deepStrictEqual(await w.gate.settle(run), ['https://github.com/o/be/pull/1', 'https://github.com/o/fe/pull/2']);
  assert.strictEqual(w.broadcasts(), 1);
});

test('nothing is released while sous works on the build: an answer just reopened it, or a permission prompt is open', async () => {
  const w = world();
  await w.gate.confirm(build(), [2, 3]);
  assert.deepStrictEqual(await w.gate.settle(build({ activity: 'ACTIVE', activityDetail: 'Bash' })), [], 'a turn is under way');
  assert.deepStrictEqual(await w.gate.settle(build({ activity: 'WAITING', activityDetail: 'notification' })), [], 'a prompt mid-turn');
  assert.deepStrictEqual(await w.gate.settle(build({ activity: 'WAITING', activityDetail: 'gate' })), ['https://github.com/o/be/pull/1', 'https://github.com/o/fe/pull/2'], 'the ledger waits on the owner');
  assert.strictEqual(stillWorking({ activity: 'IDLE', activityDetail: null }), false);
});

test('an ACTIVE run with no hook event for ten minutes is not working: a ledger push does not keep it busy', () => {
  assert.strictEqual(stillWorking({ activity: 'ACTIVE', activityDetail: 'Bash', eventIdleSeconds: 30 }), true);
  assert.strictEqual(stillWorking({ activity: 'ACTIVE', activityDetail: 'Bash', eventIdleSeconds: 24 * 3600 }), false, 'QRD-1275 sat ACTIVE · Bash from the day before');
  assert.strictEqual(stillWorking({ activity: 'ACTIVE', activityDetail: 'Bash', eventIdleSeconds: null }), true);
});

test('the sweep releases and posts quiet builds at their pull request stage, and leaves the rest', async () => {
  const settled: string[] = [];
  const posted: string[] = [];
  const pr = (status: string) => [{ url: 'https://github.com/o/r/pull/1', number: 1, repo: 'o/r', status }];
  const runs = [
    { ...build(), key: 'QRD-1275', stage: 'pr', activity: 'ACTIVE', activityDetail: 'Bash', eventIdleSeconds: 86400, pullRequests: pr('open') },
    { ...build(), key: 'QRD-1286', stage: 'pr', activity: 'WAITING', activityDetail: 'gate', eventIdleSeconds: 60, pullRequests: pr('draft') },
    { ...build(), key: 'QRD-9', stage: 'pr', activity: 'ACTIVE', activityDetail: 'Bash', eventIdleSeconds: 20, pullRequests: pr('open') },
    { ...build(), key: 'QRD-7', stage: 'code', activity: 'IDLE', activityDetail: null, eventIdleSeconds: 9000, pullRequests: pr('open') },
    { ...build(), key: 'QRD-8', kind: 'review', stage: 'pr', activity: 'IDLE', activityDetail: null, eventIdleSeconds: 9000, pullRequests: pr('open') },
  ] as never[];
  await sweepReleases({
    list: async () => runs,
    gate: { settle: async (run) => { settled.push(run.key); return []; } },
    broadcast: async (run) => { posted.push(run.key); },
  });
  assert.deepStrictEqual(settled, ['QRD-1275', 'QRD-1286'], 'a fresh ACTIVE run, a run still at code and a review are left alone');
  assert.deepStrictEqual(posted, ['QRD-1275'], 'only a build with a pull request out of draft is offered to the broadcast');
});

test('guesses on a done or merged build are kept as built, once, and open issues still wait on the owner', async () => {
  const w = world();
  const written: Array<{ key: string; decisions: number[]; auto: string | null | undefined }> = [];
  const cache = new Map<string, unknown>();
  const gate = new DecisionGate({
    getCache: async (namespace, key) => cache.get(`${namespace}:${key}`) ?? null,
    upsertCache: async (namespace, key, value) => { cache.set(`${namespace}:${key}`, JSON.parse(JSON.stringify(value))); },
    markReady: async () => true,
    event: async (_key, kind, detail) => { w.events.push(`${kind} ${detail}`); },
    afterReady: async () => undefined,
    writeLedger: async (key, _machine, decisions, auto) => { written.push({ key, decisions: decisions.map((item) => item.n), auto }); return 'written'; },
  });
  const runs = [
    build({ key: 'ZED-1', finished: true, issues: [issue(1, 'open')] }),
    build({ key: 'ZED-2', finished: false }),
    build({ key: 'ZED-3', kind: 'review', finished: true }),
    build({ key: 'ZED-4', finished: true, decisions: [decision(1, 'DECIDED')] }),
  ];
  const list = async () => runs as never;
  await gate.confirm(runs[0] as never, [3]);
  assert.deepStrictEqual(await keepFinishedGuesses({ list, gate }), [{ key: 'ZED-1', decisions: [2] }], 'only the unanswered guess of the finished build');
  assert.deepStrictEqual(await gate.confirmed('ZED-1'), [2, 3]);
  assert.deepStrictEqual(await gate.autoConfirmed('ZED-1'), [2], 'the owner confirmed D-3 and it stays an owner answer');
  assert.deepStrictEqual(await gate.confirmed('ZED-2'), [], 'a build still at work keeps asking');
  assert.deepStrictEqual(await gate.confirmed('ZED-3'), [], 'a review is never asked');
  assert.deepStrictEqual(written.map((item) => [item.key, item.decisions, item.auto]), [['ZED-1', [3], null], ['ZED-1', [2], AUTO_KEEP_REASON]]);
  assert.ok(w.events.includes('AUTO_CONFIRMED D-2 (ticket done)'), w.events.join(' | '));
  assert.deepStrictEqual(ownerPending(runs[0] as never, await gate.confirmed('ZED-1')), { issues: [1], decisions: [] }, 'the open issue is not answered');
  assert.deepStrictEqual(await keepFinishedGuesses({ list, gate }), [], 'a second sweep keeps nothing again');
  assert.strictEqual(written.length, 2);
});

test('Sous flow Decisions continue: guesses do not hold the pull requests; ask first holds them; an open issue always holds', async () => {
  const withHold = (hold: boolean | Error) => {
    const cache = new Map<string, unknown>();
    const calls: string[] = [];
    const gate = new DecisionGate({
      getCache: async (namespace, key) => cache.get(`${namespace}:${key}`) ?? null,
      upsertCache: async (namespace, key, value) => { cache.set(`${namespace}:${key}`, JSON.parse(JSON.stringify(value))); },
      markReady: async (owner, repo, number) => { calls.push(`${owner}/${repo}#${number}`); return true; },
      event: async () => undefined,
      afterReady: async () => undefined,
      guessesHold: async () => { if (hold instanceof Error) throw hold; return hold; },
    });
    return { gate, calls };
  };
  const go = withHold(false);
  assert.deepStrictEqual(await go.gate.settle(build()), ['https://github.com/o/be/pull/1', 'https://github.com/o/fe/pull/2'], 'continue: D-2 and D-3 are confirmed later');
  const ask = withHold(true);
  assert.deepStrictEqual(await ask.gate.settle(build()), [], 'ask first: the guesses wait on the owner');
  assert.deepStrictEqual(ask.calls, []);
  const unreadable = withHold(new Error('db'));
  assert.deepStrictEqual(await unreadable.gate.settle(build()), [], 'an unreadable flow holds, as before');
  const asked = withHold(false);
  assert.deepStrictEqual(await asked.gate.settle(build({ issues: [issue(5, 'open')] })), [], 'an open issue still waits on the owner');
});

test('a build before its pull request stage stays draft after the last answer, so Ready and the Discord post come together', async () => {
  const w = world();
  await w.gate.confirm(build(), [2, 3]);
  assert.deepStrictEqual(await w.gate.settle(build({ stage: 'evidence' })), []);
  assert.deepStrictEqual(w.calls, []);
  assert.deepStrictEqual(await w.gate.settle(build({ stage: 'pr' })), ['https://github.com/o/be/pull/1', 'https://github.com/o/fe/pull/2']);
  assert.strictEqual(w.broadcasts(), 1);
});

test('a build whose local QA has not passed keeps its drafts and says why once; it goes up when QA passes', async () => {
  let hold: string | null = 'latest local QA r1 is REVISION';
  const cache = new Map<string, unknown>();
  const events: string[] = [];
  const marked: string[] = [];
  const gate = new DecisionGate({
    getCache: async (namespace, key) => cache.get(`${namespace}:${key}`) ?? null,
    upsertCache: async (namespace, key, value) => { cache.set(`${namespace}:${key}`, JSON.parse(JSON.stringify(value))); },
    markReady: async (owner, repo, number) => { marked.push(`${repo}#${number}`); return true; },
    event: async (_key, kind, detail) => { events.push(`${kind} ${detail}`); },
    afterReady: async () => undefined,
    qaHold: async () => hold,
  });
  const run = build({ decisions: [decision(1, 'DECIDED')], stage: 'pr' });
  assert.deepStrictEqual(await gate.settle(run), []);
  assert.deepStrictEqual(await gate.settle(run), []);
  assert.deepStrictEqual(events, ['PR_READY_HELD latest local QA r1 is REVISION']);
  hold = null;
  assert.deepStrictEqual(await gate.settle(run), ['https://github.com/o/be/pull/1', 'https://github.com/o/fe/pull/2']);
  assert.deepStrictEqual(marked, ['be#1', 'fe#2']);
});
