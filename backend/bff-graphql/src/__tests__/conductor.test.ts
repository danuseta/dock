import assert from 'node:assert';
import test from 'node:test';
import { Conductor, HELD_MAX_ATTEMPTS, INTERRUPTED, SHUTDOWN_DETAIL, lastShutdown, machineHold, qaNightHold, HELD_RETRY_BASE_MS, MAX_RESUMES_PER_DAY, RESTARTED, resumePrompt, serviceEvent, sessionClass, staleApproval, type ConductorStore, type JobQuery, type MachineSample, type SessionLite, type StoredJob } from '../integrations/conductor';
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

function world(options: { limits?: Partial<ConductorLimits>; sample?: Partial<MachineSample>; sessions?: SessionLite[]; active?: boolean; closed?: string[]; tested?: (key: string, since: Date) => { runId: string; be: string | null; fe: string | null; refused?: string | null } | null; runners?: string[] } = {}) {
  const memory = memoryStore();
  const state = {
    limits: { ...DEFAULT_LIMITS, qaSandboxes: 2, ...options.limits },
    sample: { load1: 3, freeRamGb: 20, mongoUp: true, redisUp: true, at: NOW.getTime(), ...options.sample } as MachineSample,
    sessions: options.sessions ?? [] as SessionLite[],
    active: options.active ?? true,
    actions: [] as Array<{ did: string; result: string }>,
    sent: [] as string[],
    events: [] as Array<{ kind: string; summary: string; payload?: unknown }>,
    failSessions: false,
    now: NOW,
    stopped: [] as string[],
    killed: [] as string[],
    killedSince: [] as Array<Date | undefined>,
  };
  const conductor = new Conductor({
    limits: async () => state.limits,
    saveLimits: async (limits) => { state.limits = limits; },
    sample: async () => state.sample,
    sessions: async () => { if (state.failSessions) throw new Error('db down'); return state.sessions; },
    active: async () => state.active,
    ticketClosed: async (key) => (options.closed ?? []).includes(key),
    qaTested: options.tested,
    stopSession: async (id) => { state.stopped.push(id); },
    sendToSession: async (id, text) => { state.sent.push(`${id}: ${text}`); },
    stopQaRunner: (key, since) => { state.killed.push(key); state.killedSince.push(since); return true; },
    liveQaRunners: () => options.runners ?? [],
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
  const sessions = [session('a', 'Task-QRD-2'), session('b', 'Task-QRD-3', { origin: 'manual' })];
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
  const stuck = world({ sessions: [session('s-qa', 'Chat')] });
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
  assert.strictEqual(staleApproval({ ...job, attempts: 1 }, { approvedBy: 'developer', approvedAt, override: 'approvals' }, NOW), true);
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

test('D8: 3 manual reviews leave Duet 1 slot of 4; manual reviews take no heavy slot', async () => {
  const reviews = ['QRD-11', 'QRD-12', 'QRD-13'].map((key, n) => session(`r${n}`, `Review-${key}`, { origin: 'manual', status: n === 2 ? 'queued' : 'running' }));
  const w = world({ sessions: [...reviews, session('cr', 'Review-QRD-20'), session('d', 'Duet-danu-20261203'), session('i', 'Review-QRD-14', { origin: 'manual', status: 'idle' })] });
  assert.deepStrictEqual(await w.conductor.capacity(), { total: 4, reviews: 3, heavyRunning: 1, free: 0, qaFree: true }, 'a cron review is heavy, an idle manual review is not live');
  w.state.sessions = [...reviews];
  assert.deepStrictEqual(await w.conductor.capacity(), { total: 4, reviews: 3, heavyRunning: 0, free: 1, qaFree: true });
  const ran: string[] = [];
  w.conductor.register('build', async (job) => {
    ran.push(job.ticketKey!);
    w.state.sessions = [...w.state.sessions, session(`s-${job.ticketKey}`, `Task-${job.ticketKey}`)];
    return { ok: true, result: 'started', sessionId: `s-${job.ticketKey}` };
  });
  assert.strictEqual((await w.conductor.enqueue({ kind: 'build', ticketKey: 'QRD-1' })).state, 'done');
  const second = await w.conductor.enqueue({ kind: 'build', ticketKey: 'QRD-2' });
  assert.deepStrictEqual([second.state, second.reason], ['held', '4 of 4 slots in use (3 manual reviews)']);
  assert.deepStrictEqual(ran, ['QRD-1']);
  assert.strictEqual((await w.conductor.enqueue({ kind: 'build', ticketKey: 'QRD-2' })).state, 'dropped', 'one open build job per ticket');
  w.state.sessions = [reviews[0]];
  assert.strictEqual(await w.conductor.startGate(firstTurn('Task-QRD-5'), { id: 1 }), null, 'one manual review leaves room under the heavy limit');
  w.state.sessions = [reviews[0], session('t', 'Task-QRD-6'), session('t2', 'Task-QRD-7')];
  assert.strictEqual(await w.conductor.startGate(firstTurn('Task-QRD-5'), { id: 1 }), 'Held by Conductor: 2 of 2 heavy in use', 'the heavy limit still holds');
});

test('E4: a second QA while one is live is queued, never started; a first turn still queued counts', async () => {
  const w = world({ limits: { qaSandboxes: 1 }, sessions: [session('q1', 'QA-QRD-1', { status: 'queued', claudeSessionId: null })] });
  const ran: string[] = [];
  w.conductor.register('qa', async (job) => { ran.push(job.ticketKey!); return { ok: true, result: 'QA session started', sessionId: `qa-${job.ticketKey}` }; });
  const held = await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-2', payload: { prs: [], round: 0 } });
  assert.deepStrictEqual([held.state, held.reason, ran], ['held', '1 of 1 QA sandboxes in use', []]);
  assert.strictEqual(await w.conductor.startGate(firstTurn('QA-QRD-3'), { id: 1 }), 'Held by Conductor: 1 of 1 QA sandboxes in use');
  assert.strictEqual(await w.conductor.startGate(session('q1', 'QA-QRD-1', { status: 'queued', claudeSessionId: null }), { id: 1 }), null, 'the QA session itself is not counted against itself');
  assert.strictEqual((await w.conductor.capacity()).qaFree, false);
  w.state.sessions = [];
  await w.conductor.pump();
  assert.deepStrictEqual(ran, ['QRD-2']);
});

test('L6: a QA run that cannot finish before the 23:00 WIB shutdown waits for the next boot', async () => {
  const at = (iso: string) => new Date(iso);
  assert.strictEqual(qaNightHold(DEFAULT_LIMITS, at('2026-12-03T14:30:00.000Z')), null, '21:30 WIB + 60 min ends 22:30');
  assert.match(qaNightHold(DEFAULT_LIMITS, at('2026-12-03T15:30:00.000Z'))!, /shuts down at 23:00 WIB and a QA run takes up to 60 min/, '22:30 WIB');
  assert.strictEqual(qaNightHold(DEFAULT_LIMITS, at('2026-12-03T16:30:00.000Z')), null, '23:30 WIB, still on: the next shutdown is tomorrow');
  assert.ok(qaNightHold({ workspaceOffHour: 0, qaMaxMinutes: 60 }, at('2026-12-03T16:30:00.000Z')), 'midnight shutdown at 23:30 WIB');
  const w = world({ limits: { qaSandboxes: 1 } });
  w.state.now = at('2026-12-03T15:30:00.000Z');
  const ran: string[] = [];
  w.conductor.register('qa', async (job) => { ran.push(job.ticketKey!); return { ok: true, result: 'started' }; });
  const held = await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1683' });
  assert.strictEqual(held.state, 'held');
  assert.match(held.reason!, /starts after the next boot/);
  w.conductor.register('task', async () => ({ ok: true, result: 'sent' }));
  assert.strictEqual((await w.conductor.enqueue({ kind: 'task', ticketKey: 'QRD-2', payload: { prompt: 'go' } })).state, 'done', 'heavy work is not held by the QA cutoff');
  w.state.now = at('2026-12-04T02:00:00.000Z');
  await w.conductor.pump();
  assert.deepStrictEqual(ran, ['QRD-1683'], 'the next morning it runs');
});

test('E6/E14: at boot interrupted heavy and QA jobs go back to the queue in order, a live one is not duplicated, one event', async () => {
  const w = world({ sessions: [session('q9', 'QA-QRD-9')] });
  const make = (kind: string, ticketKey: string, weight: string) => w.store.createJob({ kind, ticketKey, weight, state: 'running', payload: '{}', dedupKey: null, planItemId: null, sessionId: null });
  const qa = await make('qa', 'QRD-1683', 'qa');
  const build = await make('build', 'QRD-2', 'heavy');
  const alive = await make('qa', 'QRD-9', 'qa');
  const post = await make('discord-post', 'QRD-3', 'light');
  assert.strictEqual(await w.conductor.requeueInterrupted(), 2);
  const byId = (id: string) => w.jobs.find((job) => job.id === id)!;
  assert.deepStrictEqual([byId(qa.id).state, byId(qa.id).holdReason], ['queued', INTERRUPTED]);
  assert.deepStrictEqual([byId(build.id).state, byId(build.id).holdReason], ['queued', INTERRUPTED]);
  assert.deepStrictEqual([byId(alive.id).state, byId(alive.id).sessionId], ['running', 'q9'], 'its QA session still runs, so the job stays pending');
  assert.strictEqual(byId(post.id).state, 'running', 'a light job is left to the restart cleanup, never posted twice');
  assert.deepStrictEqual(w.state.events.map((event) => event.kind), ['conductor.interrupted']);
  assert.strictEqual(await w.conductor.requeueInterrupted(), 0, 'reported once');
  assert.strictEqual(w.state.events.length, 1);
  const order: string[] = [];
  w.conductor.register('qa', async (job) => { order.push(job.ticketKey!); return { ok: true, result: 'started', sessionId: `qa-${job.ticketKey}` }; });
  w.conductor.register('build', async (job) => { order.push(job.ticketKey!); return { ok: true, result: 'started' }; });
  w.state.sessions = [];
  await w.conductor.pump();
  assert.deepStrictEqual(order, ['QRD-1683', 'QRD-2'], 'run again in their old order');
});

test('E2: a finished QA job records the run and the BE and FE commits it tested', async () => {
  let run: { runId: string; be: string | null; fe: string | null } | null = null;
  const seen: Date[] = [];
  const w = world({ tested: (_key, since) => { seen.push(since); return run; } });
  w.conductor.register('qa', async () => ({ ok: true, result: 'QA session started', sessionId: 'qa-1' }));
  await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1', payload: { prs: [] } });
  await w.conductor.sweep();
  assert.strictEqual(w.jobs[0].result, 'QA session started', 'the run is not done yet');
  run = { runId: '20261203T030000Z', be: 'abc1234', fe: 'def5678' };
  await w.conductor.sweep();
  await w.conductor.sweep();
  assert.strictEqual(w.jobs[0].result, 'QA session started; run 20261203T030000Z tested BE abc1234 FE def5678');
  assert.strictEqual(seen[0].getTime(), w.jobs[0].startedAt!.getTime(), 'only a run started after the job');
});

test('M4: an executor-held build waits 1 min doubling between tries and is noted once per reason', async () => {
  const w = world();
  let calls = 0;
  let reason = 'QRD-3 waits on QRD-9';
  w.conductor.register('build', async () => { calls += 1; return { ok: false, result: reason, held: reason }; });
  await w.conductor.enqueue({ kind: 'build', ticketKey: 'QRD-3' });
  for (let n = 0; n < 10; n += 1) await w.conductor.pump();
  const notes = () => w.state.actions.filter((action) => action.did === 'Held build').length;
  assert.deepStrictEqual([calls, w.jobs[0].attempts, notes()], [1, 1, 1], 'no Jira read every pass');
  w.state.now = new Date(NOW.getTime() + 60_000);
  for (let n = 0; n < 10; n += 1) await w.conductor.pump();
  assert.deepStrictEqual([calls, notes()], [2, 1], 'one more try after a minute, the same reason is not noted again');
  w.state.now = new Date(NOW.getTime() + 2 * 60_000);
  await w.conductor.pump();
  assert.strictEqual(calls, 2, 'the second wait is 2 min');
  reason = 'daily cap reached: 6 started today';
  w.state.now = new Date(NOW.getTime() + 3 * 60_000);
  await w.conductor.pump();
  assert.deepStrictEqual([calls, notes()], [3, 2], 'a new reason is noted');
});

test('a cron Task session whose first turn waits counts as heavy; one the Conductor holds does not', async () => {
  const waiting = session('t1', 'Task-QRD-1', { status: 'queued', claudeSessionId: null, statusDetail: 'Waiting for a cron slot (2 of 2 in use)' });
  const held = session('t2', 'Task-QRD-2', { status: 'queued', claudeSessionId: null, statusDetail: 'Held by Conductor: 2 of 2 heavy in use' });
  const later = session('t3', 'Task-QRD-3', { status: 'queued', claudeSessionId: 'c-3' });
  const w = world({ sessions: [waiting, held, later] });
  assert.strictEqual((await w.conductor.capacity()).heavyRunning, 1);
  assert.strictEqual(await w.conductor.startGate(firstTurn('Task-QRD-4'), { id: 1 }), null);
  w.state.sessions = [waiting, session('t5', 'Task-QRD-5')];
  assert.strictEqual(await w.conductor.startGate(firstTurn('Task-QRD-4'), { id: 1 }), 'Held by Conductor: 2 of 2 heavy in use');
});

test('E6: QA started 21:55 WIB, shutdown 23:00, boot 07:00: the QA and the cut-off Task session are queued again once; a session still live is left to the stale sweep', async () => {
  const boot = new Date('2026-12-04T00:00:00.000Z');
  assert.strictEqual(lastShutdown(DEFAULT_LIMITS, boot).toISOString(), '2026-12-03T16:00:00.000Z');
  const cut = (id: string, title: string, at: string, extra: Partial<SessionLite> = {}) => session(id, title, { status: 'error', statusDetail: 'The machine stopped responding', updatedAt: new Date(at), ...extra });
  const w = world({ sessions: [
    cut('q', 'QA-QRD-1683', '2026-12-03T14:55:00.000Z'),
    cut('t', 'Task-QRD-2', '2026-12-03T15:40:00.000Z'),
    cut('live', 'Task-QRD-7', '2026-12-03T15:40:00.000Z', { status: 'running', statusDetail: null }),
    cut('m', 'Task-QRD-3', '2026-12-03T15:40:00.000Z', { origin: 'manual' }),
    cut('s', 'Task-QRD-4', '2026-12-03T15:40:00.000Z', { statusDetail: 'Stopped' }),
    cut('old', 'QA-QRD-5', '2026-12-02T14:55:00.000Z'),
    cut('idle', 'QA-QRD-6', '2026-12-03T15:00:00.000Z', { status: 'idle', statusDetail: null }),
  ] });
  w.state.now = boot;
  const ran: string[] = [];
  w.conductor.register('qa', async (job) => { ran.push(`qa ${job.ticketKey}`); return { ok: true, result: 'QA session started', sessionId: 'qa-new' }; });
  w.conductor.register('resume', async (job) => { ran.push(`resume ${job.ticketKey} ${JSON.parse(job.payload).detail}`); return { ok: true, result: 'resumed' }; });
  assert.strictEqual(await w.conductor.resumeAfterShutdown(), 2);
  assert.deepStrictEqual(ran, ['qa QRD-1683', `resume QRD-2 ${SHUTDOWN_DETAIL}`], 'the 30 min resume window does not block them');
  assert.strictEqual(await w.conductor.resumeAfterShutdown(), 0, 'once per session and shutdown');
  assert.strictEqual(ran.length, 2);
  const open = world({ sessions: [cut('q', 'QA-QRD-1683', '2026-12-03T14:55:00.000Z')] });
  open.state.now = boot;
  await open.store.createJob({ kind: 'qa', ticketKey: 'QRD-1683', weight: 'qa', state: 'held', payload: '{}', dedupKey: null, planItemId: null, sessionId: null });
  assert.strictEqual(await open.conductor.resumeAfterShutdown(), 0, 'a QA job already open for the ticket');
  const off = world({ active: false, sessions: [cut('q', 'QA-QRD-1683', '2026-12-03T14:55:00.000Z')] });
  off.state.now = boot;
  assert.strictEqual(await off.conductor.resumeAfterShutdown(), 0, 'Duet off');
});

test('cancel: a queued or held job is dropped; a started one stops its session; a running one cannot be cancelled', async () => {
  const w = world({ sample: { load1: 80 } });
  w.conductor.register('build', async () => ({ ok: true, result: 'started', sessionId: 's-9' }));
  const held = await w.conductor.enqueue({ kind: 'build', ticketKey: 'QRD-1' });
  assert.strictEqual(held.state, 'held');
  assert.strictEqual(await w.conductor.cancel(held.jobId!), true);
  assert.deepStrictEqual([w.jobs[0].state, w.jobs[0].result], ['dropped', 'cancelled by the developer']);
  assert.strictEqual((await w.conductor.enqueue({ kind: 'build', ticketKey: 'QRD-1' })).state, 'held', 'the ticket may be queued again');
  w.state.sample = { ...w.state.sample, load1: 1 };
  await w.conductor.pump();
  const done = w.jobs.find((job) => job.state === 'done')!;
  assert.strictEqual(await w.conductor.cancel(done.id), true);
  assert.deepStrictEqual(w.state.stopped, ['s-9']);
  assert.strictEqual(w.jobs.find((job) => job.id === done.id)!.state, 'dropped');
  const running = await w.store.createJob({ kind: 'build', ticketKey: 'QRD-2', weight: 'heavy', state: 'running', payload: '{}', dedupKey: null, planItemId: null, sessionId: null });
  assert.strictEqual(await w.conductor.cancel(running.id), false);
  assert.strictEqual(await w.conductor.cancel('nope'), false);
});

test('two QA sessions the Conductor holds never hold each other: the first free check lets one start', async () => {
  const heldDetail = 'Held by Conductor: 1 of 1 QA sandboxes in use';
  const sessions = [
    session('q1', 'QA-QRD-1670 (3)', { status: 'queued', statusDetail: heldDetail, claudeSessionId: null }),
    session('q2', 'QA-QRD-1646 (3)', { status: 'queued', statusDetail: heldDetail, claudeSessionId: null }),
  ];
  const { conductor } = world({ sessions, limits: { qaSandboxes: 1 } });
  assert.strictEqual(await conductor.startGate(sessions[0], { id: 1 }), null);
  assert.strictEqual(await conductor.qaFull('QRD-9'), false);
  const running = [session('r', 'QA-QRD-1659 (4)'), ...sessions];
  assert.strictEqual(await world({ sessions: running, limits: { qaSandboxes: 1 } }).conductor.startGate(sessions[0], { id: 1 }), `Held by Conductor: ${'1 of 1 QA sandboxes in use'}`);
});

test('a service event says down when a service goes down and up once every service is back, so Duet stops waiting', () => {
  assert.equal(serviceEvent(null, 'Mongo', 1)?.kind, 'machine.service-down');
  assert.deepEqual(serviceEvent('Mongo', null, 2), { source: 'Machine', kind: 'machine.service-up', summary: 'Mongo back up on the workspace', dedupKey: 'service-up:Mongo:2' });
  assert.equal(serviceEvent('Mongo and Redis', 'Redis', 3)?.summary, 'Redis down on the workspace');
  assert.equal(serviceEvent(null, null, 4), null);
});

test('G0-3: cancelling a finished QA job stops its session but not the ticket\'s current runner', async () => {
  const w = world();
  w.conductor.register('qa', async () => ({ ok: true, result: 'QA session started', sessionId: 's-qa' }));
  w.conductor.register('build', async () => ({ ok: true, result: 'started', sessionId: 's-b' }));
  await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1' });
  await w.conductor.enqueue({ kind: 'build', ticketKey: 'QRD-2' });
  const qa = w.jobs.find((job) => job.kind === 'qa')!;
  assert.strictEqual(await w.conductor.cancel(qa.id), true);
  assert.deepStrictEqual([w.state.stopped, w.state.killed], [['s-qa'], []], 'a finished job never stops the ticket\'s current runner');
  assert.strictEqual(await w.conductor.cancel(w.jobs.find((job) => job.kind === 'build')!.id), true);
  assert.deepStrictEqual(w.state.killed, []);
});

test('G0-3: a QA job that started a session stays running until its run finishes, can be cancelled meanwhile, and fails after 6 h', async () => {
  let finished: { runId: string; be: string | null; fe: string | null } | null = null;
  const w = world({ tested: () => finished, sessions: [session('s-qa', 'Chat')] });
  w.conductor.register('qa', async () => ({ ok: true, result: 'QA session started', sessionId: 's-qa', pending: true }));
  await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1' });
  assert.strictEqual(w.jobs[0].state, 'running');
  assert.strictEqual((await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1' })).state, 'dropped', 'a second run waits for the first');
  assert.strictEqual(await w.conductor.failInterrupted(0), 0, 'not cut off by the restart sweep');
  await w.conductor.sweep();
  assert.strictEqual(w.jobs[0].state, 'running');
  finished = { runId: '20261203T030000Z', be: 'aaa', fe: 'bbb' };
  await w.conductor.sweep();
  assert.deepStrictEqual([w.jobs[0].state, w.jobs[0].result], ['done', 'QA session started; run 20261203T030000Z finished; tested BE aaa FE bbb']);

  const stuck = world();
  stuck.conductor.register('qa', async () => ({ ok: true, result: 'QA session started', sessionId: 's-qa', pending: true }));
  await stuck.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-2' });
  stuck.state.now = new Date(NOW.getTime() + 7 * 3600_000);
  await stuck.conductor.sweep();
  assert.deepStrictEqual([stuck.jobs[0].state, stuck.jobs[0].result], ['failed', 'the QA run did not finish within 6 h']);

  const cancelled = world();
  cancelled.conductor.register('qa', async () => ({ ok: true, result: 'QA session started', sessionId: 's-qa', pending: true }));
  await cancelled.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-3' });
  assert.strictEqual(await cancelled.conductor.cancel(cancelled.jobs[0].id), true);
  assert.deepStrictEqual([cancelled.jobs[0].state, cancelled.state.killed], ['dropped', ['QRD-3']]);
  assert.deepStrictEqual(cancelled.state.killedSince, [cancelled.jobs[0].startedAt], 'the runner is stopped only when its run started after the job');
});

test('B3: a pending QA job fails when its session is gone with no runner and no run, and frees its dedup key', async () => {
  const gone = world();
  gone.conductor.register('qa', async () => ({ ok: true, result: 'QA session started', sessionId: 's-qa', pending: true }));
  await gone.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1', dedupKey: 'qa:QRD-1' });
  await gone.conductor.sweep();
  assert.deepStrictEqual([gone.jobs[0].state, gone.jobs[0].result, gone.jobs[0].dedupKey], ['failed', 'QA session ended without a run', null]);
  assert.strictEqual((await gone.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1', dedupKey: 'qa:QRD-1' })).state, 'running', 'a new QA can be queued');

  const runner = world({ runners: ['QRD-2'] });
  runner.conductor.register('qa', async () => ({ ok: true, result: 'QA session started', sessionId: 's-qa', pending: true }));
  await runner.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-2' });
  await runner.conductor.sweep();
  assert.strictEqual(runner.jobs[0].state, 'running', 'the runner lives on without its session');
});

test('B3: a QA job whose run was refused by the preflight fails with that error, not done', async () => {
  const refused = 'Preflight refused: worktree is dirty';
  const w = world({ tested: () => ({ runId: 'r1', be: null, fe: null, refused }), sessions: [session('s-qa', 'Chat')] });
  w.conductor.register('qa', async () => ({ ok: true, result: 'QA session started', sessionId: 's-qa', pending: true }));
  await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1', dedupKey: 'qa:QRD-1' });
  await w.conductor.sweep();
  assert.deepStrictEqual([w.jobs[0].state, w.jobs[0].result, w.jobs[0].dedupKey], ['failed', refused, null]);
});

test('B3: after a restart a running QA job settles from its run, keeps running with a live runner, and is requeued only otherwise', async () => {
  const startedAt = new Date(NOW.getTime() - 600_000);
  const make = (w: ReturnType<typeof world>, ticketKey: string) => w.store.createJob({ kind: 'qa', ticketKey, weight: 'qa', state: 'running', payload: '{}', dedupKey: null, planItemId: null, sessionId: 's-old' }).then((job) => { w.jobs.find((row) => row.id === job.id)!.startedAt = startedAt; return job.id; });
  const ran = world({ tested: () => ({ runId: 'r1', be: 'aaa', fe: 'bbb' }) });
  const ranId = await make(ran, 'QRD-1');
  await ran.conductor.requeueInterrupted();
  assert.deepStrictEqual([ran.jobs.find((job) => job.id === ranId)!.state, ran.jobs.find((job) => job.id === ranId)!.result], ['done', 'run r1 finished; tested BE aaa FE bbb']);

  const live = world({ runners: ['QRD-2'] });
  const liveId = await make(live, 'QRD-2');
  assert.strictEqual(await live.conductor.requeueInterrupted(), 0);
  assert.strictEqual(live.jobs.find((job) => job.id === liveId)!.state, 'running');
  assert.strictEqual(await live.conductor.failInterrupted(0), 0, 'it is pending again, so the restart sweep leaves it');
  live.state.sessions = [];
  live.conductor.register('qa', async () => ({ ok: true, result: 'x' }));
  await live.conductor.sweep();
  assert.strictEqual(live.jobs.find((job) => job.id === liveId)!.state, 'running', 'its runner still lives');

  const prepping = world({ sessions: [session('s-old', 'QA-QRD-4 (1)')] });
  const prepId = await make(prepping, 'QRD-4');
  assert.strictEqual(await prepping.conductor.requeueInterrupted(), 0);
  assert.strictEqual(prepping.jobs.find((job) => job.id === prepId)!.state, 'running', 'a live session without a runner yet keeps the job running');
  assert.strictEqual(await prepping.conductor.failInterrupted(0), 0, 'it is pending, so the restart sweep leaves it');

  const none = world();
  const noneId = await make(none, 'QRD-3');
  assert.strictEqual(await none.conductor.requeueInterrupted(), 1);
  assert.deepStrictEqual([none.jobs.find((job) => job.id === noneId)!.state, none.jobs.find((job) => job.id === noneId)!.holdReason], ['queued', INTERRUPTED]);
});

test('G0-3: qaFull counts a run whose runner is still alive after its session is gone, but not the ticket asking', async () => {
  const none = world({ limits: { qaSandboxes: 1 } });
  assert.strictEqual(await none.conductor.qaFull('QRD-2'), false);
  const orphan = world({ limits: { qaSandboxes: 1 }, runners: ['QRD-1'] });
  assert.strictEqual(await orphan.conductor.qaFull('QRD-2'), true, 'a second run cannot start while the orphan runs');
  assert.strictEqual(await orphan.conductor.qaFull('QRD-1'), false, 'the same ticket may continue');
  assert.strictEqual((await orphan.conductor.capacity()).qaFree, false);
  const withSession = world({ limits: { qaSandboxes: 2 }, sessions: [session('q', 'QA-QRD-1 (1)')], runners: ['QRD-1'] });
  assert.strictEqual(await withSession.conductor.qaFull('QRD-2'), false, 'the runner of a live session is counted once');
});

test('G2-1: a finished heavy or QA job reports the end and the free slot; a light job does not; only a QA or failed job wakes, once per 10 minutes', async () => {
  const w = world();
  w.conductor.register('build', async () => ({ ok: true, result: 'built' }));
  w.conductor.register('qa', async () => ({ ok: false, result: 'preflight refused' }));
  w.conductor.register('status', async () => ({ ok: true, result: 'moved' }));
  await w.conductor.enqueue({ kind: 'build', ticketKey: 'QRD-1001', payload: {} });
  await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1002', payload: {} });
  await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1004', payload: {} });
  await w.conductor.enqueue({ kind: 'status', ticketKey: 'QRD-1003', payload: { target: 'UAT CHECK' } });
  const events = w.state.events as Array<{ kind: string; summary: string; payload?: { quiet?: boolean } }>;
  assert.deepStrictEqual(events.map((event) => [event.kind, event.summary]), [
    ['conductor.job-finished', 'build QRD-1001 done'], ['conductor.slot-free', 'A heavy slot is free'],
    ['conductor.job-finished', 'qa QRD-1002 failed'], ['conductor.slot-free', 'The QA slot is free'],
    ['conductor.job-finished', 'qa QRD-1004 failed'], ['conductor.slot-free', 'The QA slot is free'],
  ]);
  assert.deepStrictEqual(events.map((event) => event.payload?.quiet === true), [true, true, false, true, true, true]);
});

test('a session stopped on the usage limit is continued after the reset in the message, no 30 min window, at most 3 times', async () => {
  const w = world();
  const sent: string[] = [];
  w.conductor.register('resume', async (job) => { sent.push(JSON.parse(job.payload).sessionId); return { ok: true, result: 'resumed' }; });
  const limit = (at: Date) => session('t1', 'Task-QRD-1', { status: 'error', statusDetail: "You've hit your weekly limit · resets Dec 3, 8am (UTC)", updatedAt: at });
  w.state.sessions = [limit(new Date(NOW.getTime() - 5 * 3600_000))];
  await w.conductor.sweep();
  assert.deepStrictEqual(sent, [], 'held until the reset');
  assert.strictEqual(w.jobs.length, 1);
  assert.strictEqual(w.jobs[0].state, 'held');
  assert.match(w.jobs[0].holdReason ?? '', /usage limit to reset at 2026-12-03T08:01:00\.000Z/);
  w.state.now = new Date('2026-12-03T08:02:00.000Z');
  await w.conductor.sweep();
  assert.deepStrictEqual(sent, ['t1']);
  for (let n = 2; n <= 5; n += 1) {
    w.state.now = new Date(`2026-12-0${n + 2}T09:00:00.000Z`);
    w.state.sessions = [limit(new Date(w.state.now.getTime() - 60_000))];
    await w.conductor.sweep();
    w.state.now = new Date(w.state.now.getTime() + 24 * 3600_000);
    await w.conductor.sweep();
  }
  assert.strictEqual(sent.filter((id) => id === 't1').length, 3, 'three attempts at most');
});

test('limitResume off leaves a usage-limit session alone', async () => {
  const w = world({ sessions: [session('t1', 'Task-QRD-1', { status: 'error', statusDetail: 'Claude usage limit reached', updatedAt: NOW })] });
  (w.conductor as unknown as { deps: { limitResume: () => Promise<boolean> } }).deps.limitResume = async () => false;
  w.conductor.register('resume', async () => ({ ok: true, result: 'resumed' }));
  await w.conductor.sweep();
  assert.strictEqual(w.jobs.length, 0);
});

test('a job marked first goes ahead of an older queued job', async () => {
  const w = world({ limits: { qaSandboxes: 1 } });
  const ran: string[] = [];
  w.conductor.register('qa', async (job) => { ran.push(job.ticketKey!); return { ok: true, result: 'ran' }; });
  w.state.sample = { ...w.state.sample, mongoUp: false };
  await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1' });
  await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-2', payload: { first: true } });
  await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-3' });
  assert.deepStrictEqual(ran, []);
  w.state.sample = { ...w.state.sample, mongoUp: true };
  await w.conductor.pump();
  assert.deepStrictEqual(ran, ['QRD-2'], 'one sandbox: the first-flagged job takes it');
  await w.conductor.pump();
  assert.deepStrictEqual(ran, ['QRD-2', 'QRD-1']);
});

test('a QA note goes to the newest QA session of the ticket, and waits while another ticket holds the QA slot', async () => {
  const idle = { status: 'idle' };
  const w = world({ sessions: [session('q1', 'QA-QRD-1', { ...idle, updatedAt: new Date('2026-12-14T09:00:00Z') }), session('q4', 'QA-QRD-1 (4)', { ...idle, updatedAt: new Date('2026-12-14T11:00:00Z') }), session('q2', 'QA-QRD-2', { status: 'running' })] });
  assert.deepStrictEqual(await w.conductor.qaNote('QRD-1', 'seed a sharer'), { ok: false, reason: 'the QA slot is in use by QRD-2' });
  w.state.sessions = w.state.sessions.filter((item) => item.id !== 'q2');
  assert.deepStrictEqual(await w.conductor.qaNote('qrd-1', 'seed a sharer'), { ok: true, reason: 'sent to QA-QRD-1 (4)' });
  assert.deepStrictEqual(w.state.sent, ['q4: seed a sharer']);
  assert.match((await w.conductor.qaNote('QRD-7', 'x')).reason, /QRD-7 has no QA session yet/);
});

test('stopWork stops only QA- or Task- sessions that carry the ticket key, plus its QA job and runner', async () => {
  const w = world({ sessions: [session('q1', 'QA-QRD-1'), session('t1', 'Task-QRD-1'), session('r1', 'Review-QRD-1'), session('q2', 'QA-QRD-2'), session('g1', 'Guild Master', { ticketKey: 'QRD-1' })] });
  const none = await w.conductor.stopWork('QRD-9', 'task');
  assert.strictEqual(none.ok, false);
  assert.match(none.reason, /nothing Task runs for QRD-9/);
  const task = await w.conductor.stopWork('qrd-1', 'task');
  assert.deepStrictEqual([task.ok, w.state.stopped], [true, ['t1']]);
  w.state.stopped.length = 0;
  w.conductor.register('qa', async () => ({ ok: true, result: 'started', pending: true }));
  w.state.sample = { ...w.state.sample, mongoUp: false };
  await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1' });
  const qa = await w.conductor.stopWork('QRD-1', 'qa');
  assert.strictEqual(qa.ok, true);
  assert.deepStrictEqual(w.state.stopped, ['q1'], 'the Review and Guild Master sessions are left');
  assert.deepStrictEqual(w.state.killed, ['QRD-1']);
  assert.ok(w.jobs.some((job) => job.kind === 'qa' && job.state === 'dropped'));
});

test('stopWork leaves a manual-origin session alone and cancels the open resume and task jobs of the ticket', async () => {
  const w = world({ sessions: [session('t1', 'Task-QRD-1', { status: 'error', statusDetail: 'Claude usage limit reached' }), session('m1', 'Task-QRD-1', { origin: 'manual' })] });
  w.conductor.register('resume', async () => ({ ok: true, result: 'resumed' }));
  w.conductor.register('task', async () => ({ ok: true, result: 'started', pending: true }));
  await w.conductor.sweep();
  assert.ok(w.jobs.some((job) => job.kind === 'resume' && job.state === 'held'));
  w.state.sample = { ...w.state.sample, mongoUp: false };
  await w.conductor.enqueue({ kind: 'task', ticketKey: 'QRD-1' });
  const stopped = await w.conductor.stopWork('QRD-1', 'task');
  assert.strictEqual(stopped.ok, true);
  assert.deepStrictEqual(w.state.stopped, [], 'the manual session is untouched');
  assert.ok(w.jobs.filter((job) => job.kind === 'resume' || job.kind === 'task').every((job) => job.state === 'dropped'));
  const manual = world({ sessions: [session('m1', 'Task-QRD-1', { origin: 'manual' })] });
  assert.strictEqual((await manual.conductor.stopWork('QRD-1', 'task')).ok, false);
  assert.deepStrictEqual(manual.state.stopped, []);
});

test('a limit-stopped session older than 8 days or of manual origin is not resumed; the reset counts from the session time', async () => {
  const detail = 'You hit your limit, resets in 2 hours';
  const old = world({ sessions: [session('t1', 'Task-QRD-1', { status: 'error', statusDetail: detail, updatedAt: new Date(NOW.getTime() - 9 * 24 * 3600_000) })] });
  await old.conductor.sweep();
  assert.strictEqual(old.jobs.length, 0);
  const manual = world({ sessions: [session('t1', 'Task-QRD-1', { status: 'error', statusDetail: detail, origin: 'manual' })] });
  await manual.conductor.sweep();
  assert.strictEqual(manual.jobs.length, 0);
  const fresh = world({ sessions: [session('t1', 'Task-QRD-1', { status: 'error', statusDetail: detail, updatedAt: new Date(NOW.getTime() - 24 * 3600_000) })] });
  await fresh.conductor.sweep();
  assert.strictEqual(JSON.parse(fresh.jobs[0].payload).notBefore, new Date(NOW.getTime() - 24 * 3600_000 + 2 * 3600_000 + 60_000).toISOString());
});

test('prioritizeQa marks the queued job first in place, even while a QA session is live', async () => {
  const w = world({ limits: { qaSandboxes: 1 }, sessions: [session('q9', 'QA-QRD-9')] });
  await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-1' });
  await w.conductor.enqueue({ kind: 'qa', ticketKey: 'QRD-2' });
  const before = w.jobs.map((job) => job.id);
  assert.strictEqual(await w.conductor.prioritizeQa('qrd-2'), true);
  assert.strictEqual(await w.conductor.prioritizeQa('QRD-2'), false);
  assert.strictEqual(await w.conductor.prioritizeQa('QRD-7'), false);
  assert.deepStrictEqual(w.jobs.map((job) => job.id), before, 'no cancel or new job');
  assert.strictEqual(JSON.parse(w.jobs.find((job) => job.ticketKey === 'QRD-2')!.payload).first, true);
  assert.ok(w.jobs.every((job) => job.state !== 'dropped'));
});

test('stopWork with anyOrigin (the owner clicking Stop) also stops a manual-origin QA session', async () => {
  const w = world({ sessions: [session('m1', 'QA-QRD-1', { origin: 'manual' })] });
  await w.conductor.stopWork('QRD-1', 'qa');
  assert.deepStrictEqual(w.state.stopped, []);
  const owner = await w.conductor.stopWork('QRD-1', 'qa', { anyOrigin: true });
  assert.deepStrictEqual([owner.ok, w.state.stopped], [true, ['m1']]);
});
