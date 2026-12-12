import type { BoardTicket, PlanRow } from './duet-plan';
import { wibDay, WIB_OFFSET_MS } from './duet-plan';
import { stateOf } from './duet-fsm';
import type { DuetSettings } from './duet-settings';
import type { RunnerBoard, RunnerCapacity, RunnerJob } from './duet-runner';

export const RECONCILE_MS = 5 * 60_000;
const OPEN_FROM = 8 * 60;
const OPEN_TO = 22 * 60 + 45;
const MAX_CANDIDATES = 3;
const OPEN_JOB_STATES = new Set(['queued', 'held', 'running']);

export interface OpenJob { kind: string; ticketKey: string | null; state: string }

export interface ReconcileDeps {
  now(): Date;
  settings(): Promise<DuetSettings>;
  session(): Promise<{ paused: boolean; chatSessionId: string | null } | null>;
  board(): Promise<RunnerBoard | null>;
  flow(board: RunnerBoard): Promise<void>;
  planItems(day: string): Promise<PlanRow[]>;
  openJobs(): Promise<OpenJob[]>;
  capacity(): Promise<RunnerCapacity | null>;
  qaKeys(): Promise<string[]>;
  qaJobKeysSince(since: Date): Promise<string[]>;
  lastRunAt(key: string): Date | null;
  braked(key: string): boolean;
  enqueue(job: RunnerJob): Promise<{ state: string; jobId: string | null; reason: string | null }>;
  nudge(): Promise<unknown>;
  record(did: string, result: string, ticketKey: string, jobId: string | null): Promise<unknown>;
  note(signal: string, summary: string, ticketKey: string | null): Promise<unknown>;
}

export interface ReconcileResult { ran: boolean; skipped: 'off' | 'hours' | 'busy' | 'no-session' | 'no-board' | null; queued: string | null; nudged: boolean; diffs: string[] }

export function inWorkHours(now: Date): boolean {
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  const minutes = wib.getUTCHours() * 60 + wib.getUTCMinutes();
  return minutes >= OPEN_FROM && minutes <= OPEN_TO;
}

const merged = (ticket: BoardTicket) => stateOf({ status: ticket.status, labels: ticket.labels, waitsOn: ticket.waitsOn, inReview: false, mergeReady: false, handsOff: false, qaActive: false }) === 'uat-merged';

export const isWorkDay = (now: Date) => {
  const weekday = new Date(now.getTime() + WIB_OFFSET_MS).getUTCDay();
  return weekday >= 1 && weekday <= 5;
};

export function nextQa(input: { tickets: BoardTicket[]; order: string[]; ready: (key: string) => boolean }): string | null {
  const waiting = input.tickets.filter((ticket) => merged(ticket) && input.ready(ticket.key)).map((ticket) => ticket.key);
  const rank = (key: string) => {
    const at = input.order.indexOf(key);
    return at < 0 ? Number.MAX_SAFE_INTEGER : at;
  };
  return [...waiting].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0] ?? null;
}

export function planDiffs(items: PlanRow[], jobs: OpenJob[]): Array<{ key: string; text: string }> {
  const open = jobs.filter((job) => OPEN_JOB_STATES.has(job.state) && job.ticketKey);
  const has = (key: string, kind: string) => open.some((job) => job.ticketKey === key && job.kind === kind);
  const out: Array<{ key: string; text: string }> = [];
  for (const item of items) {
    if (!item.ticketKey || item.removed) continue;
    const kind = item.kind === 'Build' ? 'build' : item.kind === 'QA' ? 'qa' : null;
    if (kind && item.state === 'running' && !has(item.ticketKey, kind)) out.push({ key: item.ticketKey, text: `${item.ticketKey}: plan says ${item.kind} is running but the Conductor has no ${kind} job` });
  }
  for (const job of open) {
    if (!['build', 'qa'].includes(job.kind)) continue;
    const row = items.find((item) => item.ticketKey === job.ticketKey);
    if (row?.removed) out.push({ key: job.ticketKey!, text: `${job.ticketKey}: the Conductor has an open ${job.kind} job but the plan dropped the ticket` });
  }
  return out;
}

