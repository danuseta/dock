import assert from 'node:assert';
import test from 'node:test';
import { Conductor, HELD_MAX_ATTEMPTS, machineHold, HELD_RETRY_BASE_MS, MAX_RESUMES_PER_DAY, RESTARTED, resumePrompt, sessionClass, staleApproval, type ConductorStore, type JobQuery, type MachineSample, type SessionLite, type StoredJob } from '../integrations/conductor';
import { DEFAULT_LIMITS, type ConductorLimits } from '../integrations/conductor-limits';

const NOW = new Date('2026-12-03T03:00:00.000Z');

function memoryStore() {
  const jobs: StoredJob[] = [];
  let sequence = 0;
  let clock = NOW.getTime();
  const matches = (job: StoredJob, query: JobQuery) => (!query.states || query.states.includes(job.state)) && (!query.weights || query.weights.includes(job.weight)) && (!query.kind || job.kind === query.kind)
    && (!query.ticketKey || job.ticketKey === query.ticketKey) && (!query.sessionId || job.sessionId === query.sessionId)
    && (!query.dedupKey || job.dedupKey === query.dedupKey) && (!query.since || job.createdAt >= query.since);
  const store: ConductorStore = {
    createJob: async (data) => {
      clock += 1000;
      const job: StoredJob = { id: `job-${++sequence}`, slot: null, attempts: 0, startedAt: null, finishedAt: null, createdAt: new Date(clock), holdReason: null, result: null, ...data } as StoredJob;
      jobs.push(job);
      return { ...job };
    },
    updateJob: async (id, data) => {
      const job = jobs.find((row) => row.id === id)!;
      Object.assign(job, data);
      return { ...job };
    },
    getJob: async (id) => { const job = jobs.find((row) => row.id === id); return job ? { ...job } : null; },
    listJobs: async (query) => {
      const list = jobs.filter((job) => matches(job, query)).map((job) => ({ ...job }));
      if (query.newestFirst) list.reverse();
      return list.slice(0, query.limit ?? 100);
    },
    openJobFor: async (kind, ticketKey) => jobs.find((job) => job.kind === kind && job.ticketKey === ticketKey && ['queued', 'held', 'running'].includes(job.state)) ?? null,
    countByState: async () => jobs.reduce<Record<string, number>>((counts, job) => ({ ...counts, [job.state]: (counts[job.state] ?? 0) + 1 }), {}),
  };
  return { store, jobs };
}

const session = (id: string, title: string, extra: Partial<SessionLite> = {}): SessionLite => ({
  id, title, ticketKey: /QRD-\d+/.exec(title)?.[0] ?? null, status: 'running', statusDetail: null, mode: 'work', origin: 'cron', claudeSessionId: 'c-1', updatedAt: NOW, ...extra,
});

function world(options: { limits?: Partial<ConductorLimits>; sample?: Partial<MachineSample>; sessions?: SessionLite[]; active?: boolean; closed?: string[] } = {}) {
  const memory = memoryStore();
  const state = {
    limits: { ...DEFAULT_LIMITS, qaSandboxes: 2, ...options.limits },
    sample: { load1: 3, freeRamGb: 20, mongoUp: true, redisUp: true, at: NOW.getTime(), ...options.sample } as MachineSample,
    sessions: options.sessions ?? [] as SessionLite[],
    active: options.active ?? true,
    actions: [] as Array<{ did: string; result: string }>,
    events: [] as Array<{ kind: string; summary: string; payload?: unknown }>,
    failSessions: false,
    now: NOW,
  };
  const conductor = new Conductor({
    limits: async () => state.limits,
    saveLimits: async (limits) => { state.limits = limits; },
    sample: async () => state.sample,
    sessions: async () => { if (state.failSessions) throw new Error('db down'); return state.sessions; },
    active: async () => state.active,
    ticketClosed: async (key) => (options.closed ?? []).includes(key),
    store: memory.store,
    gates: null,
    now: () => state.now,
  });
  conductor.setTimeline(async (action) => { state.actions.push({ did: action.did, result: action.result }); }, async (event) => { state.events.push(event); });
  return { conductor, state, jobs: memory.jobs, store: memory.store };
}

const firstTurn = (title: string, extra: Partial<SessionLite> = {}) => session('new', title, { status: 'queued', claudeSessionId: null, ...extra });

