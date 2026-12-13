import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardTicket, PlanRow } from '../integrations/duet-plan';
import { inWorkHours, planDiffs, Reconciler, type OpenJob, type ReconcileDeps } from '../integrations/duet-reconcile';
import type { RunnerBoard, RunnerCapacity, RunnerJob } from '../integrations/duet-runner';
import { DEFAULT_DUET_SETTINGS, type DuetSettings } from '../integrations/duet-settings';

const ticket = (key: string, status: string, over: Partial<BoardTicket> = {}): BoardTicket => ({ key, title: key, status, labels: [], waitsOn: [], waitKeys: [], teammate: false, since: null, reviewWait: null, ...over });
const row = (over: Partial<PlanRow>): PlanRow => ({ id: 'p', position: 0, kind: 'QA', ticketKey: null, title: '', why: '', after: null, weight: 'heavy', state: 'queued', locked: false, gate: null, mergeOrder: null, mergeText: null, removed: false, updatedBy: 'duet', ...over });
const MORNING = new Date('2026-12-11T03:00:00Z');

function setup(options: { outcome?: (key: string) => { state: string; jobId: string | null; reason: string | null }; qaJobs?: string[]; now?: Date; tickets?: BoardTicket[]; settings?: Partial<DuetSettings>; jobs?: OpenJob[]; capacity?: RunnerCapacity | null; qaOn?: (key: string) => boolean; lastRun?: Record<string, Date>; braked?: string[]; plan?: PlanRow[]; session?: { paused: boolean; chatSessionId: string | null } | null; board?: RunnerBoard | null } = {}) {
  const queued: RunnerJob[] = [];
  const flows: number[] = [];
  const nudges: number[] = [];
  const notes: string[] = [];
  const deps: ReconcileDeps = {
    now: () => options.now ?? MORNING,
    settings: async () => ({ ...DEFAULT_DUET_SETTINGS, ...options.settings }),
    session: async () => (options.session === undefined ? { paused: false, chatSessionId: 'chat-1' } : options.session),
    board: async () => (options.board === undefined ? { tickets: options.tickets ?? [], sprint: null, deadline: null } : options.board),
    flow: async () => { flows.push(1); },
    planItems: async () => options.plan ?? [],
    openJobs: async () => options.jobs ?? [],
    capacity: async () => (options.capacity === undefined ? { total: 4, reviews: 0, heavyRunning: 0, free: 2, qaFree: true } : options.capacity),
    qaKeys: async () => (options.tickets ?? []).map((item) => item.key).filter((key) => options.qaOn?.(key) ?? true),
    qaJobKeysSince: async () => options.qaJobs ?? [],
    lastRunAt: (key) => options.lastRun?.[key] ?? null,
    braked: (key) => options.braked?.includes(key) ?? false,
    enqueue: async (job) => { queued.push(job); return options.outcome?.(job.ticketKey ?? '') ?? { state: 'queued', jobId: `j${queued.length}`, reason: null }; },
    nudge: async () => { nudges.push(1); },
    record: async () => undefined,
    note: async (_signal, summary) => { notes.push(summary); },
  };
  return { reconciler: new Reconciler(deps), queued, flows, nudges, notes };
}

