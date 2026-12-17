import { createHash } from 'node:crypto';
import { OrchestratorInputError } from './orchestrator';
import { parsePull, prSide } from './conductor-gates';
import { isQuiet, youMessageId, type DuetBus, type StoredEvent } from './duet-bus';
import { DUET_PERMISSION_MODE } from './duet-guard';
import {
  applyPlanOps, bucketOf, buildOrder, classifyRevision, daysSince, isClosed, isDoneStatus, isTodoStatus, isUatBug, isUatCheck, lateWaits, LATE_WAIT_MS, moveUp, progressOf, QA_ESCALATED,
  QA_WAIT_DEPENDENCY, uatPassed, wibDay, WIB_OFFSET_MS, type BoardTicket, type BugTicket, type PlanRow, type Progress, type RevisionEvidence, type Triage,
} from './duet-plan';
import { bootPrompt, failedTurnPrompt, retryPrompt, wakePrompt, type PromptFacts } from './duet-prompt';
import { OVERRIDE_FIELDS, parseDuetReply, type DuetOp, type DuetReply, type DuetSayAction, type DuetTable, type PlanUpsertOp } from './duet-protocol';
import type { Dossiers, StateKind, TicketStateStore } from './duet-dossier';
import type { DuetSettings } from './duet-settings';
import type { NotifyInput } from './duet-notify';
import type { DuetMessageRow, RunnerStore } from './duet-store';
import { retryBrakeReason, uatReadySignature, type FinishedRun, type UatReadyRow } from './duet-uat-ready';
import { FSM_KIND, readFsm, step, writeFsm, type FsmFacts, type FsmRecord } from './duet-fsm';
import { dailyDue, type Agenda, type DuetDaily } from './duet-agenda';
import type { StartDecision } from './duet-start';
import { quotaHold, type QuotaWindow } from './duet-budget';
import { maskSecrets } from './duet-senders';
import { escalate, levelOf, type Tier } from './duet-escalate';
import { readUndo, statusUndo, undoRefusal, type UndoSpec } from './duet-undo';
import type { FixProposal } from './duet-proposals';
import { operatorOnly, plannerModel } from './duet-roles';
import type { CrossOp } from './duet-crosscheck';

export interface RunnerJob { kind: string; ticketKey?: string | null; payload?: Record<string, unknown>; planItemId?: string | null; dedupKey?: string | null; reason?: string }
export interface RunnerCapacity { total: number; reviews: number; heavyRunning: number; free: number; qaFree: boolean }
export interface RunnerConductor {
  enqueue(input: RunnerJob): Promise<{ state: string; jobId: string | null; reason: string | null }>;
  limits(): Promise<{ askBeforeMerge: boolean }>;
  /** Slots Duet may still fill after the owner's manual review sessions; null when unknown. */
  capacity?(): Promise<RunnerCapacity | null>;
  /** Stops a queued or running job (an Undo of a session Duet started); false when it could not. */
  cancel?(jobId: string): Promise<boolean>;
  prioritizeQa?(ticketKey: string): Promise<boolean>;
  /** The chat session a job started, once it runs. */
  jobSession?(jobId: string): Promise<string | null>;
  /** Build jobs queued or held but not started yet: `capacity().free` does not count them. */
  pendingBuilds?(): Promise<number>;
  openBuilds?(): Promise<string[]>;
  openJobs?(): Promise<Array<{ kind: string; ticketKey: string | null; state: string }>>;
}
export interface RunnerFacts extends PromptFacts { bugs: BugTicket[] }
export interface RunnerBoard { tickets: BoardTicket[]; sprint: string | null; deadline: string | null }
export interface RunnerQaRun { runId: string; state: string; verdict: string | null; passed: number; failed: number; blocked: number; startedAt: string | null; tcs?: Array<{ id: string; state: string; note: string | null }> }

export interface DuetRunnerDeps {
  developer(): string;
  now(): Date;
  store: RunnerStore;
  bus: Pick<DuetBus, 'emit' | 'unread' | 'coalesce' | 'markRead' | 'has'>;
  /** Ticket keys of the developer's own Jira tickets, upper case. */
  myKeys(): Promise<Set<string>>;
  conductor: RunnerConductor;
  conductorSummary(): Promise<string | null>;
  announce?(ticketKey: string, text: string): Promise<{ ok: boolean; result: string }>;
  settings(): Promise<DuetSettings>;
  memory(): Promise<string[]>;
  facts(items: PlanRow[]): Promise<RunnerFacts>;
  createSession(title: string, options: TurnOptions): Promise<{ id: string }>;
  sendMessage(sessionId: string, text: string, options: TurnOptions): Promise<{ id: number }>;
  busy(sessionId: string): Promise<boolean>;
  newestReply(sessionId: string): Promise<{ id: number; text: string } | null>;
  sessionDetail(sessionId: string): Promise<string | null>;
  notify(input: NotifyInput): Promise<unknown>;
  /** True when the UAT-bug fix flow is on: it sends the QA comment of a UAT BUG ticket to the Task session itself. */
  uatFixFlow?(): Promise<boolean>;
  /** True when local QA is on and runs the ticket: it sends a REVISION run's failed TCs to the Task session itself once triage says code bug. */
  qaAutoFix?(key: string): Promise<boolean>;
  finishedRuns?(key: string, count: number): FinishedRun[];
  state?: TicketStateStore;
  dossier?: Dossiers;
  /** The developer's UAT MERGED tickets and whether each may move to UAT CHECK; `fresh` skips the short cache. */
  uatReady?(fresh: boolean): Promise<UatReadyRow[] | null>;
  /** The signature of the last UAT CHECK proposal posted, and saving a new one. */
  lastUatReady?(): Promise<string | null>;
  saveUatReady?(signature: string): Promise<unknown>;
  /** The open docs-sync pull requests that ask the developer's review; `fresh` skips the cache. */
  docsSync?(fresh: boolean): Promise<string[] | null>;
  /** The signature of the last docs-sync set handled, and saving a new one. */
  lastDocsSync?(): Promise<string | null>;
  saveDocsSync?(signature: string): Promise<unknown>;
  /** Every ticket of the developer in the active sprint, with what each waits on; null when Jira cannot be read. */
  board?(): Promise<RunnerBoard | null>;
  stopWork?(key: string, what: 'qa' | 'task'): Promise<{ ok: boolean; reason: string }>;
  qaNote?(key: string, text: string): Promise<{ ok: boolean; reason: string }>;
  clearQaLabels?(key: string): Promise<{ ok: boolean; reason: string; labels?: string[] }>;
  addLabels?(key: string, labels: string[]): Promise<void>;
  disablePolicy?(id: string): Promise<unknown>;
  proposeFix?(input: FixProposal, now: Date): Promise<string>;
  reviewNow?(prUrl: string): Promise<string | null>;
  shell?(cmd: string): Promise<{ ok: boolean; text: string }>;
  crossCheck?(op: CrossOp): Promise<string | null>;
  quota?(): Promise<QuotaWindow | null>;
  /** The labels Jira holds now for the ticket; throws when they cannot be read. */
  labels?(key: string): Promise<string[]>;
  statusNow?(key: string): Promise<string | null>;
  startProgress?(key: string): Promise<boolean>;
  dropHandsOff?(keys: string[]): Promise<void>;
  /** The base branch of a pull request; null when GitHub cannot say. */
  prBase?(url: string): Promise<string | null>;
  /** What the triage of a REVISION reads: the latest local run with its TCs, the AC count, the UAT QA comment. */
  triageEvidence?(bug: BugTicket): Promise<RevisionEvidence | null>;
  /** The newest local QA run of the ticket by run name. */
  latestRun?(key: string): RunnerQaRun | null;
  /** Problems with Duet itself (machine, tool profile, ingest token, Conductor gate); empty when healthy. */
  health?(): Promise<string[]>;
  daily?(): Promise<DuetDaily>;
  agenda?(template: string): Promise<Agenda>;
  lastAgenda?(): Promise<Agenda | null>;
  saveAgenda?(agenda: Agenda): Promise<unknown>;
  startDecisions?(): Promise<Map<string, StartDecision>>;
  decideStarts?(tickets: Array<{ key: string; waitKeys: string[] }>): Promise<StartDecision[]>;
  newId(): string;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface TurnOptions { model: string; effort: string; permissionMode: string }

export const DEBOUNCE_MS = 45_000;
export const MAX_TURNS_PER_DAY = 150;
export const STALE_MESSAGE_MS = 30 * 60_000;
export const TASK_COOLDOWN_MS = 10 * 60_000;
export const MAX_COMMENTS_PER_DAY = 5;
export const MAX_POSTS_PER_HOUR = 3;
export const MAX_REMINDERS = 10;
export const MAX_GUESS_TRIES = 2;
export const MAX_SHELL_PER_HOUR = 10;
export const MAX_PROPOSALS_PER_DAY = 3;
export const REFUSED_NOTE = '**Aksi ini belum jalan (ditolak, ditahan, atau gagal), jangan dibaca sudah beres:**';
const NOT_RUN = new Set(['refused', 'held', 'failed']);
const FINISHED_STATUSES = new Set(['donemerged', 'done', 'readyforproduction', 'rfp']);
const squash = (status: string | null | undefined) => String(status ?? '').toLowerCase().replace(/[^a-z]/g, '');
export const FIX_PROOF = 'Bukti fix wajib dari browser: jalankan langkah test case yang gagal persis seperti laporan QA (playwright-cli, termasuk assertion-nya) di branch fix. Masih gagal: perbaiki di branch itu, push, ulangi sampai lolos. Trace kode atau QA lokal yang tidak memuat test case itu bukan bukti. Lapor langkah, hasil per langkah, dan path:line yang berubah. Aturan ini menang atas kalimat di atas yang bilang cukup cek ulang atau jangan ubah kode.';
const CANCELLABLE = new Set(['task', 'qa', 'build']);
const LEAD_TTL_MS = 2 * 24 * 3600_000;
const OWN_TICKET = new Set<DuetOp['type']>(['task', 'qa', 'merge', 'status', 'jira-comment', 'discord-post', 'ping', 'guess', 'stop', 'clear-qa-labels', 'qa-note']);
const LIVE_STATES = new Set(['queued', 'running', 'held', 'done']);
const QA_RUNNING = new Set(['running', 'preparing', 'waiting']);
export const MAX_WAIT_MS = 3 * 60_000;
export const YOU_MS = 5_000;
const LATER_MS = 2 * 3600_000;
const REMIND_ASK_MS = 2 * 3600_000;
const REMIND_ASK = /\b(ingat\w*|inget\w*|remind\w*|kabar(?:i|in)\w*)\b/i;
const MAX_EVENTS = 60;
const MAX_HEARD = 2000;
const MAX_QUOTED = 300;
const DAY_SUMMARY = /^day summary:/i;
const UAT_READY_KINDS = new Set(['qa.run-finished', 'github.merged', 'github.teammate-pr', 'jira.status-changed', 'jira.moved']);
/** Events that may free a plan item waiting on that ticket. */
const RELEASE_KINDS = new Set(['github.merged', 'github.teammate-pr', 'jira.status-changed', 'jira.moved']);
const BUILD_SETTLED = /already has a run|is worked by hand|is already held|Held: needs fixes/;
const REPORTED_OPS = new Set<DuetOp['type']>(['task', 'qa', 'merge', 'status', 'jira-comment', 'discord-post', 'ping', 'stop', 'clear-qa-labels', 'qa-note']);
const REPORT_COLUMNS = ['Tiket', 'Aksi', 'Hasil'];
const REPORT_TITLE = 'Yang gw jalanin:';
const REPORT_REPEAT_MS = 10 * 60_000;
const RESULT_WORD: Record<string, string> = { queued: 'antre', held: 'ditahan', running: 'jalan', done: 'beres', failed: 'gagal', asked: 'ditanya ke lo', refused: 'ditolak', dropped: 'dibatalin' };
const resultWord = (state: string) => RESULT_WORD[state] ?? state;
const MAX_FAILED_TURNS = 2;
const PROOF_TTL_MS = 3 * 24 * 3600_000;
const short = (key: string | null) => key ?? '-';
const statusDid = (key: string, target: string) => `Queued status ${key} to ${target}`;
const UAT_READY_ASK = /\b(uat[ -]?check|ready|siap)\b/i;
/** A per-ticket button of the UAT CHECK proposal: it marks only itself done and leaves the others open. */
const UAT_SINGLE = /^uat-(?:move|rerun)-(?!all$)/;

const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};
const hhmm = (date: Date) => new Date(date.getTime() + WIB_OFFSET_MS).toISOString().slice(11, 16);
const sessionTitle = (developer: string, day: string) => `Duet-${developer.replace(/\s+/g, '-')}-${day.replace(/-/g, '')}`;
const sha1 = (text: string) => createHash('sha1').update(text).digest('hex');
const wibMidnight = (now: Date) => new Date(`${wibDay(now)}T00:00:00+07:00`);
const autoFix = (bug: BugTicket) => bug.signal.startsWith('uat-bug:');
const fixPrompt = (bug: BugTicket) => `Fix ${bug.key}: ${bug.why}. Read the latest findings, fix them, and report with the usual checkpoint.`;
const pullNumber = (url: string) => /\/pull\/(\d+)/.exec(url)?.[1] ?? url;
const counted = (rows: Array<{ result: string }>) => rows.filter((row) => !/^dropped/.test(row.result)).length;
const NON_CODE_BLOCK = /^(?:skipped:\s*)?\[(?:DEPENDENSI|AKUN_KEDUA|DATA_PRASYARAT)\]|^timeout:/i;

/** The blocked TCs of a run with no failed TC when every one of them names a non-code cause (dependency, test account, data, timeout); else null. */
export function nonCodeBlocks(run: RunnerQaRun): string[] | null {
  const blocked = (run.tcs ?? []).filter((tc) => tc.state === 'blocked');
  if (run.failed > 0 || !blocked.length || blocked.length !== run.blocked) return null;
  if (!blocked.every((tc) => NON_CODE_BLOCK.test(tc.note ?? ''))) return null;
  return blocked.map((tc) => `${tc.id.replace(/^[A-Z]+-\d+-/, '')}: ${(tc.note ?? '').replace(/^skipped:\s*/i, '').slice(0, 160)}`);
}

export async function sessionBusy(count: (states: string[], since?: Date) => Promise<number>, now: Date, reliable: boolean): Promise<boolean> {
  if (!reliable) return (await count(['draft', 'queued', 'held', 'steer', 'taken'])) > 0;
  if ((await count(['queued', 'steer', 'taken'])) > 0) return true;
  return (await count(['draft', 'held'], new Date(now.getTime() - STALE_MESSAGE_MS))) > 0;
}