export class Reconciler {
  private running = false;

  constructor(private readonly deps: ReconcileDeps) {}

  async tick(): Promise<ReconcileResult> {
    const result: ReconcileResult = { ran: false, skipped: null, queued: null, nudged: false, diffs: [] };
    const settings = await this.deps.settings();
    if (settings.reconcile === false) return { ...result, skipped: 'off' };
    const now = this.deps.now();
    if (!inWorkHours(now) || (!settings.reconcileWeekends && !isWorkDay(now))) return { ...result, skipped: 'hours' };
    if (this.running) return { ...result, skipped: 'busy' };
    this.running = true;
    try {
      const session = await this.deps.session();
      if (!session || session.paused || !session.chatSessionId) return { ...result, skipped: 'no-session' };
      const board = await this.deps.board();
      if (!board) return { ...result, skipped: 'no-board' };
      await this.deps.flow(board);
      result.ran = true;
      const day = wibDay(now);
      const jobs = await this.deps.openJobs();
      const items = await this.deps.planItems(day);
      for (const diff of planDiffs(items, jobs)) {
        result.diffs.push(diff.text);
        await this.deps.note(`reconcile-diff:${diff.key}:${day}:${sha(diff.text)}`, diff.text, diff.key);
      }
      await this.fillQa(board, jobs, items, day, result, settings);
      return result;
    } finally {
      this.running = false;
    }
  }

  private async fillQa(board: RunnerBoard, jobs: OpenJob[], items: PlanRow[], day: string, result: ReconcileResult, settings: DuetSettings): Promise<void> {
    const capacity = await this.deps.capacity();
    if (!capacity?.qaFree) return;
    const openQa = jobs.filter((job) => job.kind === 'qa' && OPEN_JOB_STATES.has(job.state));
    if (openQa.some((job) => job.state === 'running')) return;
    if (openQa.length) {
      await this.deps.nudge();
      result.nudged = true;
      return;
    }
    const handsOff = new Set(settings.handsOff ?? []);
    const ranToday = (key: string) => {
      const at = this.deps.lastRunAt(key);
      return !!at && wibDay(at) === day;
    };
    const waiting = board.tickets.filter(merged);
    if (!waiting.length) return;
    const enabled = new Set((await this.deps.qaKeys().catch(() => [])).map((key) => key.toUpperCase()));
    const midnight = new Date(Date.parse(`${day}T00:00:00Z`) - WIB_OFFSET_MS);
    const tried = new Set((await this.deps.qaJobKeysSince(midnight).catch(() => [])).map((key) => key.toUpperCase()));
    const order = [...items].filter((item) => !item.removed && item.ticketKey).sort((a, b) => a.position - b.position).map((item) => item.ticketKey!);
    const ready = (key: string) => enabled.has(key.toUpperCase()) && !tried.has(key.toUpperCase()) && !handsOff.has(key.toUpperCase()) && !ranToday(key) && !(settings.retryBrake !== false && this.deps.braked(key));
    for (let attempt = 0; attempt < MAX_CANDIDATES; attempt += 1) {
      const key = nextQa({ tickets: waiting, order, ready });
      if (!key) return;
      tried.add(key.toUpperCase());
      const out = settings.dryRun === true
        ? { state: 'dry-run', jobId: null, reason: `dry run: qa ${key} not queued` }
        : await this.deps.enqueue({ kind: 'qa', ticketKey: key, payload: { prs: [] }, dedupKey: `reconcile:qa:${key}:${day}`, planItemId: null, reason: 'Duet reconcile: QA slot free, ticket waits at UAT MERGED' });
      await this.deps.record(`Queued qa ${key}`, out.reason ? `${out.state}: ${out.reason}` : out.state, key, out.jobId);
      if (out.state === 'dropped') continue;
      if (['queued', 'running', 'done', 'held'].includes(out.state)) result.queued = key;
      return;
    }
  }
}

const sha = (text: string) => {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return (hash >>> 0).toString(36);
};