test('session classes: Task, Review and Scout are heavy, QA- takes a sandbox, Guild Master, Duet and Judge are exempt', () => {
  assert.strictEqual(sessionClass({ title: 'Task-QRD-1', mode: 'work' }), 'heavy');
  assert.strictEqual(sessionClass({ title: 'Review-QRD-1', mode: 'work' }), 'heavy');
  assert.strictEqual(sessionClass({ title: 'Scout-QRD-1', mode: 'work' }), 'heavy');
  assert.strictEqual(sessionClass({ title: 'QA-QRD-1', mode: 'work' }), 'qa');
  assert.strictEqual(sessionClass({ title: 'Task-QRD-1', mode: 'gm' }), 'exempt');
  assert.strictEqual(sessionClass({ title: 'Duet-danu-20261203', mode: 'work' }), 'exempt');
  assert.strictEqual(sessionClass({ title: 'Judge-QRD-1', mode: 'work' }), 'exempt');
  assert.strictEqual(sessionClass({ title: 'Manual chat', mode: 'work' }), 'other');
});

test('a first cron turn is held while the load is at the limit or free RAM is low, Mongo or Redis down', async () => {
  const high = world({ sample: { load1: 76 } });
  assert.strictEqual(await high.conductor.startGate(firstTurn('Task-QRD-1'), { id: 1 }), 'Held by Conductor: load 76 ≥ 15');
  const ram = world({ sample: { freeRamGb: 1.4 } });
  assert.strictEqual(await ram.conductor.startGate(firstTurn('QA-QRD-1'), { id: 1 }), 'Held by Conductor: free RAM 1.4 GB < 2');
  const mongo = world({ sample: { mongoUp: false } });
  assert.strictEqual(await mongo.conductor.startGate(firstTurn('Task-QRD-1'), { id: 1 }), 'Held by Conductor: Mongo down');
  assert.strictEqual(await world().conductor.startGate(firstTurn('Task-QRD-1'), { id: 1 }), null);
});

test('heavy slots count automatic and manual sessions; only the first turn of a cron session is held', async () => {
  const sessions = [session('a', 'Task-QRD-2'), session('b', 'Review-QRD-3', { origin: 'manual' })];
  const { conductor } = world({ sessions });
  assert.strictEqual(await conductor.startGate(firstTurn('Task-QRD-1'), { id: 1 }), 'Held by Conductor: 2 of 2 heavy in use');
  assert.strictEqual(await conductor.startGate(firstTurn('Task-QRD-1', { claudeSessionId: 'c-9' }), { id: 1 }), null, 'a later turn starts');
  assert.strictEqual(await conductor.startGate(firstTurn('Task-QRD-1', { origin: 'manual' }), { id: 1 }), null, 'a manual session is counted, never held');
  assert.strictEqual(await conductor.startGate(firstTurn('Duet-danu-20261203'), { id: 1 }), null);
  assert.strictEqual(await conductor.startGate(firstTurn('Judge-QRD-1'), { id: 1 }), null);
  assert.strictEqual(await conductor.startGate(firstTurn('Task-QRD-1', { mode: 'gm' }), { id: 1 }), null);
});

test('Guild Master, Duet and Judge sessions do not fill a heavy slot', async () => {
  const sessions = [session('a', 'Task-QRD-2'), session('g', 'Task-QRD-5', { mode: 'gm' }), session('d', 'Duet-danu-20261203'), session('j', 'Judge-QRD-7')];
  assert.strictEqual(await world({ sessions }).conductor.startGate(firstTurn('Task-QRD-1'), { id: 1 }), null);
});

test('a gate error never blocks a session, and Duet off holds nothing', async () => {
  const broken = world({ sample: { load1: 99 } });
  broken.state.failSessions = true;
  broken.state.sample = { ...broken.state.sample, load1: 1 };
  assert.strictEqual(await broken.conductor.startGate(firstTurn('Task-QRD-1'), { id: 1 }), null);
  assert.strictEqual(await world({ sample: { load1: 99 }, active: false }).conductor.startGate(firstTurn('Task-QRD-1'), { id: 1 }), null);
});

