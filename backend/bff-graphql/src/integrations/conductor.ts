import { AsyncLocalStorage } from 'node:async_hooks';
import { DEFAULT_LIMITS, limitsText, validateLimits, type ConductorLimits } from './conductor-limits';
import type { ConductorGates } from './conductor-gates';
import { MAX_LIMIT_RESUMES, isUsageLimit, limitResetAt } from './duet-budget';

export type JobKind = 'task' | 'build' | 'qa' | 'resume' | 'merge' | 'status' | 'jira-comment' | 'discord-post' | 'guess' | 'notify' | 'docs-merge';
export type JobWeight = 'heavy' | 'qa' | 'light';
export type JobState = 'queued' | 'held' | 'running' | 'done' | 'failed' | 'dropped';

export interface JobInput { kind: JobKind; ticketKey?: string | null; payload?: Record<string, unknown>; planItemId?: string | null; dedupKey?: string | null; reason?: string }
export interface JobResult { state: JobState; jobId: string | null; reason: string | null }

export interface StoredJob {
  id: string;
  kind: string;
  ticketKey: string | null;
  weight: string;
  state: string;
  holdReason: string | null;
  slot: string | null;
  payload: string;
  dedupKey: string | null;
  planItemId: string | null;
  sessionId: string | null;
  attempts: number;
  result: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

export type JobPatch = Partial<Pick<StoredJob, 'state' | 'holdReason' | 'slot' | 'sessionId' | 'attempts' | 'result' | 'startedAt' | 'finishedAt' | 'dedupKey' | 'payload'>>;

export interface JobQuery { states?: string[]; weights?: string[]; kind?: string; ticketKey?: string; sessionId?: string; dedupKey?: string; since?: Date; limit?: number; newestFirst?: boolean }

export interface ConductorStore {
  createJob(data: { kind: string; ticketKey: string | null; weight: string; state: string; payload: string; dedupKey: string | null; planItemId: string | null; sessionId: string | null; holdReason?: string | null; result?: string | null }): Promise<StoredJob>;
  updateJob(id: string, data: JobPatch): Promise<StoredJob>;
  listJobs(query: JobQuery): Promise<StoredJob[]>;
  getJob(id: string): Promise<StoredJob | null>;
  openJobFor(kind: string, ticketKey: string): Promise<StoredJob | null>;
  countByState(): Promise<Record<string, number>>;
}

/** An executor's answer; `held` keeps the job held with that reason instead of failing it. */
export type JobExecutor = (job: StoredJob) => Promise<{ ok: boolean; result: string; sessionId?: string | null; held?: string | null; pending?: boolean }>;

/**
 * One machine reading. In a cgroup the CPU is `cpuBusy` cores in use (cpu.stat usage between samples) out of `cpuCores`
 * (cpu.max), and `load1` stays null, since /proc/loadavg there is the host's. `ramLimitGb` is memory.max.
 */
export interface MachineSample {
  load1: number | null;
  cpuBusy?: number | null;
  cpuCores?: number | null;
  freeRamGb: number | null;
  ramLimitGb?: number | null;
  mongoUp: boolean | null;
  redisUp: boolean | null;
  at: number;
}

export interface SessionLite {
  id: string;
  title: string;
  ticketKey: string | null;
  status: string;
  statusDetail?: string | null;
  mode: string;
  origin: string;
  claudeSessionId: string | null;
  updatedAt?: Date | null;
}

export interface ActionInput { source: string; saw: string; did: string; result: string; ticketKey?: string | null; jobId?: string | null }
export interface EventInput { source: 'Machine'; kind: string; summary: string; dedupKey: string; ticketKey?: string | null; payload?: unknown }

/** The Machine event for a change in the services that are down: down when one went down, up when every one is back. */
export function serviceEvent(before: string | null, now: string | null, at: number | string): EventInput | null {
  if (now) return { source: 'Machine', kind: 'machine.service-down', summary: `${now} down on the workspace`, dedupKey: `service-down:${now}:${at}` };
  if (before) return { source: 'Machine', kind: 'machine.service-up', summary: `${before} back up on the workspace`, dedupKey: `service-up:${before}:${at}` };
  return null;
}

export interface ConductorDeps {
  limits(): Promise<ConductorLimits>;
  saveLimits?(limits: ConductorLimits): Promise<unknown>;
  sample(): Promise<MachineSample>;
  sessions(): Promise<SessionLite[]>;
  /** True while a developer's Duet is set up and not paused; otherwise every gate answers as DOCK did before the Conductor. */
  active(): Promise<boolean>;
  /** True when the ticket is closed or done in Jira; its closed sessions are not resumed. */
  ticketClosed?(key: string): Promise<boolean>;
  /** The ticket's newest finished local QA run started at or after `since`, with the BE and FE commits it tested; null when there is none yet. */
  qaTested?(key: string, since: Date): { runId: string; be: string | null; fe: string | null; refused?: string | null } | null;
  /** Stops a session's turn the way the stop action does; cancel uses it for a job whose session already started. */
  stopSession?(sessionId: string): Promise<unknown>;
  sendToSession?(sessionId: string, text: string): Promise<unknown>;
  stopQaRunner?(key: string, since?: Date): Promise<boolean> | boolean;
  limitResume?(): Promise<boolean>;
  liveQaRunners?(): string[];
  store: ConductorStore;
  gates: ConductorGates | null;
  now(): Date;
}

export interface ConductorSlotView { name: string; holder: string | null; sessionId: string | null; ticketKey: string | null; state: string }
export interface ConductorView { holding: boolean; reason: string; slots: ConductorSlotView[]; queue: number; limits: string; gates: string | null }
export interface ConductorJobView { id: string; kind: string; ticketKey: string | null; state: string; slot: string | null; holdReason: string | null; sessionId: string | null; attempts: number; result: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null }
export interface ConductorCapacity { total: number; reviews: number; heavyRunning: number; free: number; qaFree: boolean }
export interface ConductorStatusView { conductor: ConductorView; limits: ConductorLimits; load1: number | null; freeRamGb: number | null; mongoUp: boolean | null; redisUp: boolean | null; jobs: ConductorJobView[] }

export const HEAVY_TITLE = /^(Task|Review|Scout)-/;
export const QA_TITLE = /^QA-/;
export const RESUME_TEXTS = new Set(['The turn ran too long', 'The bridge stopped answering', 'The machine stopped responding']);
export const MAX_RESUMES_PER_DAY = 2;
/** How long a sandbox stays reserved for a ticket whose QA session has not shown up yet. */
const QA_SLOT_RESERVE_MS = 10 * 60 * 1000;
export const GATES_TEXT = 'BE before FE · CI green · approved · impact check · QA LOLOS after the last merge';
const LIGHT_KINDS = new Set<JobKind>(['merge', 'status', 'jira-comment', 'discord-post', 'guess', 'notify', 'docs-merge']);
const LIVE = (status: string) => status === 'running' || status === 'queued';
const held = (session: SessionLite) => session.status === 'queued' && (session.statusDetail ?? '').startsWith('Held by Conductor');
/** A QA session that holds a sandbox: running, or queued and not itself held by the Conductor. */
const holdsSandbox = (session: SessionLite) => LIVE(session.status) && !held(session);
const RESUME_MAX_AGE_MS = 30 * 60 * 1000;
const LIMIT_RESUME_MAX_AGE_MS = 8 * 24 * 3600_000;
const relativeReset = (detail: string, from: Date): Date | null => {
  const match = /\bin (\d{1,3})\s*(hour|hr|h|minute|min|m)s?\b/i.exec(detail);
  if (!match) return null;
  const unit = /^h/i.test(match[2]) ? 3600_000 : 60_000;
  return new Date(from.getTime() + Number(match[1]) * unit + 60_000);
};
const payloadOf = (job: Pick<StoredJob, 'payload'>): Record<string, unknown> => {
  try {
    const value = JSON.parse(job.payload || '{}');
    return value && typeof value === 'object' ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
};
const jobPriority = (job: StoredJob) => (payloadOf(job).first === true ? 0 : 1);
const notBefore = (job: StoredJob): Date | null => {
  const at = typeof payloadOf(job).notBefore === 'string' ? Date.parse(payloadOf(job).notBefore as string) : Number.NaN;
  return Number.isNaN(at) ? null : new Date(at);
};
const WAKE_GAP_MS = 10 * 60 * 1000;
export const HELD_RETRY_BASE_MS = 60 * 1000;
const HELD_RETRY_MAX_MS = 30 * 60 * 1000;
export const HELD_MAX_ATTEMPTS = 8;
export const HELD_MAX_AGE_MS = 24 * 3600 * 1000;
export const RESTARTED = 'DOCK restarted';
export const INTERRUPTED = 'interrupted by workspace shutdown';
const inPass = new AsyncLocalStorage<boolean>();
const WIB_OFFSET_MS = 7 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;
const TESTED_MAX_AGE_MS = 24 * 3600 * 1000;
const PENDING_MAX_MS = 6 * 3600 * 1000;
/** How long before a shutdown a cut-off session may have last spoken and still be resumed at boot. */
const SHUTDOWN_WINDOW_MS = 3 * 3600 * 1000;
export const SHUTDOWN_DETAIL = 'the workspace shut down';

export type SessionClass = 'heavy' | 'qa' | 'exempt' | 'other';

/** Guild Master, Duet and Judge sessions are never held and never counted; Task, Review and Scout are heavy; QA- takes a QA sandbox. */
export function sessionClass(session: Pick<SessionLite, 'title' | 'mode'>): SessionClass {
  const title = session.title ?? '';
  if (session.mode === 'gm' || /^Duet-/.test(title) || /^Judge-/.test(title)) return 'exempt';
  if (HEAVY_TITLE.test(title)) return 'heavy';
  return QA_TITLE.test(title) ? 'qa' : 'other';
}

/** A Review session the developer opened by hand: it takes one of the total slots, not a heavy slot. */
export const manualReview = (session: Pick<SessionLite, 'title' | 'origin' | 'mode'>) => /^Review-/.test(session.title ?? '') && session.origin !== 'cron' && session.mode !== 'gm';

/** The most recent `workspaceOffHour` WIB at or before `now`. */
export function lastShutdown(limits: Pick<ConductorLimits, 'workspaceOffHour'>, now: Date): Date {
  const wibNow = now.getTime() + WIB_OFFSET_MS;
  let off = Math.floor(wibNow / DAY_MS) * DAY_MS + limits.workspaceOffHour * 3600 * 1000;
  if (off > wibNow) off -= DAY_MS;
  return new Date(off - WIB_OFFSET_MS);
}

/** A cron Task session whose first turn waits for its start, not held by the Conductor: it is about to take a heavy slot. */
const firstTurnWaiting = (session: SessionLite) => session.status === 'queued' && session.origin === 'cron' && /^Task-/.test(session.title ?? '')
  && !session.claudeSessionId && !(session.statusDetail ?? '').startsWith('Held by Conductor');

/** Why a QA run may not start now: it could not finish before the workspace shuts down at `workspaceOffHour` WIB; else null. */
export function qaNightHold(limits: Pick<ConductorLimits, 'workspaceOffHour' | 'qaMaxMinutes'>, now: Date): string | null {
  const wibNow = now.getTime() + WIB_OFFSET_MS;
  let off = Math.floor(wibNow / DAY_MS) * DAY_MS + limits.workspaceOffHour * 3600 * 1000;
  if (off <= wibNow) off += DAY_MS;
  if (wibNow + limits.qaMaxMinutes * 60 * 1000 <= off) return null;
  return `the workspace shuts down at ${String(limits.workspaceOffHour).padStart(2, '0')}:00 WIB and a QA run takes up to ${limits.qaMaxMinutes} min: it starts after the next boot`;
}

export function weightOf(kind: JobKind, payload: Record<string, unknown> = {}): JobWeight {
  if (kind === 'task' || kind === 'build') return 'heavy';
  if (kind === 'qa') return 'qa';
  if (kind === 'resume') return payload.weight === 'qa' ? 'qa' : 'heavy';
  return 'light';
}

export const resumePrompt = (detail: string) =>
  `DOCK closed your previous turn (${detail}). Continue from your last step. Work in short steps: one step per turn, write a checkpoint after each step, never keep a long run in the foreground of a turn.`;

export const wibDayStart = (now: Date) => {
  const day = new Date(now.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
  return new Date(Date.parse(`${day}T00:00:00.000Z`) - WIB_OFFSET_MS);
};

export const APPROVAL_TTL_MS = 2 * 3600 * 1000;

/** True when a merge the developer approved was held and comes back more than 2 h after the approval: it is asked again, not merged. */
export function staleApproval(job: Pick<StoredJob, 'attempts' | 'createdAt'>, payload: Record<string, unknown>, now: Date): boolean {
  if (payload.approvedBy !== 'developer' || (job.attempts <= 1 && payload.override !== 'approvals')) return false;
  const at = typeof payload.approvedAt === 'string' ? Date.parse(payload.approvedAt) : Number.NaN;
  return now.getTime() - (Number.isNaN(at) ? job.createdAt.getTime() : at) > APPROVAL_TTL_MS;
}

const load = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
const iso = (date: Date | null) => (date ? date.toISOString() : null);

export const jobView = (job: StoredJob): ConductorJobView => ({
  id: job.id, kind: job.kind, ticketKey: job.ticketKey, state: job.state, slot: job.slot, holdReason: job.holdReason, sessionId: job.sessionId,
  attempts: job.attempts, result: job.result, createdAt: job.createdAt.toISOString(), startedAt: iso(job.startedAt), finishedAt: iso(job.finishedAt),
});

/**
 * Starts heavy and QA work only while the machine has room: under the load and free RAM limits, Mongo and Redis up, and a
 * heavy slot or QA sandbox free. Jobs wait in the database; light jobs (merge, status, posts) skip the machine checks and
 * run through their gates only.
 */
export class Conductor {
  private readonly executors = new Map<string, JobExecutor>();
  private record: (action: ActionInput) => Promise<unknown> = async () => undefined;
  private emit: (event: EventInput) => Promise<unknown> = async () => undefined;
  private pumping: Promise<void> | null = null;
  private again = false;
  private lastWakeAt = 0;
  private readonly qaSlots = new Map<string, { slot: number; at: number }>();
  private readonly runningIds = new Set<string>();
  private readonly pendingIds = new Set<string>();

  constructor(private readonly deps: ConductorDeps) {}

  get gates(): ConductorGates | null { return this.deps.gates; }

  setTimeline(record: (action: ActionInput) => Promise<unknown>, emit: (event: EventInput) => Promise<unknown>): void {
    this.record = record;
    this.emit = emit;
  }

  emitEvent(event: EventInput): Promise<unknown> {
    return inPass.exit(() => this.emit(event)).catch(() => undefined);
  }

  register(kind: JobKind, run: JobExecutor): void {
    this.executors.set(kind, run);
  }

  limits(): Promise<ConductorLimits> {
    return this.deps.limits().catch(() => DEFAULT_LIMITS);
  }

  async setLimits(input: unknown): Promise<ConductorLimits> {
    const limits = validateLimits(input, await this.limits());
    await this.deps.saveLimits?.(limits);
    void this.pump();
    return limits;
  }

  private note(action: ActionInput) {
    return this.record(action).catch(() => undefined);
  }

  async enqueue(input: JobInput): Promise<JobResult> {
    const payload = input.payload ?? {};
    const ticketKey = input.ticketKey ?? null;
    const weight = LIGHT_KINDS.has(input.kind) ? 'light' : weightOf(input.kind, payload);
    const saw = input.reason ?? `${input.kind}${ticketKey ? ` ${ticketKey}` : ''}`;
    await this.settlePending().catch(() => undefined);
    const duplicate = await this.duplicateOf(input.kind, ticketKey, input.dedupKey ?? null);
    if (duplicate) {
      const job = await this.deps.store.createJob({ kind: input.kind, ticketKey, weight, state: 'dropped', payload: JSON.stringify(payload), dedupKey: null, planItemId: input.planItemId ?? null, sessionId: null, result: duplicate });
      await this.note({ source: 'Duet', saw, did: 'Dropped the duplicate', result: duplicate, ticketKey, jobId: job.id });
      return { state: 'dropped', jobId: job.id, reason: duplicate };
    }
    let job: StoredJob;
    try {
      job = await this.deps.store.createJob({
        kind: input.kind, ticketKey, weight, state: 'queued', payload: JSON.stringify(payload), dedupKey: input.dedupKey ?? null, planItemId: input.planItemId ?? null,
        sessionId: typeof payload.sessionId === 'string' ? payload.sessionId : null,
      });
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== 'P2002') throw error;
      const reason = `already queued as ${input.dedupKey}`;
      await this.note({ source: 'Duet', saw, did: 'Dropped the duplicate', result: reason, ticketKey });
      return { state: 'dropped', jobId: null, reason };
    }
    if (inPass.getStore() && this.pumping) {
      this.again = true;
      return { state: 'queued', jobId: job.id, reason: null };
    }
    await this.pump();
    const after = (await this.deps.store.getJob(job.id)) ?? job;
    return { state: after.state as JobState, jobId: after.id, reason: after.holdReason ?? (after.state === 'failed' ? after.result : null) };
  }

  /** Why a new job is a duplicate, or null: the same dedup key, an open task, build or QA job of the ticket, or a live QA session of it. */
  private async duplicateOf(kind: JobKind, ticketKey: string | null, dedupKey: string | null): Promise<string | null> {
    if (dedupKey && (await this.deps.store.listJobs({ dedupKey, limit: 1 })).length) return `already queued as ${dedupKey}`;
    if ((kind === 'task' || kind === 'build' || kind === 'qa') && ticketKey) {
      const open = await this.deps.store.openJobFor(kind, ticketKey);
      if (open) return `${kind} ${ticketKey} is already ${open.state}`;
      if (kind === 'qa' && (await this.deps.sessions()).some((session) => QA_TITLE.test(session.title) && session.ticketKey === ticketKey && LIVE(session.status))) {
        return `a QA session of ${ticketKey} is already running`;
      }
    }
    return null;
  }

  /** Runs what may start now, oldest first; calls while it runs are folded into one more pass. */
  pump(): Promise<void> {
    if (this.pumping) {
      this.again = true;
      return this.pumping;
    }
    this.pumping = (async () => {
      try {
        do {
          this.again = false;
          await this.pass();
        } while (this.again);
      } finally {
        this.pumping = null;
      }
    })();
    return this.pumping;
  }

  private async pass(): Promise<void> {
    const [queued, held] = await Promise.all([
      this.deps.store.listJobs({ states: ['queued'], limit: 200 }),
      this.deps.store.listJobs({ states: ['held'], weights: ['heavy', 'qa'], limit: 200 }),
    ]);
    const jobs = [...queued, ...held].sort((a, b) => jobPriority(a) - jobPriority(b) || a.createdAt.getTime() - b.createdAt.getTime());
    const started: Record<'heavy' | 'qa', number> = { heavy: 0, qa: 0 };
    const now = this.deps.now().getTime();
    for (const job of jobs) {
      if (job.state === 'held' && job.weight === 'light') continue;
      if (job.state === 'held' && job.startedAt && now - job.startedAt.getTime() < heldWait(job.attempts)) continue;
      const wait = notBefore(job);
      if (wait && wait.getTime() > now) {
        const waiting = `waiting for the Claude usage limit to reset at ${wait.toISOString()}`;
        if (job.state !== 'held' || job.holdReason !== waiting) await this.deps.store.updateJob(job.id, { state: 'held', holdReason: waiting });
        continue;
      }
      const run = this.executors.get(job.kind);
      if (!run) {
        const reason = `no ${job.kind} runner on this DOCK yet`;
        if (job.holdReason !== reason) await this.deps.store.updateJob(job.id, { holdReason: reason });
        continue;
      }
      const weight = job.weight === 'heavy' || job.weight === 'qa' ? job.weight : 'light';
      const reason = await this.holdFor(weight, null, started);
      if (reason) {
        if (job.state !== 'held' || job.holdReason !== reason) {
          await this.deps.store.updateJob(job.id, { state: 'held', holdReason: reason });
          await this.note({ source: 'Machine', saw: `${job.kind}${job.ticketKey ? ` ${job.ticketKey}` : ''}`, did: `Held ${job.kind}`, result: reason, ticketKey: job.ticketKey, jobId: job.id });
        }
        continue;
      }
      const busy = weight === 'light' ? 0 : await this.busy(weight, null) + started[weight];
      const slot = weight === 'heavy' ? `Heavy ${busy + 1}` : weight === 'qa' ? `QA sandbox ${busy + 1}` : null;
      const running = await this.deps.store.updateJob(job.id, { state: 'running', holdReason: null, slot, startedAt: this.deps.now(), attempts: job.attempts + 1 });
      if (weight !== 'light') started[weight] += 1;
      let out: Awaited<ReturnType<JobExecutor>>;
      this.runningIds.add(job.id);
      try {
        out = await inPass.run(true, () => run(running));
      } catch (error) {
        out = { ok: false, result: error instanceof Error ? error.message.slice(0, 300) : 'the job failed' };
      } finally {
        this.runningIds.delete(job.id);
      }
      const saw = `${job.kind}${job.ticketKey ? ` ${job.ticketKey}` : ''}`;
      if (out.held) {
        await this.deps.store.updateJob(job.id, { state: 'held', holdReason: out.held, slot: null, result: out.result || null });
        if (job.holdReason !== out.held) await this.note({ source: 'Duet', saw, did: `Held ${job.kind}`, result: out.held, ticketKey: job.ticketKey, jobId: job.id });
        continue;
      }
      if (out.ok && out.pending) {
        this.pendingIds.add(job.id);
        await this.deps.store.updateJob(job.id, { result: out.result, sessionId: out.sessionId ?? running.sessionId });
        await this.note({ source: 'Duet', saw, did: `Started ${job.kind}`, result: out.result, ticketKey: job.ticketKey, jobId: job.id });
        continue;
      }
      await this.deps.store.updateJob(job.id, { state: out.ok ? 'done' : 'failed', result: out.result, sessionId: out.sessionId ?? running.sessionId, finishedAt: this.deps.now(), ...(out.ok ? {} : { dedupKey: null }) });
      await this.note({ source: 'Duet', saw, did: out.ok ? `Ran ${job.kind}` : `${job.kind} failed`, result: out.result, ticketKey: job.ticketKey, jobId: job.id });
      await this.freed(job, out.ok ? 'done' : 'failed');
    }
  }

  private async freed(job: StoredJob, state: 'done' | 'failed'): Promise<void> {
    if (job.weight !== 'heavy' && job.weight !== 'qa') return;
    const saw = `${job.kind}${job.ticketKey ? ` ${job.ticketKey}` : ''}`;
    const at = this.deps.now().getTime();
    const wakes = (job.kind === 'qa' || state === 'failed') && at - this.lastWakeAt >= WAKE_GAP_MS;
    if (wakes) this.lastWakeAt = at;
    await this.emitEvent({ source: 'Machine', kind: 'conductor.job-finished', ticketKey: job.ticketKey, summary: `${saw} ${state}`, dedupKey: `job-finished:${job.id}`, payload: { jobId: job.id, state, ...(wakes ? {} : { quiet: true }) } });
    await this.emitEvent({ source: 'Machine', kind: 'conductor.slot-free', summary: `${job.weight === 'qa' ? 'The QA slot' : 'A heavy slot'} is free`, dedupKey: `slot-free:${job.id}`, payload: { jobId: job.id, weight: job.weight, quiet: true } });
  }

  /**
   * Heavy: running Task, Review and Scout sessions but the developer's manual reviews, plus cron Task sessions whose first
   * turn waits to start. QA: live QA sessions, a first turn still queued included.
   */
  private async busy(weight: 'heavy' | 'qa', exceptSessionId: string | null, sessions?: SessionLite[]): Promise<number> {
    return (sessions ?? await this.deps.sessions()).filter((session) => session.id !== exceptSessionId && sessionClass(session) === weight
      && (weight === 'qa' ? holdsSandbox(session) : (session.status === 'running' || firstTurnWaiting(session)) && !manualReview(session))).length;
  }

  private static reviews(sessions: SessionLite[], exceptSessionId: string | null): number {
    return sessions.filter((session) => session.id !== exceptSessionId && manualReview(session) && LIVE(session.status)).length;
  }

  /** Why the machine cannot take one more job of this weight now, or null. */
  holdReason(weight: JobWeight): Promise<string | null> {
    return this.holdFor(weight, null, { heavy: 0, qa: 0 });
  }

  private async holdFor(weight: JobWeight, exceptSessionId: string | null, extra: Record<'heavy' | 'qa', number>): Promise<string | null> {
    if (weight === 'light') return null;
    const [limits, sample] = await Promise.all([this.limits(), this.deps.sample()]);
    const machine = machineHold(limits, sample);
    if (machine) return machine;
    if (weight === 'qa') {
      const night = qaNightHold(limits, this.deps.now());
      if (night) return night;
    }
    const sessions = await this.deps.sessions();
    const busy = await this.busy(weight, exceptSessionId, sessions) + extra[weight];
    if (weight === 'qa') return busy >= limits.qaSandboxes ? `${busy} of ${limits.qaSandboxes} QA sandboxes in use` : null;
    if (busy >= limits.heavy) return `${busy} of ${limits.heavy} heavy in use`;
    const reviews = Conductor.reviews(sessions, exceptSessionId);
    if (busy + reviews >= limits.totalSlots) return `${busy + reviews} of ${limits.totalSlots} slots in use (${reviews} manual ${reviews === 1 ? 'review' : 'reviews'})`;
    return null;
  }

  /**
   * The slots Duet may still fill: total slots minus the developer's live manual Review sessions minus running heavy
   * sessions, never past the heavy limit; and whether the single QA slot is free.
   */
  async capacity(): Promise<ConductorCapacity> {
    const [limits, sessions] = await Promise.all([this.limits(), this.deps.sessions()]);
    const reviews = Conductor.reviews(sessions, null);
    const heavyRunning = await this.busy('heavy', null, sessions);
    const free = Math.max(0, Math.min(limits.totalSlots - reviews - heavyRunning, limits.heavy - heavyRunning));
    return { total: limits.totalSlots, reviews, heavyRunning, free, qaFree: !(await this.qaFull(null)) };
  }

  /**
   * For chat.takeNext: a detail when the first turn of a cron Task, Review, Scout or QA session must wait, else null.
   * Manual sessions, later turns, and Guild Master, Duet and Judge sessions always start. A failure here never blocks.
   */
  async startGate(session: SessionLite, _message: { id: number }): Promise<string | null> {
    try {
      if (session.origin !== 'cron' || session.claudeSessionId) return null;
      const kind = sessionClass(session);
      if (kind !== 'heavy' && kind !== 'qa') return null;
      if (!(await this.deps.active())) return null;
      const reason = await this.holdFor(kind, session.id, { heavy: 0, qa: 0 });
      return reason ? `Held by Conductor: ${reason}` : null;
    } catch {
      return null;
    }
  }

  private liveQa(sessions: SessionLite[], exceptKey: string | null) {
    return sessions.filter((session) => QA_TITLE.test(session.title) && holdsSandbox(session) && session.ticketKey !== exceptKey);
  }

  /** True while no QA sandbox is free for another ticket; with Duet off, any other live QA session fills the single slot. */
  async qaFull(exceptKey: string | null): Promise<boolean> {
    const live = this.liveQa(await this.deps.sessions(), exceptKey);
    const sessionKeys = new Set(live.map((session) => session.ticketKey));
    const orphans = (this.deps.liveQaRunners?.() ?? []).filter((key) => key !== exceptKey && !sessionKeys.has(key)).length;
    if (!(await this.deps.active().catch(() => false))) return live.length + orphans > 0;
    return live.length + orphans >= (await this.limits()).qaSandboxes;
  }

  /** The QA sandbox a ticket's QA run uses: the lowest one no other live QA session holds; null with Duet off. */
  async qaSlotFor(key: string): Promise<number | null> {
    if (!(await this.deps.active().catch(() => false))) return null;
    const { qaSandboxes } = await this.limits();
    const live = this.liveQa(await this.deps.sessions(), key);
    const liveKeys = new Set(live.map((session) => session.ticketKey).filter((ticket): ticket is string => Boolean(ticket)));
    const now = this.deps.now().getTime();
    for (const [ticket, held] of [...this.qaSlots]) if (!liveKeys.has(ticket) && ticket !== key && now - held.at > QA_SLOT_RESERVE_MS) this.qaSlots.delete(ticket);
    const used = new Set([...this.qaSlots].filter(([ticket]) => ticket !== key).map(([, held]) => held.slot));
    const lowest = () => {
      for (let slot = 1; slot <= Math.max(qaSandboxes, used.size + 1); slot += 1) if (!used.has(slot)) return slot;
      return 1;
    };
    for (const ticket of liveKeys) {
      if (this.qaSlots.has(ticket)) continue;
      const slot = lowest();
      this.qaSlots.set(ticket, { slot, at: now });
      used.add(slot);
    }
    const kept = this.qaSlots.get(key);
    if (kept && !used.has(kept.slot)) {
      this.qaSlots.set(key, { slot: kept.slot, at: now });
      return kept.slot;
    }
    const slot = lowest();
    this.qaSlots.set(key, { slot, at: now });
    return slot;
  }

  /** A turn ended: a Task or QA turn DOCK closed is resumed, then waiting jobs get their chance. */
  async onTurnEnded(turn: { sessionId: string; ticketKey: string | null; failed: boolean }): Promise<void> {
    if (!(await this.deps.active().catch(() => false))) return;
    if (turn.failed) {
      const session = (await this.deps.sessions()).find((item) => item.id === turn.sessionId);
      if (session) await this.resume(session);
    }
    await this.pump();
  }

  /** The closed turns of every session (DOCK gives up a turn without a turn end), resumed as onTurnEnded would; held light jobs retried. */
  async sweep(): Promise<void> {
    if (!(await this.deps.active().catch(() => false))) return;
    for (const session of await this.deps.sessions()) await this.resume(session);
    await this.retryHeld();
    await this.settlePending().catch(() => undefined);
    await this.recordTested().catch(() => undefined);
    await this.pump();
  }

  private async settlePending(): Promise<void> {
    for (const id of [...this.pendingIds]) {
      const job = await this.deps.store.getJob(id);
      if (!job || job.state !== 'running') {
        this.pendingIds.delete(id);
        continue;
      }
      const run = job.ticketKey && job.startedAt ? this.deps.qaTested?.(job.ticketKey, job.startedAt) ?? null : null;
      if (run) await this.finishQa(job, run);
      else if (this.deps.now().getTime() - (job.startedAt ?? job.createdAt).getTime() > PENDING_MAX_MS) {
        await this.deps.store.updateJob(job.id, { state: 'failed', slot: null, result: 'the QA run did not finish within 6 h', finishedAt: this.deps.now(), dedupKey: null });
        await this.freed(job, 'failed');
      } else if (await this.qaGone(job)) {
        await this.deps.store.updateJob(job.id, { state: 'failed', slot: null, result: 'QA session ended without a run', finishedAt: this.deps.now(), dedupKey: null });
        await this.freed(job, 'failed');
      } else continue;
      this.pendingIds.delete(id);
    }
  }

  private async qaGone(job: StoredJob): Promise<boolean> {
    if (!job.ticketKey || this.deps.liveQaRunners?.().includes(job.ticketKey)) return false;
    const sessions = await this.deps.sessions().catch(() => null);
    return sessions !== null && !sessions.some((session) => session.id === job.sessionId && LIVE(session.status));
  }

  private async finishQa(job: StoredJob, run: { runId: string; be: string | null; fe: string | null; refused?: string | null }): Promise<void> {
    if (run.refused) {
      await this.deps.store.updateJob(job.id, { state: 'failed', slot: null, result: run.refused, finishedAt: this.deps.now(), dedupKey: null });
      await this.freed(job, 'failed');
      return;
    }
    const line = `run ${run.runId} finished; tested BE ${run.be ?? 'unknown'} FE ${run.fe ?? 'unknown'}`;
    await this.deps.store.updateJob(job.id, { state: 'done', slot: null, result: job.result ? `${job.result}; ${line}` : line, finishedAt: this.deps.now() });
    await this.freed(job, 'done');
  }

  /** A finished QA job gets the run and the BE and FE commits it tested on its result, once the run is done. */
  private async recordTested(): Promise<void> {
    const tested = this.deps.qaTested;
    if (!tested) return;
    const since = new Date(this.deps.now().getTime() - TESTED_MAX_AGE_MS);
    for (const job of await this.deps.store.listJobs({ kind: 'qa', states: ['done'], since, limit: 50 })) {
      if (!job.ticketKey || !job.startedAt || /\btested BE\b/.test(job.result ?? '')) continue;
      const run = tested(job.ticketKey, job.startedAt);
      if (!run) continue;
      const line = `run ${run.runId} tested BE ${run.be ?? 'unknown'} FE ${run.fe ?? 'unknown'}`;
      await this.deps.store.updateJob(job.id, { result: job.result ? `${job.result}; ${line}` : line });
    }
  }

  /**
   * At boot: heavy and QA jobs left running by the process before go back to the queue in their old order, unless a live
   * session still does their work (then they are done). One quiet event reports the jobs requeued.
   */
  async requeueInterrupted(): Promise<number> {
    const running = (await this.deps.store.listJobs({ states: ['running'], weights: ['heavy', 'qa'], limit: 200 })).filter((job) => !this.runningIds.has(job.id));
    if (!running.length) return 0;
    const sessions = await this.deps.sessions().catch(() => [] as SessionLite[]);
    let requeued = 0;
    for (const job of running) {
      const saw = `${job.kind}${job.ticketKey ? ` ${job.ticketKey}` : ''}`;
      if (job.kind === 'qa' && job.ticketKey && job.startedAt) {
        const run = this.deps.qaTested?.(job.ticketKey, job.startedAt) ?? null;
        if (run) {
          await this.finishQa(job, run);
          await this.note({ source: 'Machine', saw, did: `Kept ${job.kind}`, result: run.refused ?? `run ${run.runId} finished across the restart`, ticketKey: job.ticketKey, jobId: job.id });
          continue;
        }
        if (this.deps.liveQaRunners?.().includes(job.ticketKey)) {
          this.pendingIds.add(job.id);
          await this.note({ source: 'Machine', saw, did: `Kept ${job.kind}`, result: 'its runner kept running across the restart', ticketKey: job.ticketKey, jobId: job.id });
          continue;
        }
      }
      const alive = sessions.find((session) => LIVE(session.status) && (job.sessionId ? session.id === job.sessionId : job.ticketKey !== null && session.ticketKey === job.ticketKey && sessionClass(session) === job.weight));
      if (alive && job.kind === 'qa') {
        this.pendingIds.add(job.id);
        await this.deps.store.updateJob(job.id, { sessionId: alive.id });
        await this.note({ source: 'Machine', saw, did: `Kept ${job.kind}`, result: `${alive.title} kept running across the restart`, ticketKey: job.ticketKey, jobId: job.id });
        continue;
      }
      if (alive) {
        const result = `${alive.title} kept running across the restart`;
        await this.deps.store.updateJob(job.id, { state: 'done', result, sessionId: alive.id, finishedAt: this.deps.now() });
        await this.note({ source: 'Machine', saw, did: `Kept ${job.kind}`, result, ticketKey: job.ticketKey, jobId: job.id });
        continue;
      }
      await this.deps.store.updateJob(job.id, { state: 'queued', holdReason: INTERRUPTED, slot: null, startedAt: null });
      await this.note({ source: 'Machine', saw, did: `Queued ${job.kind} again`, result: INTERRUPTED, ticketKey: job.ticketKey, jobId: job.id });
      requeued += 1;
    }
    if (requeued) {
      await this.emitEvent({ source: 'Machine', kind: 'conductor.interrupted', summary: `${requeued} ${requeued === 1 ? 'job' : 'jobs'} ${INTERRUPTED} went back to the queue`, dedupKey: `interrupted:${this.deps.now().toISOString()}`, payload: { quiet: true } });
    }
    return requeued;
  }

  /**
   * Held light jobs go back to the queue with a growing wait (1 min doubling, at most 30 min); after HELD_MAX_ATTEMPTS runs
   * or a day held they fail and the developer is told why.
   */
  async retryHeld(): Promise<void> {
    const now = this.deps.now().getTime();
    for (const job of await this.deps.store.listJobs({ states: ['held'], weights: ['light'], limit: 200 })) {
      const reason = job.holdReason ?? 'held';
      if (job.attempts >= HELD_MAX_ATTEMPTS || now - job.createdAt.getTime() >= HELD_MAX_AGE_MS) {
        const result = `gave up after ${job.attempts} tries: ${reason}`;
        await this.deps.store.updateJob(job.id, { state: 'failed', result, finishedAt: this.deps.now(), dedupKey: null });
        const saw = `${job.kind}${job.ticketKey ? ` ${job.ticketKey}` : ''}`;
        await this.note({ source: 'Duet', saw, did: `${job.kind} failed`, result, ticketKey: job.ticketKey, jobId: job.id });
        await this.emitEvent({ source: 'Machine', kind: 'conductor.job-failed', ticketKey: job.ticketKey, summary: `${saw} gave up: ${reason}`, dedupKey: `job-failed:${job.id}`, payload: { level: 'need-you', jobId: job.id, reason } });
        continue;
      }
      const last = (job.startedAt ?? job.createdAt).getTime();
      if (now - last >= heldWait(job.attempts)) await this.deps.store.updateJob(job.id, { state: 'queued' });
    }
  }

  /** Running jobs this process did not start and that started over `olderThanMs` ago were cut off by a restart: they fail. */
  async failInterrupted(olderThanMs: number): Promise<number> {
    const before = this.deps.now().getTime() - olderThanMs;
    let failed = 0;
    for (const job of await this.deps.store.listJobs({ states: ['running'], limit: 200 })) {
      if (this.runningIds.has(job.id) || this.pendingIds.has(job.id) || (job.startedAt ?? job.createdAt).getTime() > before) continue;
      await this.deps.store.updateJob(job.id, { state: 'failed', result: RESTARTED, slot: null, finishedAt: this.deps.now(), dedupKey: null });
      await this.note({ source: 'Machine', saw: `${job.kind}${job.ticketKey ? ` ${job.ticketKey}` : ''}`, did: `${job.kind} failed`, result: RESTARTED, ticketKey: job.ticketKey, jobId: job.id });
      failed += 1;
    }
    return failed;
  }

  /**
   * At boot: a cron Task or QA session cut off by the last `workspaceOffHour` shutdown (an error the bridge gave) and last
   * updated in the 3 h before it gets one resume (Task) or a new QA job, once per session and shutdown, unless its ticket
   * already has an open job or is closed. The 30 min resume window does not apply. A session still live in the database is
   * left to the stale sweep and its resume, so it is not resumed twice.
   */
  async resumeAfterShutdown(): Promise<number> {
    if (!(await this.deps.active().catch(() => false))) return 0;
    const now = this.deps.now();
    const off = lastShutdown(await this.limits(), now);
    let queued = 0;
    for (const session of await this.deps.sessions()) {
      const isTask = session.origin === 'cron' && /^Task-/.test(session.title);
      const isQa = QA_TITLE.test(session.title);
      if ((!isTask && !isQa) || !session.ticketKey || !session.updatedAt) continue;
      const cut = session.status === 'error' && RESUME_TEXTS.has(session.statusDetail ?? '');
      const at = session.updatedAt.getTime();
      if (!cut || at > off.getTime() || at < off.getTime() - SHUTDOWN_WINDOW_MS) continue;
      const kinds = isQa ? ['qa'] : ['resume', 'task', 'build'];
      if ((await Promise.all(kinds.map((kind) => this.deps.store.openJobFor(kind, session.ticketKey!)))).some(Boolean)) continue;
      if (this.deps.ticketClosed && (await this.deps.ticketClosed(session.ticketKey).catch(() => false))) continue;
      const dedupKey = `boot:${session.id}:${off.toISOString()}`;
      const result = isQa
        ? await this.enqueue({ kind: 'qa', ticketKey: session.ticketKey, payload: { prs: [] }, dedupKey, reason: `${session.title}: ${SHUTDOWN_DETAIL}` })
        : await this.enqueue({ kind: 'resume', ticketKey: session.ticketKey, payload: { sessionId: session.id, title: session.title, detail: SHUTDOWN_DETAIL, weight: 'heavy' }, dedupKey, reason: `${session.title}: ${SHUTDOWN_DETAIL}` });
      if (result.state !== 'dropped') queued += 1;
    }
    return queued;
  }

  /**
   * Cancels a job: a queued or held one is dropped; a finished one that started a session stops that session's turn.
   * False when the job is unknown, still running its executor, or has nothing left to stop.
   */
  async cancel(jobId: string): Promise<boolean> {
    const job = await this.deps.store.getJob(jobId);
    if (!job) return false;
    const saw = `${job.kind}${job.ticketKey ? ` ${job.ticketKey}` : ''}`;
    if (job.state === 'queued' || job.state === 'held') {
      await this.deps.store.updateJob(job.id, { state: 'dropped', result: 'cancelled by the developer', slot: null, finishedAt: this.deps.now(), dedupKey: null });
      await this.note({ source: 'You', saw, did: `Cancelled ${job.kind}`, result: 'dropped from the queue', ticketKey: job.ticketKey, jobId: job.id });
      return true;
    }
    const stoppable = job.state === 'done' || this.pendingIds.has(job.id);
    const runner = this.pendingIds.has(job.id) && job.kind === 'qa' && !!job.ticketKey && !!this.deps.stopQaRunner;
    if (!stoppable || !((job.sessionId && this.deps.stopSession) || runner)) return false;
    if (job.sessionId && this.deps.stopSession) await this.deps.stopSession(job.sessionId);
    if (runner) await this.deps.stopQaRunner!(job.ticketKey!, job.startedAt ?? undefined);
    this.pendingIds.delete(job.id);
    const result = `${job.result ? `${job.result}; ` : ''}cancelled by the developer: its session was stopped`;
    await this.deps.store.updateJob(job.id, { state: 'dropped', slot: null, result, dedupKey: null });
    await this.note({ source: 'You', saw, did: `Cancelled ${job.kind}`, result: 'stopped its session', ticketKey: job.ticketKey, jobId: job.id });
    return true;
  }

  /** Queues one resume for a Task or QA session whose turn DOCK closed in the last 30 min, at most twice per session per WIB day, unless its ticket is closed. */
  async resume(session: SessionLite): Promise<JobResult | null> {
    if (session.origin !== 'cron') return null;
    const detail = session.statusDetail ?? '';
    const limited = session.status === 'error' && isUsageLimit(detail) && (!this.deps.limitResume || await this.deps.limitResume().catch(() => true));
    if (session.status !== 'error' || (!limited && !RESUME_TEXTS.has(detail))) return null;
    const isTask = /^Task-/.test(session.title);
    if (!isTask && !QA_TITLE.test(session.title)) return null;
    if (isTask && !session.ticketKey) return null;
    if (limited) return this.resumeAfterLimit(session, detail, isTask);
    if (!session.updatedAt || this.deps.now().getTime() - session.updatedAt.getTime() > RESUME_MAX_AGE_MS) return null;
    const today = await this.deps.store.listJobs({ kind: 'resume', sessionId: session.id, since: wibDayStart(this.deps.now()), limit: 10 });
    const closedAt = session.updatedAt ? session.updatedAt.getTime() : 0;
    if (today.some((job) => job.createdAt.getTime() >= closedAt)) return null;
    if (today.length >= MAX_RESUMES_PER_DAY) return null;
    if (session.ticketKey && this.deps.ticketClosed && (await this.deps.ticketClosed(session.ticketKey).catch(() => false))) return null;
    const day = new Date(this.deps.now().getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
    return this.enqueue({
      kind: 'resume',
      ticketKey: session.ticketKey,
      payload: { sessionId: session.id, title: session.title, detail, weight: isTask ? 'heavy' : 'qa' },
      dedupKey: `resume:${session.id}:${day}:${today.length + 1}`,
      reason: `${session.title}: ${detail}`,
    });
  }

  private async resumeAfterLimit(session: SessionLite, detail: string, isTask: boolean): Promise<JobResult | null> {
    const earlier = (await this.deps.store.listJobs({ kind: 'resume', sessionId: session.id, limit: 50 })).filter((job) => payloadOf(job).limit === true);
    const closedAt = session.updatedAt ? session.updatedAt.getTime() : 0;
    if (earlier.length >= MAX_LIMIT_RESUMES || earlier.some((job) => job.createdAt.getTime() >= closedAt)) return null;
    if (session.ticketKey && this.deps.ticketClosed && (await this.deps.ticketClosed(session.ticketKey).catch(() => false))) return null;
    if (!session.updatedAt || this.deps.now().getTime() - session.updatedAt.getTime() > LIMIT_RESUME_MAX_AGE_MS) return null;
    const resetAt = relativeReset(detail, session.updatedAt) ?? limitResetAt(detail, session.updatedAt);
    return this.enqueue({
      kind: 'resume',
      ticketKey: session.ticketKey,
      payload: { sessionId: session.id, title: session.title, detail: 'the Claude usage limit stopped it and has reset', weight: isTask ? 'heavy' : 'qa', limit: true, notBefore: resetAt.toISOString() },
      dedupKey: `resume:${session.id}:limit:${earlier.length + 1}`,
      reason: `${session.title}: usage limit, resumes at ${resetAt.toISOString()}`,
    });
  }

  async qaNote(key: string, text: string): Promise<{ ok: boolean; reason: string }> {
    const upper = key.toUpperCase();
    if (!this.deps.sendToSession) return { ok: false, reason: 'this DOCK cannot message QA sessions' };
    const sessions = await this.deps.sessions();
    const qa = sessions.filter((session) => QA_TITLE.test(session.title));
    const other = qa.find((session) => session.ticketKey?.toUpperCase() !== upper && LIVE(session.status))?.ticketKey
      ?? (this.deps.liveQaRunners?.() ?? []).find((runner) => runner.toUpperCase() !== upper);
    if (other) return { ok: false, reason: `the QA slot is in use by ${other}` };
    const own = qa.filter((session) => session.ticketKey?.toUpperCase() === upper)
      .sort((a, b) => (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0))[0];
    if (!own) return { ok: false, reason: `${upper} has no QA session yet; queue qa first` };
    await this.deps.sendToSession(own.id, text);
    return { ok: true, reason: `sent to ${own.title}` };
  }

  async stopWork(key: string, what: 'qa' | 'task', options: { anyOrigin?: boolean } = {}): Promise<{ ok: boolean; reason: string }> {
    const upper = key.toUpperCase();
    const stopped: string[] = [];
    const prefix = what === 'qa' ? QA_TITLE : /^Task-/;
    const own = (await this.deps.sessions()).filter((session) => (options.anyOrigin === true || session.origin === 'cron') && session.ticketKey?.toUpperCase() === upper && prefix.test(session.title));
    for (const session of own) {
      if (!LIVE(session.status) || !this.deps.stopSession) continue;
      await this.deps.stopSession(session.id);
      stopped.push(session.title);
    }
    const ids = new Set(own.map((session) => session.id));
    for (const job of await this.deps.store.listJobs({ kind: 'resume', ticketKey: upper, states: ['queued', 'held'], limit: 50 })) {
      if (ids.has(String(payloadOf(job).sessionId)) && await this.cancel(job.id)) stopped.push(`resume job ${job.id}`);
    }
    if (what === 'task') {
      for (const job of await this.deps.store.listJobs({ kind: 'task', ticketKey: upper, states: ['queued', 'held', 'running'], limit: 20 })) {
        if (await this.cancel(job.id)) stopped.push(`Task job ${job.id}`);
      }
    }
    if (what === 'qa') {
      for (const job of await this.deps.store.listJobs({ kind: 'qa', ticketKey: upper, states: ['queued', 'held', 'running'], limit: 20 })) {
        if (await this.cancel(job.id)) stopped.push(`QA job ${job.id}`);
      }
      if (this.deps.stopQaRunner && (await this.deps.stopQaRunner(upper))) stopped.push('QA runner');
    }
    if (!stopped.length) return { ok: false, reason: `nothing ${what === 'qa' ? 'QA' : 'Task'} runs for ${upper}` };
    await this.note({ source: 'Duet', saw: `stop ${what} ${upper}`, did: `Stopped ${what} ${upper}`, result: stopped.join(', '), ticketKey: upper });
    return { ok: true, reason: stopped.join(', ') };
  }

  async prioritizeQa(key: string): Promise<boolean> {
    const [job] = await this.deps.store.listJobs({ kind: 'qa', ticketKey: key.toUpperCase(), states: ['queued', 'held'], limit: 1 });
    if (!job || payloadOf(job).first === true) return false;
    await this.deps.store.updateJob(job.id, { payload: JSON.stringify({ ...payloadOf(job), first: true }) });
    await this.pump();
    return true;
  }

  private async buildView(active: boolean): Promise<ConductorView> {
    const [limits, sample, sessions, open] = await Promise.all([this.limits(), this.deps.sample(), this.deps.sessions(), this.deps.store.listJobs({ states: ['queued', 'held'], limit: 200 })]);
    const heavy = sessions.filter((session) => session.status === 'running' && sessionClass(session) === 'heavy');
    const qa = sessions.filter((session) => QA_TITLE.test(session.title) && LIVE(session.status));
    const slots: ConductorSlotView[] = [];
    for (let n = 1; n <= limits.heavy; n += 1) {
      const holder = heavy[n - 1];
      slots.push({ name: `Heavy ${n}`, holder: holder?.title ?? null, sessionId: holder?.id ?? null, ticketKey: holder?.ticketKey ?? null, state: holder ? 'running' : 'free' });
    }
    const bySlot = new Map<number, SessionLite>();
    const rest: SessionLite[] = [];
    for (const session of qa) {
      const slot = session.ticketKey ? this.qaSlots.get(session.ticketKey)?.slot : undefined;
      if (slot !== undefined && !bySlot.has(slot)) bySlot.set(slot, session);
      else rest.push(session);
    }
    for (let n = 1; n <= limits.qaSandboxes; n += 1) {
      const holder = bySlot.get(n) ?? rest.shift();
      slots.push({ name: `QA sandbox ${n}`, holder: holder?.title ?? null, sessionId: holder?.id ?? null, ticketKey: holder?.ticketKey ?? null, state: holder ? (holder.status === 'running' ? 'running' : 'starting') : 'free' });
    }
    const machine = machineHold(limits, sample);
    const held = open.find((job) => job.state === 'held' && job.weight !== 'light' && job.holdReason)?.holdReason ?? null;
    const reason = machine ?? held ?? '';
    return { holding: active && reason !== '', reason, slots, queue: open.length, limits: limitsText(limits), gates: GATES_TEXT };
  }

  /** The Conductor section of Workspace resources; null while Duet is off, since nothing is conducted then. */
  async view(): Promise<ConductorView | null> {
    if (!(await this.deps.active().catch(() => false))) return null;
    return this.buildView(true);
  }

  async status(): Promise<ConductorStatusView> {
    const active = await this.deps.active().catch(() => false);
    const [conductor, limits, sample, jobs] = await Promise.all([this.buildView(active), this.limits(), this.deps.sample(), this.deps.store.listJobs({ limit: 50, newestFirst: true })]);
    return { conductor, limits, load1: sample.load1, freeRamGb: sample.freeRamGb, mongoUp: sample.mongoUp, redisUp: sample.redisUp, jobs: jobs.map(jobView) };
  }

}

/** The wait before a held job runs again: 1 min doubling with each try, at most 30 min. */
const heldWait = (attempts: number) => Math.min(HELD_RETRY_MAX_MS, HELD_RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1));

const GB = 1024 ** 3;

/**
 * A machine reading from Workspace resources, the same numbers Home shows. `cgroup` says the cgroup cpu.stat is there:
 * then CPU is cores busy (null on the first sample) and /proc/loadavg is ignored. Free RAM is memory.max minus the
 * working set (memory.current without the inactive page cache the kernel reclaims) under a limit, else MemAvailable.
 */
export function machineSample(
  view: { cpu: { percent: number | null; limit: number | null; load1: number | null }; memory: { current: number; max: number | null; inactiveFile?: number | null } } | null,
  extra: { cgroup: boolean; memAvailable: number | null; mongoUp: boolean | null; redisUp: boolean | null; at: number },
): MachineSample {
  const cpu = view?.cpu ?? null;
  const max = view?.memory.max ?? null;
  const workingSet = view ? Math.max(0, view.memory.current - (view.memory.inactiveFile ?? 0)) : 0;
  const free = view && max !== null ? Math.max(0, max - workingSet) : extra.memAvailable;
  return {
    load1: extra.cgroup ? null : cpu?.load1 ?? null,
    cpuBusy: extra.cgroup && cpu?.percent != null ? Math.round((cpu.percent / 100) * (cpu.limit ?? 1) * 10) / 10 : null,
    cpuCores: extra.cgroup ? cpu?.limit ?? null : null,
    freeRamGb: free !== null ? free / GB : null,
    ramLimitGb: max !== null ? max / GB : null,
    mongoUp: extra.mongoUp,
    redisUp: extra.redisUp,
    at: extra.at,
  };
}

/** Share of the cgroup CPU quota that counts as full. */
export const CPU_BUSY_SHARE = 0.9;
/** Share of the cgroup memory limit the free-RAM gate may ask for at most. */
export const RAM_FREE_SHARE = 0.25;

/**
 * The CPU figure the gate compares and its ceiling: in a cgroup, cores busy against maxLoad capped at 90% of the
 * quota; without one, the 1-minute load against maxLoad. Null when there is no reading yet.
 */
export function cpuGate(limits: ConductorLimits, sample: MachineSample): { value: number; ceiling: number; cgroup: boolean } | null {
  if (sample.cpuBusy != null) {
    const ceiling = sample.cpuCores ? Math.min(limits.maxLoad, Math.round(sample.cpuCores * CPU_BUSY_SHARE * 10) / 10) : limits.maxLoad;
    return { value: sample.cpuBusy, ceiling, cgroup: true };
  }
  return sample.load1 !== null ? { value: sample.load1, ceiling: limits.maxLoad, cgroup: false } : null;
}

/** The free RAM the gate asks for: minFreeRamGb, never more than 25% of the cgroup memory limit. */
export const ramFloorGb = (limits: ConductorLimits, sample: MachineSample) =>
  (sample.ramLimitGb ? Math.min(limits.minFreeRamGb, Math.round(sample.ramLimitGb * RAM_FREE_SHARE * 10) / 10) : limits.minFreeRamGb);

/** The machine reason to hold heavy or QA work, or null: CPU, free RAM, then Mongo and Redis. */
export function machineHold(limits: ConductorLimits, sample: MachineSample): string | null {
  const cpu = cpuGate(limits, sample);
  if (cpu && cpu.value >= cpu.ceiling) {
    if (!cpu.cgroup) return `load ${load(cpu.value)} ≥ ${cpu.ceiling}`;
    return sample.cpuCores ? `CPU ${load(cpu.value)}/${load(sample.cpuCores)} cores ≥ ${cpu.ceiling}` : `CPU ${load(cpu.value)} cores ≥ ${cpu.ceiling}`;
  }
  const floor = ramFloorGb(limits, sample);
  if (sample.freeRamGb !== null && sample.freeRamGb < floor) return `free RAM ${sample.freeRamGb.toFixed(1)} GB < ${floor}`;
  if (sample.mongoUp === false) return 'Mongo down';
  if (sample.redisUp === false) return 'Redis down';
  return null;
}