describe('duet reconciler', () => {
  it('fills an empty QA slot with the queued UAT MERGED ticket within one tick', async () => {
    const env = setup({ tickets: [ticket('QRD-1001', 'UAT MERGED')] });
    const result = await env.reconciler.tick();
    assert.equal(result.queued, 'QRD-1001');
    assert.equal(env.queued.length, 1);
    assert.equal(env.queued[0].kind, 'qa');
    assert.equal(env.queued[0].ticketKey, 'QRD-1001');
    assert.match(env.queued[0].dedupKey ?? '', /^reconcile:qa:QRD-1001:2026-12-11$/);
    assert.equal(env.flows.length, 1);
  });

  it('does not enqueue under dry run', async () => {
    const env = setup({ tickets: [ticket('QRD-1001', 'UAT MERGED')], settings: { dryRun: true } });
    const result = await env.reconciler.tick();
    assert.equal(env.queued.length, 0);
    assert.equal(result.queued, null);
  });

  it('does nothing outside 08:00 to 22:45 WIB', async () => {
    for (const now of [new Date('2026-12-11T23:30:00Z'), new Date('2026-12-12T16:00:00Z')]) {
      const env = setup({ now, tickets: [ticket('QRD-1001', 'UAT MERGED')] });
      const result = await env.reconciler.tick();
      assert.equal(result.skipped, 'hours');
      assert.equal(env.queued.length, 0);
      assert.equal(env.flows.length, 0);
    }
    assert.equal(inWorkHours(new Date('2026-12-12T01:00:00Z')), true);
    assert.equal(inWorkHours(new Date('2026-12-12T15:45:00Z')), true);
    assert.equal(inWorkHours(new Date('2026-12-12T15:46:00Z')), false);
  });

  it('does nothing when the toggle is off', async () => {
    const env = setup({ settings: { reconcile: false }, tickets: [ticket('QRD-1001', 'UAT MERGED')] });
    const result = await env.reconciler.tick();
    assert.equal(result.skipped, 'off');
    assert.equal(env.queued.length, 0);
    assert.equal(env.flows.length, 0);
  });

  it('keeps the single QA slot: a running or full slot gets no second job', async () => {
    const running = setup({ tickets: [ticket('QRD-1001', 'UAT MERGED')], jobs: [{ kind: 'qa', ticketKey: 'QRD-1002', state: 'running' }] });
    await running.reconciler.tick();
    assert.equal(running.queued.length, 0);
    const full = setup({ tickets: [ticket('QRD-1001', 'UAT MERGED')], capacity: { total: 4, reviews: 0, heavyRunning: 0, free: 2, qaFree: false } });
    await full.reconciler.tick();
    assert.equal(full.queued.length, 0);
  });

  it('nudges the Conductor instead of queueing twice when a QA job already waits', async () => {
    const env = setup({ tickets: [ticket('QRD-1001', 'UAT MERGED')], jobs: [{ kind: 'qa', ticketKey: 'QRD-1001', state: 'held' }] });
    const result = await env.reconciler.tick();
    assert.equal(result.nudged, true);
    assert.equal(env.nudges.length, 1);
    assert.equal(env.queued.length, 0);
  });

  it('skips hands-off, braked, local-QA-off and already-run-today tickets and takes the next in plan order', async () => {
    const env = setup({
      tickets: [ticket('QRD-1001', 'UAT MERGED'), ticket('QRD-1002', 'UAT MERGED'), ticket('QRD-1003', 'UAT MERGED'), ticket('QRD-1004', 'UAT MERGED'), ticket('QRD-1005', 'UAT MERGED'), ticket('QRD-1006', 'UAT MERGED')],
      settings: { handsOff: ['QRD-1001'] },
      braked: ['QRD-1002'],
      qaOn: (key) => key !== 'QRD-1003',
      lastRun: { 'QRD-1004': new Date('2026-12-11T01:00:00Z') },
      plan: [row({ ticketKey: 'QRD-1006', position: 0 }), row({ id: 'q', ticketKey: 'QRD-1005', position: 1 })],
    });
    const result = await env.reconciler.tick();
    assert.equal(result.queued, 'QRD-1006');
  });

  it('ignores tickets that are not at UAT MERGED or that wait on another ticket', async () => {
    const env = setup({ tickets: [ticket('QRD-1001', 'In Progress'), ticket('QRD-1002', 'UAT CHECK'), ticket('QRD-1003', 'To Do', { waitsOn: ['QRD-1009'] })] });
    const result = await env.reconciler.tick();
    assert.equal(result.queued, null);
  });

  it('skips a ticket that had a QA job today even when it left no run', async () => {
    const env = setup({ tickets: [ticket('QRD-1001', 'UAT MERGED')], qaJobs: ['QRD-1001'] });
    const result = await env.reconciler.tick();
    assert.equal(result.queued, null);
    assert.equal(env.queued.length, 0);
  });

  it('moves on to the next candidate when the Conductor drops the job', async () => {
    const env = setup({
      tickets: [ticket('QRD-1001', 'UAT MERGED'), ticket('QRD-1002', 'UAT MERGED')],
      outcome: (key) => (key === 'QRD-1001' ? { state: 'dropped', jobId: null, reason: 'duplicate' } : { state: 'queued', jobId: 'j2', reason: null }),
    });
    const result = await env.reconciler.tick();
    assert.deepEqual(env.queued.map((job) => job.ticketKey), ['QRD-1001', 'QRD-1002']);
    assert.equal(result.queued, 'QRD-1002');
  });

  it('runs Monday to Friday only unless reconcileWeekends is on', async () => {
    const saturday = new Date('2026-12-12T03:00:00Z');
    const off = setup({ now: saturday, tickets: [ticket('QRD-1001', 'UAT MERGED')] });
    assert.equal((await off.reconciler.tick()).skipped, 'hours');
    assert.equal(off.flows.length, 0);
    const on = setup({ now: saturday, settings: { reconcileWeekends: true }, tickets: [ticket('QRD-1001', 'UAT MERGED')] });
    assert.equal((await on.reconciler.tick()).queued, 'QRD-1001');
    const monday = setup({ now: new Date('2026-12-14T03:00:00Z'), tickets: [ticket('QRD-1001', 'UAT MERGED')] });
    assert.equal((await monday.reconciler.tick()).queued, 'QRD-1001');
  });

  it('skips a paused or missing session', async () => {
    const paused = setup({ session: { paused: true, chatSessionId: 'chat-1' }, tickets: [ticket('QRD-1001', 'UAT MERGED')] });
    assert.equal((await paused.reconciler.tick()).skipped, 'no-session');
    const missing = setup({ session: null, tickets: [ticket('QRD-1001', 'UAT MERGED')] });
    assert.equal((await missing.reconciler.tick()).skipped, 'no-session');
    assert.equal(paused.queued.length + missing.queued.length, 0);
  });

  it('reports plan versus Conductor differences once as quiet notes', async () => {
    const env = setup({ plan: [row({ ticketKey: 'QRD-1001', kind: 'Build', state: 'running' })], tickets: [ticket('QRD-1001', 'In Progress')] });
    const result = await env.reconciler.tick();
    assert.equal(result.diffs.length, 1);
    assert.match(env.notes[0], /QRD-1001: plan says Build is running but the Conductor has no build job/);
  });

  it('finds an open job of a ticket the plan dropped', () => {
    const diffs = planDiffs([row({ ticketKey: 'QRD-1001', kind: 'Build', removed: true })], [{ kind: 'build', ticketKey: 'QRD-1001', state: 'queued' }]);
    assert.equal(diffs.length, 1);
    assert.match(diffs[0].text, /plan dropped the ticket/);
  });
});