test('qaFull: Duet off keeps the single QA slot; Duet on allows qaSandboxes at once', async () => {
  const sessions = [session('q1', 'QA-QRD-1')];
  assert.strictEqual(await world({ sessions, active: false }).conductor.qaFull('QRD-2'), true, 'old rule: any other live QA session');
  assert.strictEqual(await world({ sessions, active: false }).conductor.qaFull('QRD-1'), false);
  assert.strictEqual(await world({ sessions }).conductor.qaFull('QRD-2'), false, 'one of two sandboxes in use');
  const two = [...sessions, session('q2', 'QA-QRD-2', { status: 'queued' })];
  assert.strictEqual(await world({ sessions: two }).conductor.qaFull('QRD-3'), true, 'the third QA waits');
  assert.strictEqual(await world({ sessions: two, active: false }).conductor.qaSlotFor('QRD-3'), null);
});

test('QA sandboxes 1 and 2 go to two tickets; a freed slot is reused', async () => {
  const w = world();
  assert.strictEqual(await w.conductor.qaSlotFor('QRD-1'), 1);
  w.state.sessions = [session('q1', 'QA-QRD-1', { status: 'queued' })];
  assert.strictEqual(await w.conductor.qaSlotFor('QRD-2'), 2);
  assert.strictEqual(await w.conductor.qaSlotFor('QRD-1'), 1, 'the same ticket keeps its slot');
  w.state.sessions = [session('q2', 'QA-QRD-2')];
  assert.strictEqual(await w.conductor.qaSlotFor('QRD-3'), 3, 'slot 1 stays reserved while its QA session may still show up');
  w.state.now = new Date(NOW.getTime() + 11 * 60_000);
  assert.strictEqual(await w.conductor.qaSlotFor('QRD-4'), 1, 'slot 1 is free again once QRD-1 has no live session');
});