/** An ask not tied to one ticket whose choices name more than one ticket: it asks which work goes first. */
export const asksWorkOrder = (op: { ticketKey?: string | null; question: string; choices: string[] }) =>
  !op.ticketKey && new Set(`${op.question}\n${op.choices.join('\n')}`.toUpperCase().match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? []).size > 1;
const prSides = (prs: string[]) => prs.map((url) => (prSide(url) ?? 'PR').toUpperCase()).join(' + ');
export const mergeLabel = (op: { ticketKey: string; prs: string[] }, base: string | null = null) => `Merge ${op.ticketKey}${base ? ` ke ${base}` : ''} (${prSides(op.prs)})`;

export function readActions(raw: string | null): DuetSayAction[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export class DuetRunner {
  private timer: unknown = null;
  private firstAt: number | null = null;
  private reminder: unknown = null;
  private parseRetries = 0;
  private failRetries = 0;
  private waking = false;
  private booting: Promise<string | null> | null = null;
  private bugs = new Map<string, BugTicket>();
  private readonly refusedTurns = new Set<string>();
  /** Why the last op refused, so the report says it instead of leaving the op out. */
  private lastRefusal: string | null = null;
  private capSaid: string | null = null;
  private readonly discarded = new Set<string>();
  private proposing = false;
  private docsProposing = false;
  private flowing = false;
  private lastReport: { signature: string; at: number } | null = null;
  private idleTimer: unknown = null;
  private remindAskedAt: number | null = null;
  private healthSaid: string | null = null;
  private dailying = false;
  private lastJobId: string | null = null;
  /** Own tickets that wait, with the blocker tickets each waits on; null until the board was read once. */
  private waits: Map<string, string[]> | null = null;
  private readonly triaged = new Map<string, Triage>();
  /** Spec-fix jobs per ticket: QA reruns after that job's own session finishes a turn. */
  private readonly rerunAfterSpec = new Map<string, string>();
  private readonly openAsks = new Map<string, string>();
  private readonly latestRevision = new Map<string, string>();
  private readonly fsm = new Map<string, FsmRecord>();
  private pendingRead: { ids: string[]; turn: number } | null = null;
  private turnAsks: string[] = [];
  private readonly failedReads = new Map<string, number>();
  ready: Promise<void> = Promise.resolve();

  constructor(private readonly deps: DuetRunnerDeps) {}

  private persist(ticketKey: string, kind: StateKind, ref: string, value: string | null) {
    const state = this.deps.state;
    if (!state) return;
    void (value === null ? state.deleteState(this.developer, kind, ref) : state.saveState(this.developer, { ticketKey, kind, ref, value })).catch(() => undefined);
  }

  async restore(): Promise<void> {
    for (const row of await this.deps.state?.loadState(this.developer).catch(() => []) ?? []) {
      if (row.kind === 'triage') {
        try {
          if (!this.triaged.has(row.ref)) this.triaged.set(row.ref, JSON.parse(row.value));
        } catch {
          continue;
        }
      } else if (row.kind === 'rerun-spec') { if (!this.rerunAfterSpec.has(row.ref)) this.rerunAfterSpec.set(row.ref, row.value); }
      else if (row.kind === 'open-ask') { if (!this.openAsks.has(row.ref)) this.openAsks.set(row.ref, row.value); }
      else if (row.kind === 'revision') { if (!this.latestRevision.has(row.ref)) this.latestRevision.set(row.ref, row.value); }
      else if (row.kind === FSM_KIND) {
        const record = readFsm(row.value);
        if (record && !this.fsm.has(row.ref)) this.fsm.set(row.ref, record);
      }
    }
  }

  private get developer() { return this.deps.developer(); }
  private today() { return wibDay(this.deps.now()); }

  private async record(saw: string, did: string, result: string, ticketKey: string | null = null, jobId: string | null = null, undo: UndoSpec | null = null) {
    const shown = result.startsWith('dry-run') ? did.replace(/^Queued /, 'Would queue ') : did;
    if (result.startsWith('dry-run') && (await this.recent(shown, wibMidnight(this.deps.now()))).length) return undefined;
    return this.deps.store.recordAction({ developer: this.developer, source: 'Duet', saw, did: shown, result, ticketKey, jobId, undo: result.startsWith('dry-run') ? null : undo }).catch(() => undefined);
  }

  private async dryRun(): Promise<boolean> {
    return (await this.deps.settings()).dryRun === true;
  }

  private async wouldDo(saw: string, what: string, ticketKey: string | null): Promise<string> {
    if ((await this.recent(`Would ${what}`, wibMidnight(this.deps.now()))).length) return 'dry-run';
    await this.deps.store.recordAction({ developer: this.developer, source: 'Duet', saw, did: `Would ${what}`, result: 'dry-run', ticketKey }).catch(() => undefined);
    return 'dry-run';
  }

  private async enqueue(job: RunnerJob): Promise<{ state: string; jobId: string | null; reason: string | null }> {
    if (await this.dryRun()) return { state: 'dry-run', jobId: null, reason: `dry run: ${job.kind}${job.ticketKey ? ` ${job.ticketKey}` : ''} not queued` };
    return this.deps.conductor.enqueue(job);
  }

  private async options(): Promise<TurnOptions> {
    const settings = await this.deps.settings();
    return { model: plannerModel(settings), effort: settings.effort, permissionMode: DUET_PERMISSION_MODE };
  }

  /** Counts one Duet turn against the daily cap; false once the cap is reached. */
  private async takeTurn(): Promise<boolean> {
    const day = this.today();
    const session = await this.deps.store.session(this.developer);
    const used = session?.turnsDay === day ? session.turns ?? 0 : 0;
    const cap = (await this.deps.settings()).turnCap ?? MAX_TURNS_PER_DAY;
    if (used >= cap) {
      if (this.capSaid !== day) {
        this.capSaid = day;
        await this.say(`Duet berhenti sampai besok: jatah ${cap} turn hari ini habis.`, 'info');
      }
      return false;
    }
    await this.deps.store.upsertSession(this.developer, { turnsDay: day, turns: used + 1 });
    return true;
  }

  private async route(level: 'info' | 'important' | 'need-you', esc: { reason?: string | null; gated?: boolean }): Promise<'info' | 'important' | 'need-you'> {
    if (level !== 'need-you' || !this.deps.store.countMessages) return level;
    const settings = await this.deps.settings().catch(() => null);
    if (!settings || settings.escalation === false) return level;
    const used = await this.deps.store.countMessages(this.developer, { role: 'duet', level: 'need-you', at: { gte: new Date(`${this.today()}T00:00:00+07:00`) } });
    const out = escalate({ tier: 'L3', used, quota: settings.needYouQuota ?? 5, reason: esc.reason, gated: esc.gated });
    if (out.downgraded) await this.record('Escalation', `Held a need-you for the digest (${used} already today)`, 'L2').catch(() => undefined);
    return levelOf(out.tier as Tier) ?? level;
  }

  async say(text: string, requested: 'info' | 'important' | 'need-you', actions: DuetSayAction[] = [], ticketKey: string | null = null, override: string | null = null, table: DuetTable | null = null, esc: { reason?: string | null; gated?: boolean } = {}, replyToId: string | null = null): Promise<DuetMessageRow> {
    const level = await this.route(requested, esc);
    const message = await this.deps.store.addMessage({ developer: this.developer, role: 'duet', level, text, actions, ...(override ? { override } : {}), ...(table ? { table } : {}), ...(replyToId ? { replyToId } : {}) });
    await this.deps.notify({ level, title: level === 'need-you' ? 'Duet needs you' : 'Duet', body: text, actions: actions.filter((action) => !action.href).map(({ id, label }) => ({ id, label })), ticketKey, messageId: message.id })
      .catch(() => undefined);
    return message;
  }

  ensureSession(force = false): Promise<string | null> {
    if (!this.booting) this.booting = this.openSession(force).finally(() => { this.booting = null; });
    return this.booting;
  }

  async dailyTick(): Promise<boolean> {
    if (!this.deps.daily || !this.deps.agenda || !this.deps.lastAgenda || !this.deps.saveAgenda || this.dailying) return false;
    this.dailying = true;
    try {
      const daily = await this.deps.daily();
      const last = await this.deps.lastAgenda();
      const now = this.deps.now();
      if (!dailyDue(daily, now, last?.date ?? null)) return false;
      const session = await this.deps.store.session(this.developer);
      if (!session || session.paused) return false;
      const agenda = await this.deps.agenda(daily.template);
      await this.deps.saveAgenda(agenda);
      await this.say(agenda.text, 'info');
      const opened = session.sessionDate !== agenda.date || !session.chatSessionId;
      if (opened) {
        if (this.booting) await this.booting.catch(() => null);
        await this.ensureSession(true);
      }
      await this.record('Daily session', opened ? "Opened today's session" : "Posted today's agenda", agenda.empty ? 'empty day' : `${agenda.lines.length} agenda lines`);
      return true;
    } finally {
      this.dailying = false;
    }
  }

  private async openSession(force = false): Promise<string | null> {
    const session = await this.deps.store.session(this.developer);
    if (!session || session.paused) return null;
    const now = this.deps.now();
    const today = wibDay(now);
    const activeToday = !!session.activeAt && wibDay(session.activeAt) === today;
    const newDay = session.sessionDate !== today && (activeToday || force);
    if (session.chatSessionId && !newDay) return session.chatSessionId;
    if (!session.chatSessionId && !activeToday && !force) return null;
    const handoff = session.handoff && session.handoffAt && wibDay(session.handoffAt) === session.sessionDate ? session.handoff : await this.handoffFromDb(session.sessionDate);
    let items = await this.deps.store.planItems(this.developer, today);
    if (items.length === 0 && session.sessionDate) {
      const carried = (await this.deps.store.planItems(this.developer, session.sessionDate)).filter((item) => !item.removed && item.state !== 'done');
      items = carried.map((item, index) => ({ ...item, id: this.deps.newId(), position: index }));
      if (items.length) await this.deps.store.savePlan(this.developer, today, items);
    }
    const board = await this.readBoard();
    if (board) {
      await this.coverPlan(board.tickets);
      items = await this.deps.store.planItems(this.developer, today);
    }
    const facts = await this.withBoard(await this.deps.facts(items), board);
    const decisions = (await this.deps.store.openDecisions(this.developer)).map((item) => `${item.ticketKey ? `${item.ticketKey}: ` : ''}${item.question}`);
    const options = await this.options();
    const chat = await this.deps.createSession(sessionTitle(this.developer, today), options);
    await this.deps.store.upsertSession(this.developer, { chatSessionId: chat.id, sessionDate: today, handoff, handoffAt: now, lastWakeAt: now });
    if (!(await this.takeTurn())) return chat.id;
    try {
      await this.deps.sendMessage(chat.id, bootPrompt({ handoff, facts, decisions, memory: await this.deps.memory(), today }), options);
    } catch (error) {
      await this.deps.store.upsertSession(this.developer, { chatSessionId: null });
      throw error;
    }
    this.parseRetries = 0;
    this.failRetries = 0;
    await this.handleBugs(facts.bugs);
    await this.proposeUatReady().catch(() => false);
    await this.runFlow(board).catch((error) => console.warn('[Duet] flow failed:', error instanceof Error ? error.message : 'unknown error'));
    await this.armReminder();
    return chat.id;
  }

  private async readBoard(): Promise<RunnerBoard | null> {
    if (!this.deps.board) return null;
    const board = await this.deps.board().catch(() => null);
    if (board) this.waits = new Map(board.tickets.filter((ticket) => ticket.waitKeys.length && !isDoneStatus(ticket.status)).map((ticket) => [ticket.key, ticket.waitKeys]));
    return board;
  }

  private async needYouLine(): Promise<string | undefined> {
    if (!this.deps.store.countMessages) return undefined;
    const settings = await this.deps.settings().catch(() => null);
    if (!settings || settings.escalation === false) return undefined;
    const used = await this.deps.store.countMessages(this.developer, { role: 'duet', level: 'need-you', at: { gte: new Date(`${this.today()}T00:00:00+07:00`) } }).catch(() => null);
    return used === null ? undefined : `need-you today: ${used}/${settings.needYouQuota ?? 5}`;
  }

  /** Sprint progress and late teammate dependencies, for the briefing. */
  private async withBoard(input: RunnerFacts, board: RunnerBoard | null): Promise<RunnerFacts> {
    const needYou = await this.needYouLine();
    const facts = needYou ? { ...input, needYou } : input;
    if (!board) return facts;
    const progress = progressOf(board.tickets);
    const late = lateWaits(board.tickets, this.deps.now(), board.deadline);
    return {
      ...facts,
      progress: [
        `${progress.done}/${progress.total} tickets at UAT CHECK or later (${progress.percent}%), ${progress.running} running, ${progress.todo} to do, ${progress.waiting} waiting${board.deadline ? `, sprint ends ${board.deadline}` : ''}`,
        ...progress.tickets.map((row) => `${row.key}${row.urut !== null ? ` urut-${String(row.urut).padStart(2, '0')}` : ''} [${row.bucket}] ${row.status ?? '?'}: ${row.next}`),
      ],
      late: late.map((item) => `${item.key} waits ${item.waitsOn.join(', ')} (${item.why})`),
    };
  }

  /** Every not-done sprint ticket gets a plan row, except hands-off ones; a Waiting row whose ticket waits on nothing anymore goes away. */
  private async coverPlan(tickets: BoardTicket[]): Promise<void> {
    const today = this.today();
    const handsOff = new Set((await this.deps.settings()).handsOff ?? []);
    const items = await this.deps.store.planItems(this.developer, today);
    const ops: Array<PlanUpsertOp | { op: 'remove'; id: string }> = [];
    const byKey = new Map(tickets.map((ticket) => [ticket.key, ticket]));
    for (const item of items) {
      const ticket = item.ticketKey ? byKey.get(item.ticketKey) : undefined;
      if (!item.removed && !item.locked && item.kind === 'Waiting' && ticket && !ticket.waitsOn.length) ops.push({ op: 'remove', id: item.id });
    }
    for (const ticket of tickets) {
      if (handsOff.has(ticket.key.toUpperCase())) continue;
      const bucket = bucketOf(ticket);
      if (bucket === 'done' && !uatPassed(ticket) && !ticket.labels.includes(QA_ESCALATED)) continue;
      const kind = bucket === 'waiting' ? 'Waiting' : isUatBug(ticket.status) ? 'Fix UAT' : /uat ?merged/i.test(ticket.status ?? '') ? 'QA' : ticket.reviewWait?.prs.length ? 'Merge' : bucket === 'done' ? 'Follow-up' : 'Build';
      if (items.some((item) => !item.removed && item.ticketKey === ticket.key && (item.kind === kind || kind !== 'Waiting'))) continue;
      if (items.some((item) => item.removed && item.ticketKey === ticket.key && item.kind === kind)) continue;
      const row = progressOf([ticket]).tickets[0];
      ops.push({
        op: 'upsert', id: null, ticketKey: ticket.key, kind, title: `${ticket.key} ${ticket.title}`.slice(0, 300), why: row.next, weight: kind === 'Waiting' || kind === 'Follow-up' ? 'light' : 'heavy',
        state: bucket === 'waiting' ? 'blocked' : 'queued', after: bucket === 'waiting' ? ticket.waitsOn.join(', ').slice(0, 200) : null, gate: null, mergeOrder: null, mergeText: null,
      });
    }
    if (!ops.length) return;
    const applied = applyPlanOps(items, ops, 'duet', () => this.deps.newId());
    await this.deps.store.savePlan(this.developer, today, applied.items);
  }

  /**
   * The developer's DOCK activity. The first "active" of a WIB day opens the day's session and briefing; "active" after the
   * work session ended starts a new one. "end" (Done for today) writes the recap.
   */
  async activity(kind: 'active' | 'end'): Promise<boolean> {
    const session = await this.deps.store.session(this.developer);
    if (!session || session.paused) return false;
    const now = this.deps.now();
    if (kind === 'end') {
      await this.deps.store.upsertSession(this.developer, { doneDay: wibDay(now) });
      return this.endWork('Done for today');
    }
    if (session.doneDay === wibDay(now)) return false;
    const first = !session.activeAt || wibDay(session.activeAt) !== wibDay(now);
    const resumed = !first && !!session.endedAt && !!session.activeAt && session.endedAt >= session.activeAt;
    await this.deps.store.upsertSession(this.developer, { activeAt: now });
    if (first || resumed) {
      await this.deps.bus.emit({ source: 'You', kind: 'you.active', summary: first ? 'Developer opened DOCK: first activity today' : 'Developer is back in DOCK', dedupKey: `active:${this.developer}:${now.getTime()}`, payload: { quiet: true } });
    }
    await this.armIdle();
    if (first) await this.ensureSession();
    await this.checkHealth();
    return true;
  }

  private async armIdle(): Promise<void> {
    const minutes = (await this.deps.settings()).idleMinutes ?? 60;
    if (this.idleTimer) this.deps.clearTimer(this.idleTimer);
    this.idleTimer = this.deps.setTimer(() => {
      this.idleTimer = null;
      void this.checkIdle().catch((error) => console.warn('[Duet] idle check failed:', error instanceof Error ? error.message : 'unknown error'));
    }, minutes * 60_000);
  }

  /** Ends the work session once no "active" came for the idle minutes; true when it ended now. */
  async checkIdle(): Promise<boolean> {
    const session = await this.deps.store.session(this.developer);
    if (!session?.activeAt || session.paused) return false;
    if (session.endedAt && session.endedAt >= session.activeAt) return false;
    const minutes = (await this.deps.settings()).idleMinutes ?? 60;
    if (this.deps.now().getTime() - session.activeAt.getTime() < minutes * 60_000) return false;
    return this.endWork(`no DOCK activity for ${minutes} minutes`);
  }

  /** The recap of the work session: a table of what is left, rolled over to the next plan. */
  private async endWork(why: string): Promise<boolean> {
    const session = await this.deps.store.session(this.developer);
    if (!session || session.paused) return false;
    const now = this.deps.now();
    if (session.endedAt && (wibDay(session.endedAt) === wibDay(now) || !session.activeAt || session.endedAt >= session.activeAt)) return false;
    const items = (await this.deps.store.planItems(this.developer, this.today())).filter((item) => !item.removed && item.state !== 'done').sort((a, b) => a.position - b.position);
    const board = await this.readBoard();
    const progress: Progress | null = board ? progressOf(board.tickets) : null;
    const next = new Map((progress?.tickets ?? []).map((row) => [row.key, row]));
    const late = board ? lateWaits(board.tickets, now, board.deadline) : [];
    const rows = items.slice(0, 20).map((item) => {
      const row = item.ticketKey ? next.get(item.ticketKey) : undefined;
      const lateRow = late.find((entry) => entry.key === item.ticketKey);
      return [short(item.ticketKey), row ? `${row.status ?? '?'}${lateRow ? ` (${lateRow.why})` : ''}` : item.state, row?.next ?? (item.why || item.title)];
    });
    const head = progress ? `Rekap: ${progress.done}/${progress.total} tiket sudah UAT CHECK ke atas (${progress.percent}%).` : 'Rekap sesi kerja.';
    const tail = items.length ? ` Sisa ${items.length} item gw bawa ke plan berikutnya.` : ' Tidak ada sisa.';
    const lateText = late.length ? ` Dependensi teman telat: ${late.map((entry) => `${entry.key} nunggu ${entry.waitsOn.join(', ')} (${entry.why})`).join('; ')}.` : '';
    const text = `${head}${tail}${lateText}`;
    await this.say(text, 'info', [], null, null, rows.length ? { columns: ['Tiket', 'Posisi', 'Yang gw lakukan tanpa lo'], rows } : null);
    const handoff = [text, ...rows.map((row) => `Not done: ${row.join(' | ')}`)].join('\n');
    await this.deps.store.upsertSession(this.developer, { endedAt: now, handoff, handoffAt: now });
    await this.record('Work session ended', 'Wrote the recap and rolled the plan over', `${why}: ${items.length} left`);
    return true;
  }

  /** Each wake: machine, tool profile, ingest token and the Conductor gate. A new problem pushes once. */
  async checkHealth(): Promise<string[]> {
    if (!this.deps.health) return [];
    const problems = await this.deps.health().catch((error) => [`the health check failed: ${error instanceof Error ? error.message : 'unknown error'}`]);
    const signature = problems.join('|');
    if (problems.length && signature !== this.healthSaid) await this.say(`Duet tidak sehat: ${problems.join('; ')}`, 'need-you');
    this.healthSaid = problems.length ? signature : null;
    return problems;
  }

  private async handoffFromDb(date: string | null): Promise<string | null> {
    if (!date) return null;
    const items = (await this.deps.store.planItems(this.developer, date)).filter((item) => !item.removed && item.state !== 'done');
    const decisions = await this.deps.store.openDecisions(this.developer);
    const actions = await this.deps.store.actions(this.developer, 20);
    const lines = [
      ...items.map((item) => `Not done: ${item.ticketKey ?? ''} ${item.title} (${item.state})`.replace(/\s+/g, ' ')),
      ...decisions.map((item) => `Open decision: ${item.question}`),
      ...actions.map((item) => `Did: ${item.did} -> ${item.result}`),
    ];
    return lines.length ? lines.join('\n') : null;
  }

  onEvent(event: StoredEvent): void {
    if (event.forLead) return;
    if (UAT_READY_KINDS.has(event.kind)) void this.proposeUatReady().catch((error) => console.warn('[Duet] UAT CHECK proposal failed:', error instanceof Error ? error.message : 'unknown error'));
    if (RELEASE_KINDS.has(event.kind) && event.ticketKey) void this.release(event).catch((error) => console.warn('[Duet] release failed:', error instanceof Error ? error.message : 'unknown error'));
    if (event.kind === 'conductor.interrupted') void this.say(`Workspace sempat mati: ${event.summary}. Job yang terputus gw lanjutkan.`, 'important').catch(() => undefined);
    if (event.kind === 'github.merged' && event.ticketKey) void this.expireAsks(event.ticketKey).catch(() => undefined);
    if (event.kind === 'qa.run-finished') void this.triageRun(event).catch(() => undefined);
    if (event.kind === 'session.turn-done' && event.ticketKey) void this.rerunAfterSpecFix(event).catch(() => undefined);
    if (isQuiet(event)) return;
    if (event.dueAt && event.dueAt.getTime() > this.deps.now().getTime()) {
      void this.armReminder();
      return;
    }
    this.schedule(event.source === 'You' ? YOU_MS : DEBOUNCE_MS);
  }

  schedule(delay: number): void {
    const now = this.deps.now().getTime();
    if (this.firstAt === null) this.firstAt = now;
    const due = Math.min(now + delay, this.firstAt + MAX_WAIT_MS);
    if (this.timer) this.deps.clearTimer(this.timer);
    this.timer = this.deps.setTimer(() => {
      this.timer = null;
      this.firstAt = null;
      void this.wake().catch((error) => console.warn('[Duet] wake failed:', error instanceof Error ? error.message : 'unknown error'));
    }, Math.max(0, due - now));
  }

  async armReminder(): Promise<void> {
    const next = await this.deps.store.nextReminder(this.developer, this.deps.now()).catch(() => null);
    if (this.reminder) this.deps.clearTimer(this.reminder);
    this.reminder = null;
    if (!next?.dueAt) return;
    const wait = Math.max(0, next.dueAt.getTime() - this.deps.now().getTime());
    this.reminder = this.deps.setTimer(() => {
      this.reminder = null;
      this.schedule(0);
      void this.armReminder();
    }, Math.min(wait, 2 ** 31 - 1));
  }

  async wake(): Promise<boolean> {
    if (this.waking || this.booting) return false;
    this.waking = true;
    try {
      const session = await this.deps.store.session(this.developer);
      if (!session || session.paused) return false;
      const now = this.deps.now();
      const activeToday = !!session.activeAt && wibDay(session.activeAt) === wibDay(now);
      if ((!session.chatSessionId && activeToday) || (session.chatSessionId && session.sessionDate !== wibDay(now) && activeToday)) {
        await this.ensureSession();
        return true;
      }
      if (!session.chatSessionId) return false;
      await this.checkHealth();
      await this.checkIdle().catch(() => false);
      if (await this.deps.busy(session.chatSessionId)) return false;
      await this.deps.store.expireLead(this.developer, new Date(now.getTime() - LEAD_TTL_MS), now).catch(() => undefined);
      let events = await this.deps.bus.unread(this.developer, MAX_EVENTS);
      for (let pages = 0; pages < 10 && events.length >= MAX_EVENTS && events.every((event) => isQuiet(event)); pages += 1) {
        await this.deps.bus.markRead(events.map((event) => event.id), 0);
        events = await this.deps.bus.unread(this.developer, MAX_EVENTS);
      }
      if (!events.some((event) => !isQuiet(event))) return false;
      if (operatorOnly(events.filter((event) => !isQuiet(event)), await this.deps.settings())) {
        await this.deps.bus.markRead(events.map((event) => event.id), 0);
        return false;
      }
      const waiting = await this.quotaWait(events.filter((event) => !isQuiet(event)), now);
      if (waiting) {
        await this.deps.bus.markRead(events.map((event) => event.id), 0);
        return false;
      }
      if (!(await this.takeTurn())) return false;
      const board = await this.readBoard();
      if (board) await this.coverPlan(board.tickets);
      const items = await this.deps.store.planItems(this.developer, wibDay(now));
      const facts = await this.withBoard(await this.deps.facts(items), board);
      const prompt = wakePrompt({ lines: this.deps.bus.coalesce(events), facts, conductor: await this.deps.conductorSummary().catch(() => null) });
      const sent = await this.deps.sendMessage(session.chatSessionId, prompt, await this.options());
      this.turnAsks = [...events].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime()).map(youMessageId).filter((id): id is string => !!id);
      if ((await this.deps.settings()).reliableEvents === false) await this.deps.bus.markRead(events.map((event) => event.id), sent.id);
      else this.pendingRead = { ids: events.map((event) => event.id), turn: sent.id };
      await this.deps.store.upsertSession(this.developer, { lastWakeAt: now });
      await this.handleBugs(facts.bugs);
      await this.runFlow(board).catch((error) => console.warn('[Duet] flow failed:', error instanceof Error ? error.message : 'unknown error'));
      return true;
    } finally {
      this.waking = false;
    }
  }

  private quotaSaid: string | null = null;

  private async quotaWait(events: StoredEvent[], now: Date): Promise<string | null> {
    if (!this.deps.quota || (await this.deps.settings()).quotaPlanner === false) return null;
    const why = quotaHold(await this.deps.quota().catch(() => null), now, events);
    if (why && this.quotaSaid !== this.today()) {
      this.quotaSaid = this.today();
      await this.record('Quota planner', 'Held a routine wake', why);
    }
    return why;
  }

  /** A turn DOCK stopped for a tool Duet may not use: its reply is never applied. */
  async discardTurn(sessionId: string, tool: string): Promise<void> {
    if (this.discarded.has(sessionId)) return;
    this.discarded.add(sessionId);
    await this.record('Duet session', `Stopped the turn: it used ${tool}`, 'Duet sessions may only read (Read, Grep, Glob); the reply is not applied');
    await this.say(`DOCK stopped a Duet turn that tried ${tool}. Duet may only read; nothing from that turn was applied.`, 'need-you');
  }

  /** A permission or plan request DOCK refused in a Duet turn: a turn that then fails is not a failure to retry. */
  async refuseRequest(sessionId: string, what: string): Promise<void> {
    this.refusedTurns.add(sessionId);
    await this.record('Duet session', `Refused ${what}`, 'Duet sessions run read-only');
  }

  async afterTurn(turn: { sessionId: string; failed: boolean }): Promise<void> {
    const discarded = this.discarded.delete(turn.sessionId);
    const refused = this.refusedTurns.delete(turn.sessionId);
    const session = await this.deps.store.session(this.developer);
    if (!session || session.paused || session.chatSessionId !== turn.sessionId || discarded) {
      if (discarded) await this.settleRead();
      else this.pendingRead = null;
      return;
    }
    const options = await this.options();
    if (turn.failed) {
      if (refused) {
        this.failRetries = 0;
        await this.settleRead();
        await this.record('Duet session', 'The turn ended after DOCK refused a request', 'not counted as a failure; the next event wakes Duet');
        return;
      }
      const detail = (await this.deps.sessionDetail(turn.sessionId).catch(() => null)) || 'the turn failed';
      if (this.failRetries < 1 && (await this.takeTurn())) {
        this.failRetries += 1;
        await this.deps.sendMessage(turn.sessionId, failedTurnPrompt(detail), options);
        return;
      }
      this.failRetries = 0;
      await this.failRead();
      await this.say(`Duet stopped: ${detail}`, 'need-you');
      return;
    }
    this.failRetries = 0;
    const reply = await this.deps.newestReply(turn.sessionId);
    const parsed = parseDuetReply(reply?.text);
    if (!parsed.ok) {
      if (this.parseRetries < 1 && (await this.takeTurn())) {
        this.parseRetries += 1;
        await this.deps.sendMessage(turn.sessionId, retryPrompt(parsed.error), options);
        return;
      }
      this.parseRetries = 0;
      await this.failRead();
      await this.say(`Duet's reply could not be read (${parsed.error}). Open the Duet session to see it.`, 'need-you');
      return;
    }
    this.parseRetries = 0;
    await this.apply(parsed.reply);
    this.schedule(YOU_MS);
  }

  private async failRead(): Promise<void> {
    const pending = this.pendingRead;
    this.pendingRead = null;
    if (!pending) return;
    const poisoned = pending.ids.filter((id) => {
      const count = (this.failedReads.get(id) ?? 0) + 1;
      this.failedReads.set(id, count);
      return count >= MAX_FAILED_TURNS;
    });
    if (!poisoned.length) return;
    for (const id of poisoned) this.failedReads.delete(id);
    await this.deps.bus.markRead(poisoned, pending.turn);
  }

  private async settleRead(): Promise<void> {
    const pending = this.pendingRead;
    this.pendingRead = null;
    if (!pending) return;
    for (const id of pending.ids) this.failedReads.delete(id);
    await this.deps.bus.markRead(pending.ids, pending.turn);
  }

  async apply(reply: DuetReply): Promise<void> {
    const attempt = async (what: string, run: () => Promise<unknown>) => {
      try {
        await run();
      } catch (error) {
        await this.record('Duet reply', `Failed: ${what}`, `failed: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown error'}`).catch(() => undefined);
        return false;
      }
      return true;
    };
    for (const refused of reply.refused) await attempt('refused note', () => this.record('Duet reply', refused.startsWith('Refused') ? refused : `Refused: ${refused}`, 'not run'));
    const asks = this.turnAsks;
    this.turnAsks = [];
    const ran: Array<{ op: DuetOp; state: string; jobId: string | null; why?: string | null }> = [];
    for (const op of reply.do) {
      this.lastJobId = null;
      this.lastRefusal = null;
      let state = 'failed';
      await attempt(`${op.type}${'ticketKey' in op && op.ticketKey ? ` ${op.ticketKey}` : ''}`, async () => { state = await this.runOp(op, 'duet'); });
      ran.push({ op, state, jobId: this.lastJobId, why: NOT_RUN.has(state) ? this.lastRefusal : null });
    }
    const refusedLines = ran.filter((item) => NOT_RUN.has(item.state)).map((item) => `- ${item.op.type}${'ticketKey' in item.op && item.op.ticketKey ? ` ${item.op.ticketKey}` : ''} (${RESULT_WORD[item.state] ?? item.state}): ${item.why ?? RESULT_WORD[item.state] ?? item.state}`);
    const marked = reply.say.some((item) => item.replyTo);
    for (const [index, item] of reply.say.entries()) {
      await attempt('say', async () => {
        const replyToId = item.replyTo ? await this.ownerMessage(item.replyTo, asks) : index === 0 && !marked && !DAY_SUMMARY.test(item.text) ? asks[0] ?? null : null;
        const text = index === 0 && refusedLines.length ? `${item.text}\n\n${REFUSED_NOTE}\n${refusedLines.join('\n')}` : item.text;
        await this.say(text, item.level, item.actions, null, null, item.table ?? null, { reason: item.reason, gated: true }, replyToId);
        if (DAY_SUMMARY.test(item.text)) await this.deps.store.upsertSession(this.developer, { handoff: item.text, handoffAt: this.deps.now() });
      });
    }
    if (reply.plan.length) {
      await attempt('plan', async () => {
        const today = this.today();
        const applied = applyPlanOps(await this.deps.store.planItems(this.developer, today), reply.plan, 'duet', () => this.deps.newId());
        await this.deps.store.savePlan(this.developer, today, applied.items);
        for (const refused of applied.refused) await this.record('Duet plan', `Refused: ${refused}`, 'locked items keep their place');
      });
    }
    await attempt('report', () => this.report(ran));
    if (reply.seen.length) await attempt('seen', () => this.deps.bus.markRead(reply.seen, 0));
    await this.settleRead();
  }

  private async ownerMessage(id: string, asks: string[]): Promise<string | null> {
    if (asks.includes(id)) return id;
    const row = await this.deps.store.message(id).catch(() => null);
    return row && row.developer === this.developer && row.role === 'user' ? row.id : null;
  }

  private undoFor(op: DuetOp, state: string, jobId: string | null, index: number): DuetSayAction | null {
    if (!LIVE_STATES.has(state) || !('ticketKey' in op) || !op.ticketKey) return null;
    if (op.type === 'status' && op.target === 'UAT CHECK') return { id: `undo:${index}-${op.ticketKey}`, label: `Undo ${op.ticketKey}`, primary: false, op: { type: 'status', ticketKey: op.ticketKey, target: 'UAT MERGED' } };
    if ((op.type === 'qa' || op.type === 'task') && jobId && state !== 'done' && this.deps.conductor.cancel) return { id: `undo:${index}-${op.ticketKey}`, label: `Stop ${op.type === 'qa' ? 'QA' : 'session'} ${op.ticketKey}`, primary: false, undoJob: jobId };
    return null;
  }

  /** Act, then report: one table of what ran, with Undo for what can be taken back (status moves, sessions; never a merge). */
  private async report(ran: Array<{ op: DuetOp; state: string; jobId: string | null; why?: string | null }>): Promise<void> {
    const done = ran.filter((item) => REPORTED_OPS.has(item.op.type) && item.state !== 'asked');
    if (!done.length) return;
    const label = (op: DuetOp) => {
      switch (op.type) {
        case 'status': return `Pindah ${op.target}${op.target === 'UAT CHECK' ? ', hapus label QA-*' : ''}`;
        case 'qa': return 'QA lokal';
        case 'stop': return op.what === 'qa' ? 'Stop QA' : 'Stop sesi Task';
        case 'clear-qa-labels': return 'Hapus label QA-*';
        case 'qa-note': return 'Catatan ke sesi QA';
        case 'task': return op.fix ? 'Sesi fix' : 'Sesi Task';
        case 'merge': return 'Merge lewat gate';
        case 'jira-comment': return 'Komentar Jira';
        default: return 'Post Discord';
      }
    };
    const rows = done.slice(0, 20).map((item) => [short('ticketKey' in item.op ? item.op.ticketKey : null), label(item.op), item.op.type === 'qa' && item.state === 'done' ? 'masuk antrean QA' : item.state === 'refused' && item.why ? `ditolak: ${item.why}` : item.state]);
    const undo = done.map((item, index) => this.undoFor(item.op, item.state, item.jobId, index)).filter((item): item is DuetSayAction => !!item).slice(0, 4);
    await this.sayReport(rows, undo);
  }

  /** The table of what ran, in words the developer reads; the same table again within ten minutes and without Undo is not sent. */
  private async sayReport(rows: string[][], undo: DuetSayAction[]): Promise<void> {
    const shown = rows.map(([key, action, state]) => [key, action, resultWord(state)]);
    const signature = shown.map(([key, action, state]) => `${key}|${action.replace(/\s*\(.*\)$/, '')}|${state}`).join('\n');
    const now = this.deps.now().getTime();
    if (!undo.length && this.lastReport?.signature === signature && now - this.lastReport.at < REPORT_REPEAT_MS) return;
    this.lastReport = { signature, at: now };
    await this.say(REPORT_TITLE, 'info', undo, null, null, { columns: REPORT_COLUMNS, rows: shown });
  }

  /** A merge or status event of a ticket some plan item waits on: re-reads the board, frees what is safe and says so (E8). */
  async release(event: Pick<StoredEvent, 'kind' | 'ticketKey' | 'summary'>): Promise<boolean> {
    if (!this.deps.board || !event.ticketKey) return false;
    if (event.kind === 'github.teammate-pr' && !/ is merged$/.test(event.summary)) return false;
    const session = await this.deps.store.session(this.developer);
    if (!session || session.paused) return false;
    if (!this.waits) await this.readBoard();
    const blocker = event.ticketKey.toUpperCase();
    const waiting = [...(this.waits ?? new Map<string, string[]>())].filter(([, keys]) => keys.includes(blocker)).map(([key]) => key);
    if (!waiting.length) return false;
    const board = await this.readBoard();
    if (!board) return false;
    const still = waiting.filter((key) => this.waits?.has(key));
    const freed = waiting.filter((key) => !this.waits?.has(key));
    const left = still.map((key) => `${key} tinggal nunggu ${(board.tickets.find((ticket) => ticket.key === key)?.waitsOn ?? []).join(', ')}, masih gw tahan.`);
    await this.say([`${blocker} masuk.`, freed.length ? `${freed.join(', ')} tidak ditahan lagi, gw lanjut sendiri.` : '', ...left].filter(Boolean).join(' '), 'info', [], blocker);
    await this.record(event.summary, freed.length ? `Released ${freed.join(', ')}` : `Still holding ${still.join(', ')}`, `waited on ${blocker}`, blocker);
    if (freed.length) {
      await this.coverPlan(board.tickets);
      await this.runFlow(board);
      this.schedule(YOU_MS);
    }
    return true;
  }

  /** An open question about a ticket goes stale once a newer merge of it lands (E2). */
  private async expireAsks(key: string): Promise<void> {
    await this.ready;
    const id = this.openAsks.get(key);
    if (!id) return;
    this.openAsks.delete(key);
    this.persist(key, 'open-ask', key, null);
    const message = await this.deps.store.message(id);
    if (message && !message.resolved) await this.deps.store.resolveMessage(id, `Expired: a newer merge of ${key} landed · ${hhmm(this.deps.now())}`);
  }

  /**
   * The flow brain on each wake: starts To Do tickets whose dependencies are safe within the free slots, moves passed
   * UAT TESTED tickets to RFP, proves QA-ESCALATED TCs, follows up own PRs waiting for approval, then reports in one table.
   */
  async runFlow(board: RunnerBoard | null = null): Promise<void> {
    if (this.flowing) return;
    const read = board ?? (await this.readBoard());
    if (!read) return;
    this.flowing = true;
    try {
      const rows: string[][] = [];
      await this.expireHandsOff(read.tickets);
      await this.pruneClosedPlan(read.tickets);
      await this.decideStarts(read.tickets);
      await this.startBuilds(read.tickets, rows);
      await this.moveRfp(read.tickets, rows);
      await this.proveEscalated(read.tickets, rows);
      await this.followUpReviews(read.tickets, rows);
      await this.mergeReady(read.tickets, rows);
      await this.syncFsm(read.tickets);
      if (rows.length) await this.sayReport(rows.slice(0, 20), []);
    } finally {
      this.flowing = false;
    }
  }

  fsmStates(): Map<string, FsmRecord> {
    return new Map(this.fsm);
  }

  async boardNow(): Promise<RunnerBoard | null> {
    return this.readBoard();
  }

  private async syncFsm(tickets: BoardTicket[]): Promise<void> {
    const settings = await this.deps.settings();
    if (settings.fsm === false) return;
    await this.ready;
    const handsOff = new Set(settings.handsOff ?? []);
    const jobs = await this.deps.conductor.openJobs?.().catch(() => []) ?? [];
    const qaOpen = new Set(jobs.filter((job) => job.kind === 'qa' && job.ticketKey).map((job) => job.ticketKey!.toUpperCase()));
    const at = this.deps.now().toISOString();
    for (const ticket of tickets) {
      const key = ticket.key.toUpperCase();
      const facts: FsmFacts = {
        status: ticket.status, labels: ticket.labels, waitsOn: ticket.waitsOn, inReview: !!ticket.reviewWait?.prs.length, mergeReady: !!ticket.mergeReady?.length,
        handsOff: handsOff.has(key), qaActive: qaOpen.has(key) || QA_RUNNING.has(this.deps.latestRun?.(ticket.key)?.state ?? ''),
      };
      const before = this.fsm.get(key) ?? null;
      const next = step(before?.state ?? null, facts);
      if (!next.changed) continue;
      const record: FsmRecord = { state: next.state, since: at, from: before?.state ?? null };
      this.fsm.set(key, record);
      this.persist(key, FSM_KIND, key, writeFsm(record));
    }
  }

  private async mergeReady(tickets: BoardTicket[], rows: string[][]): Promise<void> {
    for (const ticket of tickets) {
      const prs = ticket.mergeReady;
      if (!prs?.length) continue;
      const signal = `merge-ready:${ticket.key}:${[...prs].sort().join(',')}:${this.today()}`;
      if (await this.deps.bus.has(signal)) continue;
      const state = await this.runOp({ type: 'merge', ticketKey: ticket.key, prs, dependsOn: [] }, 'duet');
      await this.deps.bus.emit({ source: 'Duet', kind: 'duet.merge-ready', ticketKey: ticket.key, summary: `${ticket.key}: CI passing and approvals complete`, dedupKey: signal, payload: { quiet: true } });
      rows.push([ticket.key, 'Merge: CI passing and approvals complete, then UAT MERGED', state]);
    }
  }

  private async ranToday(did: string): Promise<boolean> {
    return (await this.recent(did, wibMidnight(this.deps.now()))).some((row) => LIVE_STATES.has(row.result.split(':')[0]));
  }

  private async decideStarts(tickets: BoardTicket[]): Promise<void> {
    if (!this.deps.decideStarts) return;
    const todo = tickets.filter((ticket) => isTodoStatus(ticket.status)).map((ticket) => ({ key: ticket.key, waitKeys: ticket.waitKeys }));
    if (!todo.length) return;
    const changed = await this.deps.decideStarts(todo).catch(() => [] as StartDecision[]);
    for (const decision of changed) await this.record('Can it start?', `Decided ${decision.answer}${decision.dependsOn ? ` on ${decision.dependsOn}` : ''}`, decision.reason, decision.ticketKey);
  }

  /** D5: To Do tickets with no open dependency start as Conductor build jobs, in dependency order, within the free slots. */
  private async startBuilds(tickets: BoardTicket[], rows: string[][]): Promise<void> {
    const decisions = this.deps.startDecisions ? await this.deps.startDecisions().catch(() => new Map<string, StartDecision>()) : new Map<string, StartDecision>();
    const allowed = tickets.filter((ticket) => isTodoStatus(ticket.status) && ticket.waitsOn.length && ['yes', 'stacked'].includes(decisions.get(ticket.key)?.answer ?? '')).map((ticket) => ticket.key);
    const order = [...buildOrder(tickets), ...allowed].filter((key) => decisions.get(key)?.answer !== 'hold');
    if (!order.length) return;
    const capacity = await this.deps.conductor.capacity?.().catch(() => null) ?? null;
    const pending = capacity ? await this.deps.conductor.pendingBuilds?.().catch(() => 0) ?? 0 : 0;
    let free = capacity ? Math.max(0, capacity.free - pending) : 0;
    const open = new Set(await this.deps.conductor.openBuilds?.().catch(() => [] as string[]) ?? []);
    for (const key of order) {
      if (free <= 0) break;
      const did = `Queued build ${key}`;
      if (open.has(key) || await this.ranToday(did) || await this.buildSettled(did)) continue;
      const result = await this.enqueue({ kind: 'build', ticketKey: key, payload: { ticketKey: key }, dedupKey: `build:${key}:${this.today()}`, planItemId: null, reason: 'Duet flow: To Do, dependencies safe' });
      await this.record('Duet flow', did, result.reason ? `${result.state}: ${result.reason}` : result.state, key, result.jobId);
      if (!LIVE_STATES.has(result.state)) continue;
      free -= 1;
      rows.push([key, 'Mulai build (To Do ke In Progress)', result.state]);
    }
  }

  private async startProgress(saw: string, key: string): Promise<void> {
    if (!this.deps.startProgress || !this.deps.statusNow) return;
    const status = await this.deps.statusNow(key).catch(() => null);
    if (!status || status.trim().toLowerCase() !== 'to do') return;
    const moved = await this.deps.startProgress(key).catch(() => false);
    await this.record(saw, `Moved ${key} to In Progress`, moved ? 'done' : 'Jira did not move it', key);
  }

  private async expireHandsOff(tickets: BoardTicket[]): Promise<void> {
    if (!this.deps.dropHandsOff) return;
    const handsOff = (await this.deps.settings()).handsOff ?? [];
    if (!handsOff.length) return;
    const statusOf = new Map(tickets.map((ticket) => [ticket.key.toUpperCase(), ticket.status]));
    const ended: string[] = [];
    for (const key of handsOff) {
      const status = statusOf.get(key.toUpperCase()) ?? (this.deps.statusNow ? await this.deps.statusNow(key).catch(() => null) : null);
      if (isClosed(status)) ended.push(key);
    }
    if (!ended.length) return;
    await this.deps.dropHandsOff(ended);
    await this.record('Duet flow', `Ended hands-off ${ended.join(', ')}`, 'past UAT CHECK');
  }

  private async pruneClosedPlan(tickets: BoardTicket[]): Promise<void> {
    const closed = new Set(tickets.filter((ticket) => isClosed(ticket.status)).map((ticket) => ticket.key));
    if (!closed.size) return;
    const today = this.today();
    const items = await this.deps.store.planItems(this.developer, today);
    const stale = items.filter((item) => !item.removed && !item.locked && item.state !== 'done' && item.kind !== 'Follow-up' && item.ticketKey && closed.has(item.ticketKey));
    if (!stale.length) return;
    const applied = applyPlanOps(items, stale.map((item) => ({ op: 'remove' as const, id: item.id })), 'duet', () => this.deps.newId());
    await this.deps.store.savePlan(this.developer, today, applied.items);
  }

  private async buildSettled(did: string): Promise<boolean> {
    return (await this.recent(did, wibMidnight(this.deps.now()))).some((row) => BUILD_SETTLED.test(row.result));
  }

  /** D2: UAT TESTED with the UAT QA passed moves to Ready for Production through the status gate. */
  private async moveRfp(tickets: BoardTicket[], rows: string[][]): Promise<void> {
    for (const ticket of tickets.filter(uatPassed)) {
      if (await this.ranToday(statusDid(ticket.key, 'Ready for Production'))) continue;
      const signal = `rfp:${ticket.key}:${this.today()}`;
      if (await this.deps.bus.has(signal)) continue;
      const state = await this.runOp({ type: 'status', ticketKey: ticket.key, target: 'Ready for Production' }, 'duet');
      await this.deps.bus.emit({ source: 'Duet', kind: 'duet.rfp', ticketKey: ticket.key, summary: `${ticket.key}: tried Ready for Production (${state})`, dedupKey: signal, payload: { quiet: true } });
      rows.push([ticket.key, 'Pindah Ready for Production (QA UAT pass)', state]);
    }
  }

  /**
   * D4: a UAT CHECK ticket labelled QA-ESCALATED by the UAT QA gets a proof run of its TCs. A LOLOS proof, or one with no
   * failed TC whose blocked TCs all name a non-code cause, continues the flow with a Jira comment for the UAT QA; anything
   * else asks the owner once, with the evidence.
   */
  private async proveEscalated(tickets: BoardTicket[], rows: string[][]): Promise<void> {
    const now = this.deps.now();
    const handsOff = new Set(((await this.deps.settings()).handsOff ?? []).map((key) => key.toUpperCase()));
    for (const ticket of tickets.filter((item) => isUatCheck(item.status) && item.labels.includes(QA_ESCALATED) && !handsOff.has(item.key.toUpperCase()))) {
      const did = `Queued proof ${ticket.key}`;
      const queued = (await this.recent(did, new Date(now.getTime() - PROOF_TTL_MS))).filter((row) => LIVE_STATES.has(row.result.split(':')[0]));
      if (!queued.length) {
        const brake = (await this.deps.settings()).retryBrake !== false ? retryBrakeReason(this.deps.finishedRuns?.(ticket.key, 2) ?? []) : null;
        if (brake) {
          const signal = `retry-brake:${ticket.key}:${this.today()}`;
          if (!(await this.deps.bus.has(signal))) {
            await this.deps.bus.emit({ source: 'Duet', kind: 'duet.retry-brake', ticketKey: ticket.key, summary: `${ticket.key}: no QA rerun, ${brake}`, dedupKey: signal, payload: { quiet: true } });
            rows.push([ticket.key, `Retry brake: tidak QA ulang, ${brake}`, 'held']);
          }
          continue;
        }
        const result = await this.enqueue({ kind: 'qa', ticketKey: ticket.key, payload: { prs: [], proof: true, escalated: true }, dedupKey: `proof:${ticket.key}:${this.today()}`, planItemId: null, reason: 'Duet flow: prove the QA-ESCALATED TCs' });
        await this.record('Duet flow', did, result.reason ? `${result.state}: ${result.reason}` : result.state, ticket.key, result.jobId);
        rows.push([ticket.key, 'Buktikan TC escalated (QA ulang)', result.state]);
        continue;
      }
      const run = this.deps.latestRun?.(ticket.key) ?? null;
      const started = Date.parse(run?.startedAt ?? '');
      if (!run || run.state !== 'done' || !Number.isFinite(started) || started < queued[0].at.getTime()) continue;
      const signal = `escalated:${ticket.key}:${run.runId}`;
      if (await this.deps.bus.has(signal)) continue;
      const counts = `${run.passed}/${run.failed}/${run.blocked}`;
      await this.deps.bus.emit({ source: 'Duet', kind: 'duet.escalated-proof', ticketKey: ticket.key, summary: `Proof run ${run.runId} of ${ticket.key}: ${run.verdict ?? run.state} ${counts}`, dedupKey: signal, payload: { quiet: true } });
      if (run.verdict === 'LOLOS') {
        const autoRfp = (await this.deps.settings()).autoRfpAfterProof !== false;
        const tail = autoRfp ? 'lolos QA lokal setelah merge, dipindah ke Ready for Production.' : 'mohon dites ulang.';
        const state = await this.runOp({ type: 'jira-comment', ticketKey: ticket.key, text: `QA-ESCALATED dibuktikan ulang di lokal: LOLOS ${counts} (passed/failed/blocked). Penyebabnya lingkungan, bukan kode; ${tail}`, evidence: run.runId }, 'duet');
        rows.push([ticket.key, `Bukti LOLOS ${counts}, lanjut (komentar Jira)`, state]);
        if (autoRfp && LIVE_STATES.has(state)) {
          const moved = await this.runOp({ type: 'status', ticketKey: ticket.key, target: 'Ready for Production' }, 'duet');
          rows.push([ticket.key, 'Pindah Ready for Production (bukti LOLOS)', moved]);
        }
        continue;
      }
      const causes = nonCodeBlocks(run);
      if (causes) {
        const state = await this.runOp({ type: 'jira-comment', ticketKey: ticket.key, text: `QA-ESCALATED dibuktikan ulang di lokal: ${counts} (passed/failed/blocked), tidak ada yang gagal. Yang blocked bukan bug kode:\n${causes.map((cause) => `- ${cause}`).join('\n')}`, evidence: run.runId }, 'duet');
        rows.push([ticket.key, `Bukti ${counts}: 0 gagal, blocked bukan bug kode (komentar Jira)`, state]);
        continue;
      }
      await this.runOp({ type: 'ask', ticketKey: ticket.key, question: `${ticket.key} QA-ESCALATED: run bukti ${run.runId} ${run.verdict ?? run.state} ${counts} (passed/failed/blocked), tidak bisa gw buktikan lolos. Butuh lo: lanjut atau tahan?`, choices: ['Lanjut', 'Tahan'] }, 'duet');
      rows.push([ticket.key, 'Tanya owner (tidak bisa dibuktikan)', 'asked']);
    }
  }

  /** L16: an own PR waiting for approval more than two days gets one follow-up a day in its Discord thread. */
  private async followUpReviews(tickets: BoardTicket[], rows: string[][]): Promise<void> {
    const now = this.deps.now();
    for (const ticket of tickets) {
      const wait = ticket.reviewWait;
      if (!wait?.prs.length || !wait.since || Date.parse(wait.since) > now.getTime() - LATE_WAIT_MS) continue;
      const signal = `followup:${ticket.key}:${this.today()}`;
      if (await this.deps.bus.has(signal)) continue;
      const days = daysSince(wait.since, now);
      const state = await this.runOp({ type: 'discord-post', ticketKey: ticket.key, text: `Izin follow-up review ${wait.prs.join(' ')}, sudah ${days} hari nunggu approve. Terima kasih.`, users: [] }, 'duet');
      await this.deps.bus.emit({ source: 'Duet', kind: 'duet.follow-up', ticketKey: ticket.key, summary: `Followed up ${ticket.key}: waiting ${days} days for approval`, dedupKey: signal, payload: { quiet: true } });
      rows.push([ticket.key, `Follow-up review di Discord (sudah ${days} hari)`, state]);
    }
  }

  /** The progress of the developer's sprint, every ticket with a row. */
  async progress(): Promise<(Progress & { sprint: string | null; deadline: string | null }) | null> {
    const board = await this.readBoard();
    return board ? { ...progressOf(board.tickets), sprint: board.sprint, deadline: board.deadline } : null;
  }

  private async recent(did: string, since?: Date) {
    return this.deps.store.actionsDid(this.developer, did, since).catch(() => []);
  }

  async overrideApprovals(input: { ticketKey: string; prUrl: string; prNumber: number; reason: string; overrideSha: string }): Promise<{ ok: boolean; reason: string }> {
    const key = input.ticketKey.toUpperCase();
    const settings = await this.deps.settings();
    if (settings.ownerOverride !== true) throw new OrchestratorInputError('The owner override is switched off in Settings > Duet');
    if (!input.reason.trim()) throw new OrchestratorInputError('A reason is required');
    if ((settings.handsOff ?? []).includes(key)) throw new OrchestratorInputError(`${key} is hands-off`);
    if (!(await this.deps.myKeys()).has(key)) throw new OrchestratorInputError(`${key} is not one of your tickets`);
    const reason = maskSecrets(input.reason.trim()).slice(0, 300);
    const now = this.deps.now();
    const held = await this.deps.crossCheck?.({ type: 'merge', ticketKey: key, prs: [input.prUrl], overrideSha: input.overrideSha });
    if (held) {
      await this.record('Owner override', `Held the override merge of ${key} #${input.prNumber}`, `cross-check: ${held}`, key);
      return { ok: false, reason: `cross-check: ${held}` };
    }
    const result = await this.enqueue({
      kind: 'merge', ticketKey: key, payload: { prs: [input.prUrl], dependsOn: [], approvedBy: 'developer', approvedAt: now.toISOString(), override: 'approvals', overrideBy: 'owner-button', overrideReason: reason, overrideSha: input.overrideSha }, reason: 'Owner override of the approval count',
    });
    if (result.state === 'dry-run') {
      await this.wouldDo('Owner override', `merge ${key} #${input.prNumber} without the approval count`, key);
      return { ok: true, reason: `dry-run: ${result.reason ?? 'nothing queued'}` };
    }
    await this.record('Owner override', `Merge ${key} #${input.prNumber} without the approval count (approvedBy developer): ${reason}`, result.reason ? `${result.state}: ${result.reason}` : result.state, key, result.jobId);
    const told = this.deps.announce ? await this.deps.announce(key, `The owner queued a merge of #${input.prNumber} with the approval override. Reason: ${reason}`).catch((error: unknown) => ({ ok: false, result: error instanceof Error ? error.message : 'failed' })) : { ok: false, result: 'no announcement path' };
    if (!told.ok) await this.record('Owner override', `The Discord announcement of ${key} #${input.prNumber} was not posted`, told.result, key, result.jobId);
    return { ok: true, reason: result.reason ? `${result.state}: ${result.reason}` : result.state };
  }

  async runOp(op: DuetOp, by: 'duet' | 'developer', extra: Record<string, unknown> = {}): Promise<string> {
    const saw = by === 'duet' ? 'Duet asked' : 'Developer answered';
    const now = this.deps.now();
    const ticket = 'ticketKey' in op ? op.ticketKey : null;
    const refuse = async (why: string) => {
      this.lastRefusal = why;
      await this.record(saw, `Refused ${op.type}${ticket ? ` ${ticket}` : ''}`, why, ticket);
      return 'refused';
    };
    const queue = async (kind: string, ticketKey: string | null, payload: Record<string, unknown>, dedupKey: string | null = null, did = `Queued ${kind}${ticketKey ? ` ${ticketKey}` : ''}`, undo: UndoSpec | null = null) => {
      const result = await this.enqueue({ kind, ticketKey, payload, dedupKey, planItemId: null, reason: saw });
      const happens = !!result.jobId && LIVE_STATES.has(result.state) && result.state !== 'held';
      const inverse = !happens ? null : undo ?? (result.state !== 'done' && CANCELLABLE.has(kind) && result.jobId ? { kind: 'cancel' as const, jobId: result.jobId } : null);
      await this.record(saw, did, result.reason ? `${result.state}: ${result.reason}` : result.state, ticketKey, result.jobId, inverse);
      this.lastJobId = result.jobId;
      if (result.state === 'held' || result.state === 'failed') this.lastRefusal = result.reason ?? null;
      return result.state;
    };
    if (by === 'duet' && (OVERRIDE_FIELDS.some((field) => field in op) || OVERRIDE_FIELDS.some((field) => field in extra))) return refuse('an op never carries an override: only the owner button in DOCK sets one');
    if (extra.override === 'approvals') return refuse('the approval override is set by the owner button only');
    if (OWN_TICKET.has(op.type) && ticket && ((await this.deps.settings()).handsOff ?? []).includes(ticket.toUpperCase())) return refuse(`${ticket} is hands-off: the developer keeps it and Duet does nothing on it`);
    if (OWN_TICKET.has(op.type) && ticket && !(await this.deps.myKeys()).has(ticket.toUpperCase())) return refuse(`${ticket} is not one of your tickets`);
    switch (op.type) {
      case 'merge': {
        if (by === 'duet' && (await this.deps.conductor.limits()).askBeforeMerge) {
          await this.askMerge(op);
          return 'asked';
        }
        const held = await this.deps.crossCheck?.({ type: 'merge', ticketKey: op.ticketKey, prs: op.prs });
        if (held) return refuse(`cross-check: ${held}`);
        const result = await this.enqueue({ kind: 'merge', ticketKey: op.ticketKey, payload: { prs: op.prs, dependsOn: op.dependsOn, ...extra }, reason: saw });
        await this.record(saw, `Queued merge ${op.ticketKey}`, result.reason ? `${result.state}: ${result.reason}` : result.state, op.ticketKey, result.jobId);
        if (result.state === 'held' && /^impact [A-Z]/.test(result.reason ?? '') && extra.override !== 'impact') {
          await this.say(`Merge ${op.ticketKey} held: ${result.reason}. Run the checks of the hit tickets first, or merge anyway.`, 'need-you', [
            { id: 'merge-anyway', label: `Anyway: ${mergeLabel(op)}`, primary: false, op },
            { id: 'later', label: 'Later', primary: true },
          ], op.ticketKey, 'impact');
        }
        return result.state;
      }
      case 'task': {
        const bug = by === 'duet' && extra.specFix !== true ? this.bugs.get(op.ticketKey.toUpperCase()) : undefined;
        if (bug) {
          const triage = this.triaged.get(bug.signal) ?? await this.triage(bug);
          if (!triage) return refuse(`${op.ticketKey}: ${bug.why} is not triaged yet; only a code bug opens a session on it`);
          if (triage.cause !== 'code-bug') return refuse(`${op.ticketKey}: triage says ${triage.cause} (${triage.evidence}); only a code bug opens a session on it`);
        }
        if (counted(await this.recent(`Queued task ${op.ticketKey}`, new Date(now.getTime() - TASK_COOLDOWN_MS)))) {
          return refuse(`a task for ${op.ticketKey} was queued less than ${TASK_COOLDOWN_MS / 60_000} minutes ago`);
        }
        const status = this.deps.statusNow ? await this.deps.statusNow(op.ticketKey).catch(() => null) : null;
        const prompt = op.fix || squash(status) === 'uatbugimprovement' ? `${op.prompt}\n\n${FIX_PROOF}` : op.prompt;
        const state = await queue('task', op.ticketKey, { prompt, fix: op.fix });
        if (op.fix && LIVE_STATES.has(state)) await this.moveTicketUp(op.ticketKey);
        if (LIVE_STATES.has(state) && state !== 'held') await this.startProgress(saw, op.ticketKey);
        return state;
      }
      case 'qa': {
        if (by === 'duet' && this.deps.statusNow) {
          const status = await this.deps.statusNow(op.ticketKey).catch(() => null);
          if (FINISHED_STATUSES.has(squash(status))) return refuse(`${op.ticketKey} is ${status}: a finished ticket gets no local QA`);
        }
        if (op.first && (await this.deps.settings()).qaPriority !== false && this.deps.conductor.prioritizeQa && (await this.dryRun())) return this.wouldDo(saw, `move QA ${op.ticketKey} first`, op.ticketKey);
        if (op.first && (await this.deps.settings()).qaPriority !== false && (await this.deps.conductor.prioritizeQa?.(op.ticketKey))) {
          await this.record(saw, `Moved QA ${op.ticketKey} first`, 'queued', op.ticketKey);
          return 'queued';
        }
        return queue('qa', op.ticketKey, { prs: op.prs, ...(op.first && (await this.deps.settings()).qaPriority !== false ? { first: true } : {}) });
      }
      case 'stop': {
        if ((await this.deps.settings()).stopOps === false) return refuse('stop ops are off in Settings > Duet');
        if (!this.deps.stopWork) return refuse('this DOCK cannot stop sessions');
        if (await this.dryRun()) return this.wouldDo(saw, `stop ${op.what} ${op.ticketKey}`, op.ticketKey);
        const stopped = await this.deps.stopWork(op.ticketKey, op.what);
        if (!stopped.ok) return refuse(stopped.reason);
        await this.record(saw, `Stopped ${op.what} ${op.ticketKey}`, stopped.reason, op.ticketKey);
        return 'done';
      }
      case 'clear-qa-labels': {
        if ((await this.deps.settings()).clearQaLabels === false) return refuse('clear-qa-labels is off in Settings > Duet');
        if (!this.deps.clearQaLabels) return refuse('this DOCK cannot clear labels');
        if (await this.dryRun()) return this.wouldDo(saw, `clear QA labels ${op.ticketKey}`, op.ticketKey);
        const cleared = await this.deps.clearQaLabels(op.ticketKey);
        if (!cleared.ok) return refuse(cleared.reason);
        await this.record(saw, `Cleared QA labels ${op.ticketKey}`, cleared.reason, op.ticketKey, null, cleared.labels?.length ? { kind: 'labels', ticketKey: op.ticketKey, add: cleared.labels } : null);
        return 'done';
      }
      case 'qa-note': {
        if (!this.deps.qaNote) return refuse('this DOCK cannot message QA sessions');
        if (counted(await this.recent(`Sent a note to QA ${op.ticketKey}`, new Date(now.getTime() - TASK_COOLDOWN_MS)))) return refuse(`a note went to the QA session of ${op.ticketKey} less than ${TASK_COOLDOWN_MS / 60_000} minutes ago`);
        if (await this.dryRun()) return this.wouldDo(saw, `send a note to QA ${op.ticketKey}`, op.ticketKey);
        const sent = await this.deps.qaNote(op.ticketKey, op.text);
        if (!sent.ok) return refuse(sent.reason);
        await this.record(saw, `Sent a note to QA ${op.ticketKey}`, sent.reason, op.ticketKey);
        return 'done';
      }
      case 'shell': {
        if (!(await this.deps.settings()).shellOps) return refuse('shell ops are off in Settings > Duet');
        if (!this.deps.shell) return refuse('this DOCK has no shell ops');
        if (counted(await this.recent('Shell attempt', new Date(now.getTime() - 3600_000))) >= MAX_SHELL_PER_HOUR) return refuse(`${MAX_SHELL_PER_HOUR} shell commands in the last hour already`);
        if (await this.dryRun()) return this.wouldDo(saw, `run shell ${op.cmd.slice(0, 120)}`, null);
        await this.record(saw, 'Shell attempt', op.cmd.slice(0, 120));
        const out = await this.deps.shell(op.cmd);
        if (!out.ok) return refuse(maskSecrets(out.text).slice(0, 300));
        const shown = maskSecrets(out.text).slice(0, 300);
        await this.record(saw, 'Ran shell', `${op.cmd.slice(0, 120)}: ok ${shown}`);
        await this.deps.bus.emit({ source: 'Duet', kind: 'duet.shell', summary: `shell ${op.cmd.slice(0, 120)}: ok ${shown}`, dedupKey: `shell:${this.deps.newId()}`, payload: { quiet: true } });
        return 'done';
      }
      case 'status': {
        if (op.target === 'UAT MERGED') {
          const labels = this.deps.labels ? await this.deps.labels(op.ticketKey).catch(() => null) : null;
          if (!labels) return refuse(`the labels of ${op.ticketKey} could not be read: a move back to UAT MERGED needs them`);
          if (labels.includes(QA_WAIT_DEPENDENCY)) return refuse(`${op.ticketKey} has ${QA_WAIT_DEPENDENCY}: it stays in UAT CHECK; push the ticket it waits on instead`);
        }
        const held = await this.deps.crossCheck?.({ type: 'status', ticketKey: op.ticketKey, target: op.target });
        if (held) return refuse(`cross-check: ${held}`);
        const before = this.deps.statusNow ? await this.deps.statusNow(op.ticketKey).catch(() => null) : null;
        return queue('status', op.ticketKey, { target: op.target }, null, statusDid(op.ticketKey, op.target), statusUndo(op.ticketKey, before, op.target));
      }
      case 'jira-comment': {
        if (counted(await this.recent(`Queued jira-comment ${op.ticketKey}`, wibMidnight(now))) >= MAX_COMMENTS_PER_DAY) {
          return refuse(`${MAX_COMMENTS_PER_DAY} Jira comments on ${op.ticketKey} today already`);
        }
        return queue('jira-comment', op.ticketKey, { ticketKey: op.ticketKey, text: op.text, evidence: op.evidence }, /^\d{8}T\d{6}Z$/.test(op.evidence ?? '') ? `jira-comment:${op.ticketKey}:run:${op.evidence}` : `jira-comment:${op.ticketKey}:${sha1(op.text)}`);
      }
      case 'discord-post':
      case 'ping': {
        if (counted(await this.recent(`Queued discord-post ${op.ticketKey}`, new Date(now.getTime() - 3600_000))) >= MAX_POSTS_PER_HOUR) {
          return refuse(`${MAX_POSTS_PER_HOUR} Discord posts on ${op.ticketKey} in the last hour already`);
        }
        return queue('discord-post', op.ticketKey, { ticketKey: op.ticketKey, text: op.text, users: op.users, ping: op.type === 'ping' }, `discord:${op.ticketKey}:${sha1(op.text)}`);
      }
      case 'guess': {
        const did = `Queued guess ${op.ticketKey} D-${op.n}${by === 'developer' ? ' (developer)' : ''}`;
        const tries = await this.recent(did);
        if (tries.some((row) => LIVE_STATES.has(row.result.split(':')[0]))) return refuse(`D-${op.n} of ${op.ticketKey} is already answered or running`);
        if (by === 'duet' && counted(tries) >= MAX_GUESS_TRIES) return refuse(`D-${op.n} of ${op.ticketKey} failed ${MAX_GUESS_TRIES} times: ask the developer`);
        const approved = by === 'developer' ? { approvedBy: 'developer' } : {};
        return queue('guess', op.ticketKey, { ticketKey: op.ticketKey, n: op.n, answer: op.answer, text: op.text, quote: op.quote, ...approved }, `guess:${op.ticketKey}:${op.n}:${tries.length + 1}${by === 'developer' ? ':developer' : ''}`, did);
      }
      case 'remind': {
        if (by === 'duet' && (this.remindAskedAt === null || now.getTime() - this.remindAskedAt > REMIND_ASK_MS)) return refuse('Duet sets a reminder only when the developer asked for one');
        const dueAt = op.at.startsWith('+') ? new Date(now.getTime() + Number(op.at.slice(1)) * 60_000) : new Date(op.at);
        if (Number.isNaN(dueAt.getTime()) || dueAt.getTime() <= now.getTime()) return refuse('the reminder time is in the past');
        if ((await this.deps.store.openReminders(this.developer, now)) >= MAX_REMINDERS) return refuse(`${MAX_REMINDERS} reminders are open already`);
        if (await this.dryRun()) return this.wouldDo(saw, `set a reminder: ${op.text.slice(0, 80)}`, op.ticketKey);
        await this.deps.bus.emit({ source: 'Duet', kind: 'duet.remind', ticketKey: op.ticketKey, summary: `Reminder: ${op.text}`, dedupKey: `remind:${this.deps.newId()}`, dueAt });
        await this.armReminder();
        return 'reminder set';
      }
      case 'ask': {
        if (asksWorkOrder(op)) return refuse('the work order is Duet\'s to decide: fill free slots in plan order instead of asking');
        if (await this.dryRun()) return this.wouldDo(saw, `ask: ${op.question.slice(0, 80)}`, op.ticketKey);
        const decision = await this.deps.store.addDecision(this.developer, op.ticketKey, op.question, op.choices);
        const asked = await this.say(op.question, 'need-you', op.choices.map((choice, index) => ({ id: `choice-${index + 1}`, label: choice.slice(0, 40), primary: index === 0, decisionId: decision.id })), op.ticketKey, null, null, { reason: op.reason, gated: true });
        if (op.ticketKey) {
          this.openAsks.set(op.ticketKey, asked.id);
          this.persist(op.ticketKey, 'open-ask', op.ticketKey, asked.id);
        }
        return 'asked';
      }
      case 'for-lead': {
        if (await this.dryRun()) return this.wouldDo(saw, `hand ${op.url} to the DOCK lead`, op.ticketKey);
        if (this.deps.reviewNow) {
          if (counted(await this.recent(`Started the review of ${op.url}`, new Date(now.getTime() - TASK_COOLDOWN_MS)))) return refuse(`the review of ${op.url} was started less than ${TASK_COOLDOWN_MS / 60_000} minutes ago`);
          const why = await this.deps.reviewNow(op.url);
          if (why) return refuse(`the review of ${op.url} did not start: ${why}`);
          await this.record(saw, `Started the review of ${op.url}`, 'review started');
          return 'review started';
        }
        await this.deps.bus.emit({ source: 'Duet', kind: 'lead.review', ticketKey: op.ticketKey, summary: op.text || `Review ${op.url}`, dedupKey: `for-lead:${op.url}`, payload: { url: op.url }, forLead: true });
        await this.record(saw, `Handed ${op.url} to the DOCK lead`, 'queued for the lead');
        return 'for lead';
      }
      case 'propose-fix': {
        if ((await this.deps.settings()).proposeFix === false) return refuse('propose-fix is off in Settings > Duet');
        if (!this.deps.proposeFix) return refuse('this DOCK has no blackboard to write a proposal to');
        if ((await this.recent('Wrote fix proposal', wibMidnight(now))).length >= MAX_PROPOSALS_PER_DAY) return refuse(`${MAX_PROPOSALS_PER_DAY} fix proposals today already`);
        const title = maskSecrets(op.title).replace(/\s+/g, ' ').trim();
        if (await this.dryRun()) return this.wouldDo(saw, `write a fix proposal: ${title.slice(0, 80)}`, null);
        await this.record(saw, 'Wrote fix proposal', `queued: ${title.slice(0, 120)}`);
        try {
          const file = await this.deps.proposeFix({ title, problem: op.problem, evidence: op.evidence, suggestion: op.suggestion }, now);
          await this.record(saw, 'Saved fix proposal', `${title.slice(0, 120)}: ${file}`);
        } catch (error) {
          return refuse(`the proposal could not be written: ${maskSecrets(error instanceof Error ? error.message : 'failed').slice(0, 200)}`);
        }
        return 'done';
      }
      case 'docs-merge':
        if (by === 'duet') return refuse('DOCK proposes and merges the docs-sync pull requests itself');
        return this.mergeDocs(op.prs, saw);
    }
    return 'refused';
  }

  async undoAction(id: string): Promise<{ ok: boolean; reason: string }> {
    const settings = await this.deps.settings();
    if (settings.undo === false) throw new OrchestratorInputError('Undo is off in Settings > Duet');
    const row = await this.deps.store.action?.(id);
    if (!row || row.developer !== this.developer) throw new OrchestratorInputError('Unknown action');
    const now = this.deps.now();
    const refusal = undoRefusal({ undo: row.undo ?? null, undoneAt: row.undoneAt ?? null, at: row.at }, now);
    if (refusal) throw new OrchestratorInputError(refusal);
    const spec = readUndo(row.undo);
    if (!spec) throw new OrchestratorInputError('This action cannot be undone');
    if (spec.kind === 'cancel' ? spec.jobId !== row.jobId : 'ticketKey' in spec && spec.ticketKey !== row.ticketKey) throw new OrchestratorInputError('Unknown action');
    const key = row.ticketKey ?? ('ticketKey' in spec ? spec.ticketKey : null);
    if (key && spec.kind !== 'status' && (((settings.handsOff ?? []).includes(key.toUpperCase())) || !(await this.deps.myKeys()).has(key.toUpperCase()))) throw new OrchestratorInputError(`${key} is hands-off or not one of your tickets`);
    if (settings.dryRun === true) {
      await this.wouldDo('Developer asked', `undo ${row.did}`, row.ticketKey);
      return { ok: true, reason: 'dry run: nothing changed' };
    }
    if (!(await this.deps.store.claimUndo?.(id, now))) throw new OrchestratorInputError('This action was already undone');
    try {
      const reason = await this.inverse(spec);
      await this.record('Developer asked', `Undid ${row.did.replace(/^Queued /, '')}`, reason, row.ticketKey);
      return { ok: true, reason };
    } catch (error) {
      await this.deps.store.releaseUndo?.(id).catch(() => undefined);
      throw error;
    }
  }

  private async inverse(spec: UndoSpec): Promise<string> {
    switch (spec.kind) {
      case 'cancel': {
        if (!(await this.deps.conductor.cancel?.(spec.jobId).catch(() => false))) throw new OrchestratorInputError('The job could not be stopped: it may have finished already');
        return `stopped job ${spec.jobId}`;
      }
      case 'status': {
        const now = this.deps.statusNow ? await this.deps.statusNow(spec.ticketKey).catch(() => null) : null;
        if (!now) throw new OrchestratorInputError(`The status of ${spec.ticketKey} could not be read: Undo would be blind`);
        if (now.trim().toLowerCase() !== spec.from.toLowerCase()) throw new OrchestratorInputError(`${spec.ticketKey} is in ${now} now, not ${spec.from}: Undo would overwrite a newer move`);
        const state = await this.runOp({ type: 'status', ticketKey: spec.ticketKey, target: spec.target }, 'developer');
        if (state === 'refused') throw new OrchestratorInputError(this.lastRefusal ?? 'The status move was refused');
        if (!LIVE_STATES.has(state) || state === 'held') throw new OrchestratorInputError(`The move back to ${spec.target} was ${state}: nothing changed`);
        return `${state}: moved back to ${spec.target}`;
      }
      case 'labels': {
        if (!this.deps.addLabels) throw new OrchestratorInputError('This DOCK cannot put labels back');
        const [status, labels] = this.deps.statusNow && this.deps.labels ? await Promise.all([this.deps.statusNow(spec.ticketKey), this.deps.labels(spec.ticketKey)]).catch(() => [null, null] as const) : [null, null] as const;
        if (!status || !labels) throw new OrchestratorInputError(`${spec.ticketKey} could not be read: the labels are not put back blind`);
        if (!/^\s*uat\s*check\s*$/i.test(status)) throw new OrchestratorInputError(`${spec.ticketKey} is in ${status} now: the QA labels are not put back`);
        const newer = labels.filter((label) => label.startsWith('QA-'));
        if (newer.length) throw new OrchestratorInputError(`${spec.ticketKey} has ${newer.join(', ')} now: a newer QA result stands`);
        await this.deps.addLabels(spec.ticketKey, spec.add);
        return `put back ${spec.add.join(', ')}`;
      }
      case 'policy': {
        if (!this.deps.disablePolicy) throw new OrchestratorInputError('This DOCK cannot switch a policy off');
        await this.deps.disablePolicy(spec.id);
        return 'policy switched off';
      }
    }
  }

  async askMerge(op: Extract<DuetOp, { type: 'merge' }>, why = '', override: string | null = null): Promise<void> {
    const base = await this.mergeBase(op.prs);
    const links = op.prs.map((url) => `[${(prSide(url) ?? 'PR').toUpperCase()}](${url})`).join(' · ');
    await this.say(`${why}Merge ${op.ticketKey}${base ? ` ke ${base}` : ''}? PR: ${links}`, 'need-you', [
      { id: 'merge', label: mergeLabel(op, base), primary: true, op },
      { id: 'later', label: 'Later', primary: false },
    ], op.ticketKey, override);
  }

  /** Where the pull requests merge into, as one name when they agree; null when GitHub cannot say. */
  private async mergeBase(prs: string[]): Promise<string | null> {
    const read = this.deps.prBase;
    if (!read || !prs.length) return null;
    const bases = await Promise.all(prs.map((url) => read(url).catch(() => null)));
    const known = [...new Set(bases.filter((base): base is string => !!base))];
    return known.length ? known.join(' / ') : null;
  }

  /** A GUESS change Duet found a source for: the developer confirms it before it reaches the ticket. */
  async confirmGuess(op: Extract<DuetOp, { type: 'guess' }>, source: string): Promise<void> {
    const question = `D-${op.n} of ${op.ticketKey}: change to "${op.text ?? ''}"? Source (${source}): "${op.quote.text}"`;
    const decision = await this.deps.store.addDecision(this.developer, op.ticketKey, question, ['Change', 'Keep']);
    await this.say(question, 'need-you', [
      { id: 'choice-1', label: `Change D-${op.n}`, primary: true, op: { ...op, answer: 'change' }, decisionId: decision.id },
      { id: 'choice-2', label: 'Keep as is', primary: false, decisionId: decision.id },
    ], op.ticketKey);
  }

  private async moveTicketUp(key: string): Promise<void> {
    const today = this.today();
    const items = await this.deps.store.planItems(this.developer, today);
    const item = items.find((row) => !row.removed && row.ticketKey === key && row.state !== 'done');
    if (item) await this.deps.store.savePlan(this.developer, today, moveUp(items, item.id));
  }

  /** A REVISION the triage could not place: the developer decides once, with the evidence. */
  private async askFix(bug: BugTicket, op: Extract<DuetOp, { type: 'task' }>, triage: Triage): Promise<void> {
    const question = `${bug.key}: ${bug.why}. Triase belum bisa memastikan bug kode (${triage.evidence}). Buka sesi fix untuk ${bug.key}?`;
    const decision = await this.deps.store.addDecision(this.developer, bug.key, question, ['Open fix session', 'Later']);
    const asked = await this.say(question, 'need-you', [
      { id: 'choice-1', label: 'Open fix session', primary: true, op: { ...op, fix: true }, decisionId: decision.id },
      { id: 'later', label: 'Later', primary: false, decisionId: decision.id },
    ], bug.key);
    this.openAsks.set(bug.key, asked.id);
    this.persist(bug.key, 'open-ask', bug.key, asked.id);
    await this.deps.bus.emit({ source: 'Duet', kind: 'duet.fix-asked', ticketKey: bug.key, summary: `Asked the developer before a fix session for ${bug.key}: ${bug.why}`, dedupKey: `fix-asked:${bug.signal}` });
  }

  /**
   * True only when DOCK's triage of the ticket's latest local REVISION (that run, when a run id is given) says code bug: the gate
   * QA's own fix message passes while the Conductor runs (E5). Not triaged yet is false.
   */
  fixAllowed(key: string, runId: string | null): boolean {
    const signal = runId ? `qa:${runId}` : this.latestRevision.get(key.toUpperCase());
    return !!signal && this.triaged.get(signal)?.cause === 'code-bug';
  }

  /** A local QA run that ended REVISION is triaged right away, before anything may send a fix for it. */
  private async triageRun(event: StoredEvent): Promise<void> {
    let data: { runId?: unknown; verdict?: unknown } | null = null;
    try {
      data = JSON.parse(event.payload ?? 'null');
    } catch {
      data = null;
    }
    if (!event.ticketKey || data?.verdict !== 'REVISION' || typeof data.runId !== 'string') return;
    await this.triage({ key: event.ticketKey, why: `local QA run ${data.runId} is REVISION`, kind: 'Fix', signal: `qa:${data.runId}` });
  }

  /** QA reruns after the spec-fix job's own session finished a turn, not after any session of the ticket. */
  private async rerunAfterSpecFix(event: StoredEvent): Promise<void> {
    await this.ready;
    const key = event.ticketKey;
    const jobId = key ? this.rerunAfterSpec.get(key) : undefined;
    if (!key || !jobId || !this.deps.conductor.jobSession) return;
    let sessionId: unknown = null;
    try {
      sessionId = (JSON.parse(event.payload ?? 'null') as { sessionId?: unknown } | null)?.sessionId ?? null;
    } catch {
      sessionId = null;
    }
    const own = await this.deps.conductor.jobSession(jobId).catch(() => null);
    if (!own || own !== sessionId) return;
    this.rerunAfterSpec.delete(key);
    this.persist(key, 'rerun-spec', key, null);
    await this.runOp({ type: 'qa', ticketKey: key, prs: [] }, 'duet');
  }

  /** Sorts a bug signal into code bug, wrong spec or environment with its evidence (E5); a Jira UAT BUG with nothing to read stays a code bug. */
  async triage(bug: BugTicket): Promise<Triage> {
    await this.ready;
    if (bug.signal.startsWith('qa:')) {
      this.latestRevision.set(bug.key.toUpperCase(), bug.signal);
      this.persist(bug.key.toUpperCase(), 'revision', bug.key.toUpperCase(), bug.signal);
    }
    const known = this.triaged.get(bug.signal);
    if (known) return known;
    const evidence = await this.deps.triageEvidence?.(bug).catch(() => null) ?? null;
    let triage = classifyRevision(evidence ?? {});
    if (triage.cause === 'unknown' && autoFix(bug)) triage = { cause: 'code-bug', evidence: bug.why };
    this.triaged.set(bug.signal, triage);
    this.persist(bug.key.toUpperCase(), 'triage', bug.signal, JSON.stringify({ ...triage, evidence: triage.evidence.slice(0, 600) }));
    void this.deps.dossier?.recordTriage(bug.key, triage).catch(() => undefined);
    return triage;
  }

  /**
   * Triage before any fix (L13): only a code bug opens the fix session by itself (L7); a wrong spec gets a spec-fix session
   * and a QA rerun after it; the environment gets a proof run; an unclear one asks the developer once.
   */
  async handleBugs(bugs: BugTicket[]): Promise<void> {
    this.bugs = new Map(bugs.map((bug) => [bug.key.toUpperCase(), bug]));
    const rows: string[][] = [];
    for (const bug of bugs) {
      const dedupKey = `fix:${bug.signal}`;
      if (await this.deps.bus.has(dedupKey) || await this.deps.bus.has(`fix-asked:${bug.signal}`)) continue;
      let triage = await this.triage(bug);
      const proofSignal = `proof-env:${bug.key}:${this.deps.finishedRuns?.(bug.key, 1)[0]?.commit ?? this.today()}`;
      const proofUsed = triage.cause === 'environment' && await this.deps.bus.has(proofSignal);
      if (proofUsed) {
        triage = { cause: 'unknown', evidence: `${triage.evidence}; the proof run on this commit already ran` };
        this.triaged.set(bug.signal, triage);
        this.persist(bug.key.toUpperCase(), 'triage', bug.signal, JSON.stringify({ ...triage, evidence: triage.evidence.slice(0, 600) }));
      }
      const op = { type: 'task' as const, ticketKey: bug.key, prompt: `${fixPrompt(bug)} Triage evidence: ${triage.evidence}`, fix: true };
      await this.record(bug.why, `Triaged ${bug.key}: ${triage.cause}`, triage.evidence, bug.key);
      if (triage.cause === 'unknown') {
        await this.askFix(bug, op, triage);
        continue;
      }
      if (triage.cause === 'spec-wrong') {
        this.lastJobId = null;
        const state = await this.runOp({ type: 'task', ticketKey: bug.key, prompt: `Spec fix ${bug.key}: ${triage.evidence}. Change only the local QA spec so it follows the AC (no product code), then report with the usual checkpoint.`, fix: false }, 'duet', { specFix: true });
        if (!LIVE_STATES.has(state)) continue;
        if (this.lastJobId) {
          this.rerunAfterSpec.set(bug.key, this.lastJobId);
          this.persist(bug.key, 'rerun-spec', bug.key, this.lastJobId);
        }
        await this.deps.bus.emit({ source: 'Duet', kind: 'duet.spec-fix', ticketKey: bug.key, summary: `Spec fix for ${bug.key}: ${triage.evidence}`, dedupKey, payload: { quiet: true } });
        rows.push([bug.key, 'spec salah', triage.evidence, 'Perbaiki spec, lalu QA ulang']);
        continue;
      }
      if (triage.cause === 'stale') {
        const brake = (await this.deps.settings()).retryBrake !== false ? retryBrakeReason(this.deps.finishedRuns?.(bug.key, 2) ?? []) : null;
        if (brake) {
          const signal = `retry-brake:${bug.key}:${this.today()}`;
          if (!(await this.deps.bus.has(signal))) {
            await this.deps.bus.emit({ source: 'Duet', kind: 'duet.retry-brake', ticketKey: bug.key, summary: `${bug.key}: no QA rerun, ${brake}`, dedupKey: signal, payload: { quiet: true } });
            rows.push([bug.key, 'basi', triage.evidence, `Retry brake: tidak QA ulang, ${brake}`]);
          }
          continue;
        }
        const result = await this.enqueue({ kind: 'qa', ticketKey: bug.key, payload: { prs: [], rerun: true }, dedupKey: `stale:${bug.signal}`, planItemId: null, reason: 'Duet triage: the QA run is stale, rerun on current develop' });
        await this.record('Duet triage', `Queued QA rerun ${bug.key}`, result.reason ? `${result.state}: ${result.reason}` : result.state, bug.key, result.jobId);
        if (!LIVE_STATES.has(result.state)) continue;
        await this.deps.bus.emit({ source: 'Duet', kind: 'duet.stale-rerun', ticketKey: bug.key, summary: `QA rerun for ${bug.key}: ${triage.evidence}`, dedupKey, payload: { quiet: true } });
        rows.push([bug.key, 'basi', triage.evidence, 'QA ulang di develop terbaru']);
        continue;
      }
      if (triage.cause === 'environment') {
        const result = await this.enqueue({ kind: 'qa', ticketKey: bug.key, payload: { prs: [], proof: true }, dedupKey: `proof:${bug.signal}`, planItemId: null, reason: 'Duet triage: prove an environment cause' });
        await this.record('Duet triage', `Queued proof ${bug.key}`, result.reason ? `${result.state}: ${result.reason}` : result.state, bug.key, result.jobId);
        if (!LIVE_STATES.has(result.state)) continue;
        await this.deps.bus.emit({ source: 'Duet', kind: 'duet.proof', ticketKey: bug.key, summary: `Proof run for ${bug.key}: ${triage.evidence}`, dedupKey, payload: { quiet: true } });
        await this.deps.bus.emit({ source: 'Duet', kind: 'duet.proof', ticketKey: bug.key, summary: `Proof cap for ${bug.key}: one proof run per tested commit`, dedupKey: proofSignal, payload: { quiet: true } });
        rows.push([bug.key, 'lingkungan', triage.evidence, 'QA bukti ulang']);
        continue;
      }
      const viaUatFlow = autoFix(bug) && (await this.deps.uatFixFlow?.().catch(() => false)) === true;
      const viaQaAuto = !viaUatFlow && bug.signal.startsWith('qa:') && (await this.deps.qaAutoFix?.(bug.key).catch(() => false)) === true;
      const state = viaUatFlow || viaQaAuto ? 'queued' : await this.runOp(op, 'duet');
      if (!LIVE_STATES.has(state)) continue;
      if (viaUatFlow) await this.record('Jira UAT BUG', `Left ${bug.key} to the UAT-bug fix flow`, 'it sends the QA comment to the Task session', bug.key);
      if (viaQaAuto) await this.record('Local QA REVISION', `Left ${bug.key} to the local QA fix round`, 'it sends the failed TCs to the Task session now that triage said code bug', bug.key);
      await this.deps.bus.emit({ source: 'Duet', kind: 'duet.fix-opened', ticketKey: bug.key, summary: viaUatFlow ? `The UAT-bug fix flow handles ${bug.key}: ${bug.why}` : viaQaAuto ? `The local QA fix round handles ${bug.key}: ${bug.why}` : `Opened a fix session for ${bug.key}: ${bug.why}`, dedupKey });
      rows.push([bug.key, 'bug kode', triage.evidence, viaUatFlow ? 'Alur fix UAT jalan' : viaQaAuto ? 'Ronde fix QA lokal jalan' : 'Sesi fix dibuka']);
      const today = this.today();
      const applied = applyPlanOps(await this.deps.store.planItems(this.developer, today), [{ op: 'upsert', id: null, ticketKey: bug.key, kind: bug.kind, title: `Fix ${bug.key}`, why: bug.why, weight: 'heavy', state: 'queued', after: null, gate: null, mergeOrder: null, mergeText: null }], 'duet', () => this.deps.newId());
      const row = applied.items.find((item) => !item.removed && item.ticketKey === bug.key && item.kind === bug.kind);
      await this.deps.store.savePlan(this.developer, today, row ? moveUp(applied.items, row.id) : applied.items);
    }
    if (rows.length) await this.say('Triase REVISION, sudah gw tindak lanjuti:', 'info', [], null, null, { columns: ['Tiket', 'Triase', 'Bukti', 'Langkah'], rows: rows.slice(0, 20) });
  }

  /**
   * The UAT MERGED tickets, act-then-report (L3): a ready one moves to UAT CHECK (the status gate is checked again when the job
   * runs, E1, and drops the QA-* labels), a stale one gets a QA rerun; one table reports it with Undo per move. It runs again
   * only when the set or a run id changes. `act` false (the developer asking in chat) only reports where each ticket stands.
   */
  async proposeUatReady(force = false, act = true): Promise<boolean> {
    if (!this.deps.uatReady || this.proposing) return false;
    this.proposing = true;
    try {
      const session = await this.deps.store.session(this.developer);
      if (!session || session.paused) return false;
      const rows = await this.deps.uatReady(true);
      if (!rows) return false;
      const signature = uatReadySignature(rows);
      if (!force && signature === ((await this.deps.lastUatReady?.()) ?? null)) return false;
      if (!act) {
        if (!rows.length) await this.say('None of your tickets is in UAT MERGED.', 'info');
        else {
          const label = { ready: 'Siap pindah UAT CHECK', rerun: 'Perlu QA ulang dulu', 'not-ready': 'Belum' } as const;
          await this.say('Posisi tiket UAT MERGED (cuma laporan; gw gerakkan saat ada kejadian QA atau merge):', 'info', [], null, null, {
            columns: ['Tiket', 'Posisi', 'Alasan', 'Status'],
            rows: rows.slice(0, 20).map((row) => [row.key, label[row.kind], row.why, row.kind === 'not-ready' ? 'waiting' : 'queued']),
          });
        }
        return true;
      }
      await this.deps.saveUatReady?.(signature);
      if (!rows.length) {
        if (force) await this.say('None of your tickets is in UAT MERGED.', 'info');
        return false;
      }
      const table: string[][] = [];
      const undo: DuetSayAction[] = [];
      for (const row of rows) {
        if (row.kind === 'not-ready') {
          table.push([row.key, 'Belum', row.why, 'waiting']);
          continue;
        }
        this.lastJobId = null;
        const op: DuetOp = row.kind === 'ready' ? { type: 'status', ticketKey: row.key, target: 'UAT CHECK' } : { type: 'qa', ticketKey: row.key, prs: [] };
        const state = await this.runOp(op, 'duet');
        table.push([row.key, row.kind === 'ready' ? 'Pindah UAT CHECK, hapus label QA-*' : 'Ulang QA lokal', row.why, state]);
        const action = this.undoFor(op, state, this.lastJobId, undo.length);
        if (action && undo.length < 4) undo.push(action);
      }
      const acted = rows.filter((row) => row.kind !== 'not-ready').length;
      await this.say(acted ? 'Yang gw jalanin (UAT MERGED):' : 'Tiket UAT MERGED, belum ada yang siap:', 'info', undo, null, null, { columns: ['Tiket', 'Aksi', 'Alasan', 'Status'], rows: table.slice(0, 20) });
      const count = (kind: UatReadyRow['kind']) => rows.filter((row) => row.kind === kind).length;
      await this.record('UAT MERGED tickets', 'Moved ready tickets and reran stale QA', `${count('ready')} ready, ${count('rerun')} rerun QA, ${count('not-ready')} not ready`);
      return true;
    } finally {
      this.proposing = false;
    }
  }

  /**
   * The open docs-sync pull requests that ask the developer's review: merged right away when "Merge docs-sync PRs without
   * asking" is on, else one need-you message with DOCK's Merge all and Later buttons. Nothing happens again until the set changes.
   */
  async proposeDocsSync(): Promise<boolean> {
    if (!this.deps.docsSync || this.docsProposing) return false;
    this.docsProposing = true;
    try {
      const session = await this.deps.store.session(this.developer);
      if (!session || session.paused) return false;
      const prs = await this.deps.docsSync(false);
      if (!prs) return false;
      const signature = [...prs].sort().join('|');
      if (signature === ((await this.deps.lastDocsSync?.()) ?? null)) return false;
      await this.deps.saveDocsSync?.(signature);
      if (!prs.length) return false;
      if ((await this.deps.settings()).mergeDocsSync) {
        await this.mergeDocs(prs, 'Docs-sync PRs');
        return true;
      }
      const names = prs.map((url) => `${(prSide(url) ?? parsePull(url)?.repo ?? 'PR').toUpperCase()} #${pullNumber(url)}`);
      await this.say(`${prs.length} docs-sync PR${prs.length === 1 ? '' : 's'} can be merged: ${names.join(', ')}`, 'need-you', [
        { id: 'docs-merge-all', label: 'Merge all docs PRs', primary: true, op: { type: 'docs-merge', prs } },
        { id: 'later', label: 'Later', primary: false },
      ]);
      await this.record('Docs-sync PRs', 'Proposed docs-sync merges', `${prs.length} asking your review`);
      return true;
    } finally {
      this.docsProposing = false;
    }
  }

  /** Merges docs-sync pull requests one by one through the Conductor's docs-sync gate and reports what merged and what was skipped. */
  private async mergeDocs(prs: string[], saw: string): Promise<string> {
    const merged: string[] = [];
    const skipped: string[] = [];
    for (const url of prs) {
      const pull = parsePull(url);
      const name = pull ? `${pull.repo} #${pull.number}` : url;
      const result = await this.enqueue({ kind: 'docs-merge', ticketKey: null, payload: { pr: url }, dedupKey: `docs-merge:${url}`, planItemId: null, reason: saw });
      if (result.state === 'done') merged.push(name);
      else skipped.push(`${name} (${result.reason ?? result.state})`);
    }
    const summary = `merged ${merged.length}, skipped ${skipped.length}`;
    await this.record(saw, 'Merged docs-sync PRs', `${summary}${skipped.length ? `: ${skipped.join('; ')}` : ''}`);
    await this.say(`Docs-sync PRs ${summary}.${merged.length ? ` Merged ${merged.join(', ')}.` : ''}${skipped.length ? ` Skipped ${skipped.join('; ')}.` : ''}`, 'info');
    return summary;
  }

  async answer(messageId: string, actionId: string): Promise<DuetMessageRow> {
    const message = await this.deps.store.message(messageId);
    if (!message || message.developer !== this.developer) throw new OrchestratorInputError('Unknown Duet message');
    if (message.resolved) throw new OrchestratorInputError('This message is already answered');
    const action = readActions(message.actions).find((item) => item.id === actionId);
    if (!action) throw new OrchestratorInputError('Unknown action');
    if (action.href) throw new OrchestratorInputError('A link action is opened by the page');
    if (action.done) throw new OrchestratorInputError('This button is already done');
    const now = this.deps.now();
    const resolvedText = `${action.label} · ${hhmm(now)}`;
    if (!(await this.deps.store.claimMessage(messageId, resolvedText))) throw new OrchestratorInputError('This message is already answered');
    const ops = action.ops ?? (action.op ? [action.op] : []);
    const single = UAT_SINGLE.test(action.id);
    if (action.id.startsWith('uat-move-') && this.deps.uatReady) {
      const rows = await this.deps.uatReady(true).catch(() => null);
      const stale = rows ? ops.flatMap((op) => {
        if (op.type !== 'status') return [];
        const row = rows.find((item) => item.key === op.ticketKey);
        return row?.kind === 'ready' ? [] : [`${op.ticketKey} ${row ? `is no longer ready: ${row.why}` : 'is no longer in UAT MERGED'}`];
      }) : [];
      if (stale.length) {
        await this.deps.store.releaseMessage(messageId).catch(() => undefined);
        await this.record('Developer answered', `${action.label} on: ${message.text.slice(0, 160)}`, `not run: ${stale.join('; ')}`, ops.length === 1 && 'ticketKey' in ops[0] ? ops[0].ticketKey : null);
        throw new OrchestratorInputError(`${action.label} did not run (${stale.join('; ')}); the message stays open`);
      }
    }
    if (action.undoJob) {
      const stopped = await this.deps.conductor.cancel?.(action.undoJob).catch(() => false);
      if (!stopped) {
        await this.deps.store.releaseMessage(messageId).catch(() => undefined);
        throw new OrchestratorInputError(`${action.label} did not run: the job could not be stopped; the message stays open`);
      }
      await this.record('Developer answered', action.label, `stopped job ${action.undoJob}`);
    }
    if (ops.length) {
      const states: string[] = [];
      for (const op of ops) {
        const extra = op.type === 'merge' ? { approvedBy: 'developer', approvedAt: now.toISOString(), override: message.override === 'impact' ? 'impact' : null } : {};
        try {
          states.push(await this.runOp(op, 'developer', extra));
        } catch (error) {
          states.push(`failed: ${error instanceof Error ? error.message : 'unknown error'}`);
        }
      }
      if (states.every((state) => state === 'refused' || state.startsWith('failed'))) {
        const state = states.join(', ');
        await this.deps.store.releaseMessage(messageId).catch(() => undefined);
        await this.record('Developer answered', `${action.label} on: ${message.text.slice(0, 160)}`, `not run: ${state}`, ops.length === 1 && 'ticketKey' in ops[0] ? ops[0].ticketKey : null);
        throw new OrchestratorInputError(`${action.label} did not run (${state}); the message stays open`);
      }
    } else if (actionId === 'later') {
      await this.deps.bus.emit({ source: 'Duet', kind: 'duet.remind', summary: `Reminder: ${message.text.slice(0, 200)}`, dedupKey: `remind:${this.deps.newId()}`, dueAt: new Date(now.getTime() + LATER_MS) });
      await this.armReminder();
    }
    if (single) {
      const moved = action.op?.type === 'status' ? action.op.ticketKey : null;
      const kept = readActions(message.actions).flatMap((item): DuetSayAction[] => {
        if (item.id === action.id) return [{ ...item, done: resolvedText }];
        if (item.id !== 'uat-move-all' || !moved) return [item];
        const left = (item.ops ?? []).filter((op) => !('ticketKey' in op && op.ticketKey === moved));
        return left.length > 1 ? [{ ...item, ops: left }] : [];
      });
      if (kept.some((item) => !item.done && !item.href)) await this.deps.store.reopenMessage(messageId, kept);
    }
    if (action.decisionId) await this.deps.store.answerDecision(action.decisionId, action.label, now).catch(() => undefined);
    await this.deps.store.addMessage({ developer: this.developer, role: 'user', text: action.label });
    await this.deps.bus.emit({ source: 'You', kind: 'you.answer', summary: `Developer chose "${action.label}" on: ${message.text.slice(0, 160)}`, dedupKey: single ? `answer:${messageId}:${action.id}` : `answer:${messageId}` });
    return (await this.deps.store.message(messageId)) ?? { ...message, resolved: resolvedText };
  }

  async send(text: string, replyToId: string | null = null): Promise<DuetMessageRow> {
    const body = text.trim();
    if (!body || body.length > 4000) throw new OrchestratorInputError('A message needs between 1 and 4000 characters');
    const target = replyToId ? await this.deps.store.message(replyToId) : null;
    if (replyToId && (!target || target.developer !== this.developer)) throw new OrchestratorInputError('The message you reply to is not in this Duet chat');
    const message = await this.deps.store.addMessage({ developer: this.developer, role: 'user', text: body, ...(target ? { replyToId: target.id } : {}) });
    if (REMIND_ASK.test(body)) this.remindAskedAt = this.deps.now().getTime();
    const quoted = target?.role === 'duet' ? ` (replying to your message: "${oneLine(target.text, MAX_QUOTED)}")` : '';
    await this.deps.bus.emit({ source: 'You', kind: 'you.message', summary: `Developer: ${body.length > MAX_HEARD ? `${body.slice(0, MAX_HEARD)}… (cut, the full message is in the Duet chat)` : body}${quoted}`, dedupKey: `message:${message.id}` });
    if (UAT_READY_ASK.test(body)) void this.proposeUatReady(true, false).catch(() => false);
    return message;
  }
}