test('a second QA job for a ticket is dropped; a third QA waits with two sandboxes in use', async () => {
  const w = world({ sessions: [session('q1', 'QA-QRD-1'), session('q2', 'QA-QRD-2')] });
  const ran: string[] = [];
  w.conductor.register('qa', async (job) => { ran.push(job.ticketKey!); return { ok: true, result: 'started' }; });
  const held = await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-3' });
  assert.deepStrictEqual([held.state, held.reason], ['held', '2 of 2 QA sandboxes in use']);
  const again = await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-3' });
  assert.strictEqual(again.state, 'dropped');
  assert.ok(w.state.actions.some((action) => action.did === 'Dropped the duplicate'));
  assert.strictEqual((await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1' })).state, 'dropped', 'a live QA session of the ticket');
  w.state.sessions = [session('q1', 'QA-QRD-1')];
  await w.conductor.pump();
  assert.deepStrictEqual(ran, ['QRD-3']);
  assert.strictEqual(w.jobs.find((job) => job.id === held.jobId)!.slot, 'QA sandbox 2');
  assert.strictEqual(w.jobs.find((job) => job.id === held.jobId)!.state, 'done');
});

test('heavy jobs started in one pass count against the slots; light jobs skip the machine checks', async () => {
  const w = world({ sample: { load1: 80 } });
  const ran: string[] = [];
  w.conductor.register('task', async (job) => { ran.push(job.ticketKey!); return { ok: true, result: 'sent', sessionId: `s-${job.ticketKey}` }; });
  w.conductor.register('status', async () => ({ ok: false, result: 'latest QA run is REVISION', held: 'latest QA run is REVISION' }));
  assert.strictEqual((await w.conductor.enqueue({ kind: 'task', ticketKey: 'QRD-1', payload: { prompt: 'go' } })).reason, 'load 80 ≥ 15');
  const status = await w.conductor.enqueue({ kind: 'status', ticketKey: 'QRD-1', payload: { target: 'UAT CHECK' } });
  assert.deepStrictEqual([status.state, status.reason], ['held', 'latest QA run is REVISION'], 'the gate refusal holds the job');
  for (const key of ['QRD-2', 'QRD-3']) await w.conductor.enqueue({ kind: 'task', ticketKey: key, payload: { prompt: 'go' } });
  w.state.sample = { ...w.state.sample, load1: 2 };
  await w.conductor.pump();
  assert.deepStrictEqual(ran, ['QRD-1', 'QRD-2'], 'two heavy slots, the third waits');
  assert.strictEqual(w.jobs.find((job) => job.ticketKey === 'QRD-3')!.holdReason, '2 of 2 heavy in use');
  assert.strictEqual(w.jobs.find((job) => job.kind === 'status')!.attempts, 1, 'a held light job is not retried by the pump');
});

test('resume: once per closed Task or QA turn, at most twice a day, never a Review session', async () => {
  const w = world();
  const sent: string[] = [];
  w.conductor.register('resume', async (job) => { sent.push(JSON.parse(job.payload).sessionId); return { ok: true, result: 'resumed' }; });
  const closed = (id: string, title: string, at: Date, detail = 'The turn ran too long') => session(id, title, { status: 'error', statusDetail: detail, updatedAt: at });
  w.state.sessions = [closed('t1', 'Task-QRD-1', new Date(NOW.getTime() - 60_000)), closed('r1', 'Review-QRD-1', NOW), closed('q1', 'QA-QRD-2', NOW, 'The bridge stopped answering'), closed('x', 'Task-QRD-3', NOW, 'Stopped')];
  await w.conductor.sweep();
  await w.conductor.sweep();
  assert.deepStrictEqual(sent.sort(), ['q1', 't1'], 'one resume per closed turn; Review and a stopped turn are left');
  for (let n = 2; n <= 4; n += 1) {
    w.state.sessions = [closed('t1', 'Task-QRD-1', new Date(NOW.getTime() + n * 60_000))];
    await w.conductor.onTurnEnded({ sessionId: 't1', ticketKey: 'QRD-1', failed: true });
  }
  assert.strictEqual(sent.filter((id) => id === 't1').length, MAX_RESUMES_PER_DAY);
  assert.ok(/Work in short steps: one step per turn/.test(resumePrompt('The turn ran too long')));
  const off = world({ active: false, sessions: [closed('t1', 'Task-QRD-1', NOW)] });
  off.conductor.register('resume', async () => ({ ok: true, result: 'resumed' }));
  await off.conductor.sweep();
  assert.strictEqual(off.jobs.length, 0, 'Duet off resumes nothing');
});

test('view: null while Duet is off; slots, holding reason and the queue while on', async () => {
  assert.strictEqual(await world({ active: false }).conductor.view(), null);
  const w = world({ sample: { load1: 20 }, sessions: [session('a', 'Task-QRD-1'), session('q', 'QA-QRD-2', { status: 'queued' })] });
  const view = (await w.conductor.view())!;
  assert.deepStrictEqual([view.holding, view.reason, view.limits], [true, 'load 20 ≥ 15', 'max 2 heavy · 2 QA sandboxes · start under load 15']);
  assert.deepStrictEqual(view.slots.map((slot) => `${slot.name}:${slot.holder ?? '-'}:${slot.state}`), ['Heavy 1:Task-QRD-1:running', 'Heavy 2:-:free', 'QA sandbox 1:QA-QRD-2:starting', 'QA sandbox 2:-:free']);
  const status = await w.conductor.status();
  assert.strictEqual(status.load1, 20);
  assert.deepStrictEqual(status.jobs, []);
  await assert.rejects(w.conductor.setLimits({ heavy: 9 }));
  assert.strictEqual((await w.conductor.setLimits({ heavy: 3, qaSandboxes: 1, maxLoad: 30, minFreeRamGb: 4, askBeforeMerge: false })).heavy, 3);
  assert.strictEqual(w.state.limits.heavy, 3);
});

test('an executor that enqueues a job finishes; the new job runs in the same pump', async () => {
  const w = world();
  w.conductor.register('merge', async () => {
    const queued = await w.conductor.enqueue({ kind: 'status', ticketKey: 'QRD-1', payload: { target: 'UAT MERGED' } });
    assert.strictEqual(queued.state, 'queued');
    return { ok: true, result: 'merged' };
  });
  w.conductor.register('status', async () => ({ ok: true, result: 'moved' }));
  const timeout = new Promise((resolve) => setTimeout(() => resolve('deadlock'), 2000).unref());
  const result = await Promise.race([w.conductor.enqueue({ kind: 'merge', ticketKey: 'QRD-1' }), timeout]);
  assert.notStrictEqual(result, 'deadlock');
  assert.deepStrictEqual(w.jobs.map((job) => `${job.kind}=${job.state}`), ['merge=done', 'status=done']);
});

test('held light jobs: retried with a growing wait, failed with a need-you event after the last try, never in the view reason', async () => {
  const w = world();
  let answer: { ok: boolean; result: string; held?: string } = { ok: false, result: 'not merged', held: 'BE #1 is not merged' };
  w.conductor.register('status', async () => answer);
  const job = await w.conductor.enqueue({ kind: 'status', ticketKey: 'QRD-1', payload: { target: 'UAT MERGED' } });
  assert.strictEqual(job.state, 'held');
  assert.strictEqual((await w.conductor.view())!.reason, '', 'a light hold is not a machine hold');
  await w.conductor.sweep();
  assert.strictEqual(w.jobs[0].attempts, 1, 'too early for a retry');
  w.state.now = new Date(NOW.getTime() + HELD_RETRY_BASE_MS);
  await w.conductor.sweep();
  assert.strictEqual(w.jobs[0].attempts, 2);
  answer = { ok: true, result: 'moved' };
  w.state.now = new Date(w.state.now.getTime() + 2 * HELD_RETRY_BASE_MS);
  await w.conductor.sweep();
  assert.strictEqual(w.jobs[0].state, 'done');
  const stuck = world();
  stuck.conductor.register('status', async () => ({ ok: false, result: 'x', held: 'latest QA run is REVISION' }));
  await stuck.conductor.enqueue({ kind: 'status', ticketKey: 'QRD-2', payload: { target: 'UAT CHECK' } });
  stuck.jobs[0].attempts = HELD_MAX_ATTEMPTS;
  await stuck.conductor.sweep();
  assert.strictEqual(stuck.jobs[0].state, 'failed');
  assert.match(stuck.jobs[0].result!, /latest QA run is REVISION/);
  assert.deepStrictEqual(stuck.state.events.map((event) => [event.kind, (event.payload as { level: string }).level]), [['conductor.job-failed', 'need-you']]);
});

test('held light jobs do not starve the queue', async () => {
  const w = world();
  for (let n = 0; n < 201; n += 1) await w.store.createJob({ kind: 'status', ticketKey: `QRD-${n}`, weight: 'light', state: 'held', payload: '{}', dedupKey: null, planItemId: null, sessionId: null, holdReason: 'not merged' });
  w.conductor.register('task', async () => ({ ok: true, result: 'sent' }));
  assert.strictEqual((await w.conductor.enqueue({ kind: 'task', ticketKey: 'QRD-999', payload: { prompt: 'go' } })).state, 'done');
});

test('running jobs a restart cut off fail; this process\'s and fresh ones stay', async () => {
  const w = world();
  const old = await w.store.createJob({ kind: 'merge', ticketKey: 'QRD-1', weight: 'light', state: 'running', payload: '{}', dedupKey: null, planItemId: null, sessionId: null });
  await w.store.updateJob(old.id, { startedAt: new Date(NOW.getTime() - 11 * 60_000) });
  const fresh = await w.store.createJob({ kind: 'merge', ticketKey: 'QRD-2', weight: 'light', state: 'running', payload: '{}', dedupKey: null, planItemId: null, sessionId: null });
  await w.store.updateJob(fresh.id, { startedAt: NOW });
  assert.strictEqual(await w.conductor.failInterrupted(10 * 60_000), 1);
  assert.deepStrictEqual(w.jobs.map((job) => [job.state, job.result]), [['failed', RESTARTED], ['running', null]]);
});

test('resume skips a turn closed over 30 min ago and a ticket that is closed', async () => {
  const w = world({ closed: ['QRD-9'] });
  const sent: string[] = [];
  w.conductor.register('resume', async (job) => { sent.push(JSON.parse(job.payload).sessionId); return { ok: true, result: 'resumed' }; });
  const closed = (id: string, title: string, at: Date) => session(id, title, { status: 'error', statusDetail: 'The turn ran too long', updatedAt: at });
  w.state.sessions = [closed('old', 'Task-QRD-1', new Date(NOW.getTime() - 31 * 60_000)), closed('done', 'Task-QRD-9', NOW), closed('ok', 'QA-QRD-3', new Date(NOW.getTime() - 29 * 60_000))];
  await w.conductor.sweep();
  assert.deepStrictEqual(sent, ['ok']);
});

test('a dedup key the database already holds drops the job instead of throwing', async () => {
  const w = world();
  w.conductor.register('notify', async () => ({ ok: true, result: 'sent' }));
  const create = w.store.createJob;
  w.store.createJob = async (data) => { if (data.dedupKey === 'k1' && data.state === 'queued') throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }); return create(data); };
  assert.deepStrictEqual(await w.conductor.enqueue({ kind: 'notify', dedupKey: 'k1' }), { state: 'dropped', jobId: null, reason: 'already queued as k1' });
});

test('a job an executor queues from a timer after the pass runs and returns its real state', async () => {
  const w = world();
  let later: Promise<{ state: string }> | null = null;
  let fire: () => void = () => undefined;
  const fired = new Promise<void>((resolve) => { fire = resolve; });
  w.conductor.register('merge', async () => {
    setTimeout(() => { later = w.conductor.enqueue({ kind: 'status', ticketKey: 'QRD-2' }); fire(); }, 5);
    return { ok: true, result: 'merged' };
  });
  w.conductor.register('status', async () => ({ ok: true, result: 'moved' }));
  await w.conductor.enqueue({ kind: 'merge', ticketKey: 'QRD-1' });
  await fired;
  assert.strictEqual((await later!).state, 'done');
});

test('a failed job frees its dedup key for a new try', async () => {
  const w = world();
  let ok = false;
  w.conductor.register('notify', async () => ({ ok, result: ok ? 'sent' : 'no push' }));
  assert.strictEqual((await w.conductor.enqueue({ kind: 'notify', dedupKey: 'k1' })).state, 'failed');
  ok = true;
  assert.strictEqual((await w.conductor.enqueue({ kind: 'notify', dedupKey: 'k1' })).state, 'done');
  assert.strictEqual((await w.conductor.enqueue({ kind: 'notify', dedupKey: 'k1' })).state, 'dropped');
});

test('a developer-approved merge held past 2 h is stale; a fresh or first run is not', () => {
  const approvedAt = new Date(NOW.getTime() - 3 * 3600_000).toISOString();
  const job = { attempts: 2, createdAt: NOW };
  assert.strictEqual(staleApproval(job, { approvedBy: 'developer', approvedAt }, NOW), true);
  assert.strictEqual(staleApproval({ ...job, attempts: 1 }, { approvedBy: 'developer', approvedAt }, NOW), false);
  assert.strictEqual(staleApproval(job, { approvedBy: 'developer', approvedAt: new Date(NOW.getTime() - 3600_000).toISOString() }, NOW), false);
  assert.strictEqual(staleApproval(job, { approvedAt }, NOW), false);
  assert.strictEqual(staleApproval({ attempts: 3, createdAt: new Date(NOW.getTime() - 5 * 3600_000) }, { approvedBy: 'developer' }, NOW), true);
});

test('in a cgroup the CPU gate counts cores busy against 90% of the quota and ignores the host load', () => {
  const base = { load1: null, freeRamGb: 5, ramLimitGb: 12, mongoUp: true, redisUp: true, at: NOW.getTime() };
  assert.strictEqual(machineHold(DEFAULT_LIMITS, { ...base, cpuBusy: 0.2, cpuCores: 6 }), null, 'an idle workspace under a busy host starts work');
  assert.strictEqual(machineHold(DEFAULT_LIMITS, { ...base, cpuBusy: 5.8, cpuCores: 6 }), 'CPU 5.8/6 cores ≥ 5.4');
  assert.strictEqual(machineHold({ ...DEFAULT_LIMITS, maxLoad: 3 }, { ...base, cpuBusy: 3.1, cpuCores: 6 }), 'CPU 3.1/6 cores ≥ 3', 'a lower maxLoad still wins');
  assert.strictEqual(machineHold(DEFAULT_LIMITS, { ...base, cpuBusy: 15, cpuCores: null }), 'CPU 15 cores ≥ 15', 'no quota: maxLoad cores');
  assert.strictEqual(machineHold(DEFAULT_LIMITS, { ...base, cpuBusy: null, cpuCores: 6 }), null, 'no reading yet holds nothing');
  assert.strictEqual(machineHold(DEFAULT_LIMITS, { ...base, load1: 21 }), 'load 21 ≥ 15', 'without a cgroup the load still gates');
});

test('the free RAM gate never asks for more than a quarter of the cgroup memory limit', () => {
  const base = { load1: null, cpuBusy: 0.1, cpuCores: 6, mongoUp: true, redisUp: true, at: NOW.getTime() };
  const stored = { ...DEFAULT_LIMITS, minFreeRamGb: 10 };
  assert.strictEqual(machineHold(stored, { ...base, freeRamGb: 5, ramLimitGb: 12 }), null, '10 GB under a 12 GB limit asks for 3');
  assert.strictEqual(machineHold(stored, { ...base, freeRamGb: 2.5, ramLimitGb: 12 }), 'free RAM 2.5 GB < 3');
  assert.strictEqual(machineHold(stored, { ...base, freeRamGb: 9, ramLimitGb: null }), 'free RAM 9.0 GB < 10', 'no limit: the setting as is');
});
