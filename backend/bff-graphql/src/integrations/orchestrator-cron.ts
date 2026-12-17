import type { TicketLink } from './jira';
import type { PushMessage } from './push';
import { ownerIssueNotice, stalledNotice, waitingNotice } from './push-notices';
import { isSettledStatus } from './attention';
import { REVIEW_STATUS } from './broadcast-review';
import { ticketSessionTitle } from './session-titles';
import { inPublishedPlan, publishWait, sprintRevision } from './plan-publish';
import { HOLD_NEW_SPRINT_KEY, readHoldNewSprint } from './ops-rules';
import { lessonsLine, lessonsLines } from './lessons';
import { FLOW_RULE_PREFIX } from './sous-flow';
import { GRADE_HELD_TEXT } from './ticket-grade';
import { withStartDecisions, type StartCheck, type StartDecision } from './duet-start';

export class CronInputError extends Error {}

export const CRON_MODES = ['auto', 'acceptEdits', 'manual'] as const;
export type CronMode = typeof CRON_MODES[number];
/** sous: the session runs the sous skill to a pull request; omc: the older build-ticket prompt that stops before the PR. */
export const CRON_ENGINES = ['sous', 'omc'] as const;
export type CronEngine = typeof CRON_ENGINES[number];

export interface CronSettings {
  enabled: boolean;
  machine: string;
  /** "Agents at once": cron tickets with a running turn, manual chats not counted. */
  parallel: number;
  /** Work window in WIB: new tickets are taken only when workStart <= hour < workEnd, on a work day, inside the active dates. */
  workStart: number;
  workEnd: number;
  /** 1 = Monday ... 7 = Sunday. */
  workDays: number[];
  activeFrom: string | null;
  activeUntil: string | null;
  /** New tickets started per WIB day; the same number caps the tickets parked per day. */
  maxPerDay: number;
  /** Null follows the chat default permission mode in System Settings. */
  mode: CronMode | null;
  /** Epic key → the base branch its tickets open their pull request against. */
  sprint: 'active' | 'any';
  labels: string[];
  todoStatuses: string[];
  inProgressStatus: string;
  model: string | null;
  effort: string | null;
  usageBrakePercent: number;
  weeklyBrakePercent: number;
  engine: CronEngine;
  /** "Mulai kerja setelah plan dipublish": a To Do ticket waits until the sprint plan carrying it is published. */
  waitForPublish: boolean;
  /** "Plan per developer dibikin setelah publish": the Plan-<sprint> session waits for the published plan too. */
  planAfterPublish: boolean;
  /** A session the owner opens by hand on a blocked ticket: `tell` opens it with a "nunggu QRD-x" line, `stop` refuses, `off` does not check. The cron always waits. */
  blockedManual: BlockedManualMode;
  /** A ticket may start stacked on a dependency's branch that is not merged yet (sous only). */
  stackedAllowed: boolean;
  /** While the developer's Duet is on, the fill takes no ticket by itself: tickets start only from Duet's build jobs. */
  duetQueueOnly: boolean;
}

export const BLOCKED_MANUAL_MODES = ['tell', 'stop', 'off'] as const;
export type BlockedManualMode = typeof BLOCKED_MANUAL_MODES[number];

export interface UsageWindow {
  usedPercentage: number;
  resetsAt: string | null;
}

export const DEFAULT_CRON_SETTINGS: CronSettings = {
  enabled: false,
  machine: 'workspace',
  parallel: 2,
  workStart: 9,
  workEnd: 17,
  workDays: [1, 2, 3, 4, 5],
  activeFrom: null,
  activeUntil: null,
  maxPerDay: 6,
  mode: null,
  sprint: 'active',
  labels: [],
  todoStatuses: ['To Do'],
  inProgressStatus: 'In Progress',
  model: null,
  effort: null,
  usageBrakePercent: 70,
  weeklyBrakePercent: 90,
  engine: 'sous',
  waitForPublish: false,
  planAfterPublish: false,
  blockedManual: 'tell',
  stackedAllowed: true,
  duetQueueOnly: true,
};

const CONFIG_KEY = 'orchestratorCronConfig';
const CACHE = 'orchestrator-cron';
const TICK_MS = 60 * 1000;
const WIB_OFFSET_MS = 7 * 3600 * 1000;
const MAX_DEFERRED_LOGGED = 30;
/** The bridge's name for each cron mode. */
const BRIDGE_MODE: Record<CronMode, string> = { auto: 'auto', acceptEdits: 'acceptEdits', manual: 'default' };

export const PARKED_TEXT = 'No acceptance criteria on the ticket. Confirm to start anyway, or fill them in.';
export const START_FAILED_TEXT = 'The cron session ended before the agent answered. Fix the machine, then retry.';
export const PR_GATE_TEXT = "Ready for review: waiting for the owner";
export const MAX_RESUMES = 3;
export const RESUME_GAVE_UP_TEXT = `Stalled again after ${MAX_RESUMES} resumes by the cron. Look at the session and continue it by hand.`;
export const DUET_QUEUE_TEXT = "Duet's queue only: tickets start from Duet's build jobs";

function ownerText(value: unknown): string {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!text || text.length > MAX_OWNER_TEXT) throw new CronInputError(`The text needs between 1 and ${MAX_OWNER_TEXT} characters`);
  return text;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function integer(value: unknown, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || Number(value) < min || Number(value) > max) throw new CronInputError(`${name} must be a whole number from ${min} to ${max}`);
  return Number(value);
}

function words(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw new CronInputError(`${name} must be a list of text`);
  return [...new Set((value as string[]).map((item) => item.trim()).filter(Boolean))];
}

function optionalDate(value: unknown, name: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) throw new CronInputError(`${name} must be a date YYYY-MM-DD`);
  return value;
}

function optionalWord(value: unknown, name: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.length > 80) throw new CronInputError(`${name} must be text`);
  return value.trim();
}

/** The saved config with every missing field filled from the defaults; a wrong value is an error, not a silent default. Keys from v1 are ignored. */
export function parseCronSettings(raw: string | null | undefined): CronSettings {
  if (!raw) return DEFAULT_CRON_SETTINGS;
  let input: unknown;
  try { input = JSON.parse(raw); } catch { throw new CronInputError('The config is not valid JSON'); }
  if (!isRecord(input)) throw new CronInputError('The config must be an object');
  const merged = { ...DEFAULT_CRON_SETTINGS, ...input };
  if (typeof merged.enabled !== 'boolean') throw new CronInputError('enabled must be true or false');
  const machine = typeof merged.machine === 'string' ? merged.machine.trim() : '';
  if (!machine) throw new CronInputError('machine is required');
  const workStart = integer(merged.workStart, 'workStart', 0, 23);
  const workEnd = integer(merged.workEnd, 'workEnd', 1, 24);
  if (workStart >= workEnd) throw new CronInputError('workStart must be before workEnd');
  if (!Array.isArray(merged.workDays) || merged.workDays.length === 0) throw new CronInputError('workDays needs at least one day');
  const workDays = [...new Set(merged.workDays.map((day) => integer(day, 'workDays', 1, 7)))].sort((a, b) => a - b);
  const activeFrom = optionalDate(merged.activeFrom, 'activeFrom');
  const activeUntil = optionalDate(merged.activeUntil, 'activeUntil');
  if (activeFrom && activeUntil && activeFrom > activeUntil) throw new CronInputError('activeFrom must not be after activeUntil');
  if (merged.mode !== null && !CRON_MODES.includes(merged.mode as CronMode)) throw new CronInputError(`mode must be one of ${CRON_MODES.join(', ')}`);
  if (merged.sprint !== 'active' && merged.sprint !== 'any') throw new CronInputError('sprint must be active or any');
  const todoStatuses = words(merged.todoStatuses, 'todoStatuses');
  if (todoStatuses.length === 0) throw new CronInputError('todoStatuses needs at least one status');
  const inProgressStatus = typeof merged.inProgressStatus === 'string' ? merged.inProgressStatus.trim() : '';
  if (!inProgressStatus) throw new CronInputError('inProgressStatus is required');
  if (!CRON_ENGINES.includes(merged.engine as CronEngine)) throw new CronInputError(`engine must be one of ${CRON_ENGINES.join(', ')}`);
  if (typeof merged.waitForPublish !== 'boolean') throw new CronInputError('waitForPublish must be true or false');
  if (typeof merged.planAfterPublish !== 'boolean') throw new CronInputError('planAfterPublish must be true or false');
  if (!BLOCKED_MANUAL_MODES.includes(merged.blockedManual as BlockedManualMode)) throw new CronInputError(`blockedManual must be one of ${BLOCKED_MANUAL_MODES.join(', ')}`);
  if (typeof merged.stackedAllowed !== 'boolean') throw new CronInputError('stackedAllowed must be true or false');
  if (typeof merged.duetQueueOnly !== 'boolean') throw new CronInputError('duetQueueOnly must be true or false');
  return {
    enabled: merged.enabled,
    machine,
    parallel: integer(merged.parallel, 'parallel', 1, 5),
    workStart,
    workEnd,
    workDays,
    activeFrom,
    activeUntil,
    maxPerDay: integer(merged.maxPerDay, 'maxPerDay', 1, 50),
    mode: merged.mode as CronMode | null,
    sprint: merged.sprint,
    labels: words(merged.labels, 'labels'),
    todoStatuses,
    inProgressStatus,
    model: optionalWord(merged.model, 'model'),
    effort: optionalWord(merged.effort, 'effort'),
    usageBrakePercent: integer(merged.usageBrakePercent, 'usageBrakePercent', 0, 100),
    weeklyBrakePercent: integer(merged.weeklyBrakePercent, 'weeklyBrakePercent', 0, 100),
    engine: merged.engine as CronEngine,
    waitForPublish: merged.waitForPublish,
    planAfterPublish: merged.planAfterPublish,
    blockedManual: merged.blockedManual as BlockedManualMode,
    stackedAllowed: merged.stackedAllowed,
    duetQueueOnly: merged.duetQueueOnly,
  };
}

/** A heading "Acceptance criteria" with at least one criterion under it: a line of two words or more. A lone dot or "TBD" is not one. */
export function hasAcceptanceCriteria(description: string | null | undefined): boolean {
  const text = description || '';
  const at = text.search(/acceptance criteria/i);
  if (at < 0) return false;
  return text.slice(at).split('\n').slice(1).some((line) => (line.match(/[\p{L}\p{N}]+/gu) || []).length >= 2);
}

export interface CronTicket { key: string; title: string; description?: string | null; acceptanceCriteria?: string | null; status: string; sprintState?: string | null; labels?: string[]; parentKey?: string | null; sprintName?: string | null; issueType?: string | null; links?: TicketLink[] }

/** The Jira Acceptance Criteria field when it holds a criterion, else an "Acceptance criteria" heading in the description. */
export function ticketHasAcceptanceCriteria(ticket: Pick<CronTicket, 'description' | 'acceptanceCriteria'>): boolean {
  const field = (ticket.acceptanceCriteria || '').split('\n').some((line) => (line.match(/[\p{L}\p{N}]+/gu) || []).length >= 2);
  return field || hasAcceptanceCriteria(ticket.description);
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const ticketNumber = (key: string) => Number(key.split('-')[1]) || 0;

/**
 * A dependency that is not settled can still carry a stacked child: when its Jira status is PR Review, or its ledger
 * names a pull request that is not merged yet.
 */
export function isStackable(status: string, run?: Pick<CronRun, 'prBe' | 'prFe' | 'review'> | null): boolean {
  return sameText(status, REVIEW_STATUS) || Boolean(run && (run.prBe || run.prFe) && run.review !== 'merged');
}

/**
 * The ticket's own "How it starts without waiting:" text, or null. A ticket that says how it starts against fixtures or
 * stubs is not held by its Blocks links: the links still say who merges first, the work does not wait for them.
 */
export function startsWithoutWaiting(description: string | null | undefined): string | null {
  const match = /how it starts without waiting\W*?:\**\s*([^\n]+)/i.exec(description || '');
  const text = match ? match[1].replace(/[*_`]/g, '').trim() : '';
  return text.length >= 10 ? text : null;
}

/** The prompt line of a ticket that starts before the tickets it waits on, from its own "How it starts without waiting" text. */
export const withoutWaitingLine = (waitsOn: string, how: string) =>
  `Starts without waiting on ${waitsOn}, as the ticket says: ${how} Build against the fixtures or stubs it names, keep to the frozen shapes, say so in the PR body, and remove them once the real pieces merge.`;

/** UAT MERGED: the ticket's pull requests merged, into develop or into a feature branch. */
export const isUatMerged = (status: string | null | undefined) => String(status || '').trim().toLowerCase() === 'uat merged';

/** Pull requests of a ticket all merged into develop (docs syncs aside), and at least one. */
export function allMergedToDevelop(pulls: Array<{ title?: string; status?: string; baseBranch?: string }>): boolean {
  const own = pulls.filter((pull) => !/^docs: sync\b/i.test(pull.title ?? ''));
  return own.length > 0 && own.every((pull) => pull.status === 'merged' && /^(develop|development)$/.test(pull.baseBranch ?? ''));
}

export interface DependencyState { blocked: Set<string>; stacked: Map<string, string>; waitsOn: Map<string, string> }
export interface ManualCheck { mode: BlockedManualMode; waitsOn: string | null; stackedOn: string | null }

/** Why a manual session on a blocked ticket is not opened, or null when it may open. */
export function manualRefusal(check: ManualCheck): string | null {
  return check.mode === 'stop' && check.waitsOn ? `This ticket waits on ${check.waitsOn}, so the session was not opened. Change it in Settings › Sous flow › Rules to start anyway.` : null;
}

/**
 * Tickets whose dependency is not settled yet are blocked, unless the dependency is stackable on engine sous and
 * stackedAllowed is on: then the ticket runs stacked on its parent, and `stacked` names that parent. A ticket with more
 * than one unsettled dependency is blocked, never stacked. `waitsOn` names the first dependency a blocked ticket waits for.
 */
export async function dependencyState(deps: Pick<CronDeps, 'dependencies' | 'ticket' | 'runs' | 'mergedToDevelop'>, settings: Pick<CronSettings, 'engine' | 'stackedAllowed'>): Promise<DependencyState> {
  const blocked = new Set<string>();
  const stacked = new Map<string, string>();
  const waitsOn = new Map<string, string>();
  const open = new Map<string, string[]>();
  const stacking = settings.engine === 'sous' && settings.stackedAllowed !== false;
  const dependencies = await deps.dependencies();
  const runs = stacking && dependencies.length ? await deps.runs() : [];
  const merged = new Map<string, Promise<boolean>>();
  const mergedToDevelop = (key: string) => {
    if (!merged.has(key)) merged.set(key, deps.mergedToDevelop ? deps.mergedToDevelop(key).catch(() => false) : Promise.resolve(false));
    return merged.get(key)!;
  };
  for (const { ticketKey, dependsOnKey } of dependencies) {
    const dependency = await deps.ticket(dependsOnKey).catch(() => null);
    if (dependency && (isSettledStatus(dependency.status) || (isUatMerged(dependency.status) && await mergedToDevelop(dependsOnKey)))) continue;
    open.set(ticketKey, [...new Set([...(open.get(ticketKey) ?? []), dependsOnKey])]);
    if (dependency && stacking && isStackable(dependency.status, runs.find((run) => run.key === dependsOnKey))) stacked.set(ticketKey, dependsOnKey);
    else blocked.add(ticketKey);
  }
  for (const [ticketKey, keys] of open) {
    if (keys.length > 1) { stacked.delete(ticketKey); blocked.add(ticketKey); }
    if (blocked.has(ticketKey)) waitsOn.set(ticketKey, keys[0]);
  }
  return { blocked, stacked, waitsOn };
}

/** The smallest Jira label of the form "#N", or null. */
export function labelOrder(labels: string[] | undefined): number | null {
  const numbers = (labels || []).map((label) => /^#(\d{1,4})$/.exec(label.trim())).filter(Boolean).map((match) => Number(match![1]));
  return numbers.length ? Math.min(...numbers) : null;
}

/** A ticket's work order: the number the owner set in DOCK, else its "#N" Jira label, else none (the ticket number decides). */
export const PLAN_ORDER_BASE = 1_000_000;
const ownOrder = (key: string, dockOrder: Map<string, number>) => { const own = dockOrder.get(key); return own !== undefined && own < PLAN_ORDER_BASE ? own : null; };
const planOrder = (key: string, dockOrder: Map<string, number>) => { const own = dockOrder.get(key); return own !== undefined && own >= PLAN_ORDER_BASE ? own : null; };
export const orderOf = (ticket: CronTicket, dockOrder: Map<string, number>): number | null => ownOrder(ticket.key, dockOrder) ?? labelOrder(ticket.labels) ?? planOrder(ticket.key, dockOrder);
export const shownOrder = (order: number | null): number | null => (order !== null && order >= PLAN_ORDER_BASE ? order - PLAN_ORDER_BASE : order);

/** Where a ticket's work order comes from: the owner's order in DOCK, its Jira "#N" label, or null for the ticket number. */
export const orderSourceOf = (ticket: Pick<CronTicket, 'key' | 'labels'>, dockOrder: Map<string, number>): 'owner' | 'jira' | 'plan' | null => (
  ownOrder(ticket.key, dockOrder) !== null ? 'owner' : labelOrder(ticket.labels) !== null ? 'jira' : planOrder(ticket.key, dockOrder) !== null ? 'plan' : null
);

export const SPRINT_STARTED_KEY = 'sprintStartedAt';
export const HOLD_WAIT_TEXT = 'waiting for Start sprint work';
const SPRINT_STARTS_KEPT = 20;
const PREVIEW_NEXT = 5;

/** The saved sprint name to ISO start time map; an unreadable value is empty. */
export function parseSprintStarts(raw: string | null | undefined): Record<string, string> {
  try {
    const value: unknown = JSON.parse(raw || '{}');
    if (!isRecord(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && !Number.isNaN(Date.parse(entry[1]))));
  } catch {
    return {};
  }
}

/** True when the hold is on and the owner has not started the ticket's sprint. A ticket without a sprint is never held. */
export const sprintHeld = (sprintName: string | null | undefined, holdOn: boolean, starts: Record<string, string>): boolean => holdOn && !!sprintName && !starts[sprintName];

export interface PreviewTicket { key: string; title: string; order: number | null; orderSource: 'owner' | 'jira' | 'plan' | null; waitsOn: string | null }
export interface StartPreview { slots: number; parallel: number; first: PreviewTicket[]; blocked: PreviewTicket[]; next: PreviewTicket[]; parked: string[] }
export interface SprintStartView { sprint: string; holdOn: boolean; held: boolean; startedAt: string | null; preview: StartPreview }

/**
 * What the cron would do once the sprint starts, in work order: the tickets it takes into the free slots (today's cap
 * counted), the ones an open dependency or an undecided inferred edge holds, the next ones after the slots, and the
 * ones it parks for missing acceptance criteria.
 */
export function startPreview(open: CronTicket[], state: Pick<DependencyState, 'blocked' | 'waitsOn'>, held: Set<string>, dockOrder: Map<string, number>, free: number, parallel: number): StartPreview {
  const view = (ticket: CronTicket): PreviewTicket => ({ key: ticket.key, title: ticket.title, order: shownOrder(orderOf(ticket, dockOrder)), orderSource: orderSourceOf(ticket, dockOrder), waitsOn: held.has(ticket.key) ? 'pending' : state.waitsOn.get(ticket.key) ?? null });
  const preview: StartPreview = { slots: free, parallel, first: [], blocked: [], next: [], parked: [] };
  for (const ticket of open) {
    if (held.has(ticket.key) || (state.blocked.has(ticket.key) && !startsWithoutWaiting(ticket.description))) preview.blocked.push(view(ticket));
    else if (!ticketHasAcceptanceCriteria(ticket)) preview.parked.push(ticket.key);
    else if (preview.first.length < free) preview.first.push(view(ticket));
    else if (preview.next.length < PREVIEW_NEXT) preview.next.push(view(ticket));
  }
  return preview;
}

/**
 * The tickets the cron may take: still To Do, in scope, without a run and without an open dependency, and with
 * waitForPublish on, part of a published sprint plan (a plan-published-rN label).
 * Tickets with an order come first, lowest number first; the rest follow by ticket number.
 */
export function candidates(tickets: CronTicket[], taken: Set<string>, blocked: Set<string>, settings: CronSettings, dockOrder: Map<string, number> = new Map(), manual: Set<string> = new Set()): CronTicket[] {
  const rank = (ticket: CronTicket) => orderOf(ticket, dockOrder) ?? Number.POSITIVE_INFINITY;
  return tickets
    .filter((ticket) => settings.todoStatuses.some((status) => sameText(status, ticket.status)))
    .filter((ticket) => !taken.has(ticket.key) && !blocked.has(ticket.key) && !manual.has(ticket.key))
    .filter((ticket) => settings.sprint === 'any' || String(ticket.sprintState || '').toUpperCase() === 'ACTIVE')
    .filter((ticket) => settings.labels.length === 0 || (ticket.labels || []).some((label) => settings.labels.some((wanted) => sameText(wanted, label))))
    .filter((ticket) => !settings.waitForPublish || inPublishedPlan(ticket.labels))
    .sort((a, b) => (rank(a) - rank(b)) || (ticketNumber(a.key) - ticketNumber(b.key)));
}

/**
 * The To Do tickets the publish gate holds back, with why: the sprint plan is not published yet, or the ticket joined
 * the sprint after the plan went out. Empty when waitForPublish is off.
 */
export function publishWaits(tickets: CronTicket[], taken: Set<string>, settings: CronSettings, manual: Set<string> = new Set()): DeferredTicket[] {
  if (!settings.waitForPublish) return [];
  const open = candidates(tickets, taken, new Set(), { ...settings, waitForPublish: false }, new Map(), manual);
  return open.flatMap((ticket) => {
    const sprint = tickets.filter((other) => other.sprintName === ticket.sprintName);
    const reason = publishWait(ticket, sprintRevision(sprint));
    return reason ? [{ key: ticket.key, reason }] : [];
  });
}

/** Date, hour and ISO weekday (1 = Monday) in WIB. */
export function wib(now: Date): { date: string; hour: number; day: number } {
  const shifted = new Date(now.getTime() + WIB_OFFSET_MS);
  return { date: shifted.toISOString().slice(0, 10), hour: shifted.getUTCHours(), day: shifted.getUTCDay() || 7 };
}

/** Why no new ticket may be taken right now because of the work window, or null inside it. */
export function outsideWindow(now: Date, settings: CronSettings): string | null {
  const { date, hour, day } = wib(now);
  if (settings.activeFrom && date < settings.activeFrom) return `outside work hours: active from ${settings.activeFrom}`;
  if (settings.activeUntil && date > settings.activeUntil) return `outside work hours: active until ${settings.activeUntil}`;
  if (!settings.workDays.includes(day)) return 'outside work hours: not a work day';
  if (hour < settings.workStart || hour >= settings.workEnd) return `outside work hours: ${String(settings.workStart).padStart(2, '0')}:00-${String(settings.workEnd).padStart(2, '0')}:00 WIB`;
  return null;
}


const NO_PR_LINE = 'Do not push and do not open a pull request: the owner asks for it in this chat when the work is OK.';
const CONTRACT_LINE = 'Follow rules/ticket-contract.md: find and read the Confluence contract for this ticket before writing code; if a contract is found but cannot be read, stop and report why.';
const VAULT_LINE = 'Before you finish, save a session note with brain.py save.';
const LANES_LINE = 'Do not end your turn while a subagent you started is still running: run members in the foreground, or wait for the result of every member you started in the background before you end the turn.';
const TEAM_LINE = 'Run the ticket with the oh-my-claudecode:team skill: its members are your workers, and you stay the lead.';
const LANGUAGE_LINE = 'Write chat replies, reports and summaries in Bahasa Indonesia; code, comments, commit messages and pull request text stay in English.';

/** The ticket's lessons file on a line of its own, so the guard can read it from the transcript; nothing without a file. */
const withLessons = (prompt: string, lessons: string | null) => (lessons ? `${prompt}\n${lessonsLine(lessons)}` : prompt);

/** The prompt for a ticket with acceptance criteria: built without stopping to ask. `lessons` is the ticket's lessons file. */
export const startPrompt = (key: string, lessons: string | null = null) => withLessons([
  `Build ticket ${key} with the build-ticket skill.`,
  'The ticket has acceptance criteria: do not stop to ask. When something is ambiguous, take the reading closest to the AC,',
  `record it with status.cjs decide ${key} "<what and why>", and continue.`,
  CONTRACT_LINE,
  `Stop when the work is committed on the ticket branch and ready for review (set the ledger gate to "${PR_GATE_TEXT}"), or when you cannot go on without the owner:`,
  'missing access or token, the environment is down, a prerequisite ticket is not done. Say which. A question you still have goes in your last chat message.',
  'List every decision taken without the owner in your last chat message.',
  NO_PR_LINE,
  'Do not make the demo video until the owner approves in this chat.',
  VAULT_LINE,
  TEAM_LINE,
  LANES_LINE,
  LANGUAGE_LINE,
].join(' '), lessons);

/** The prompt for a parked ticket the owner confirmed: the AC are missing, so asking stays allowed. */
export const confirmedPrompt = (key: string, lessons: string | null = null) => withLessons([
  `Build ticket ${key} with the build-ticket skill.`,
  CONTRACT_LINE,
  `Stop when the work is committed on the ticket branch and ready for review: set the ledger gate to "${PR_GATE_TEXT}" and wait.`,
  NO_PR_LINE,
  'Do not make the demo video until the owner approves in this chat.',
  VAULT_LINE,
  TEAM_LINE,
  LANES_LINE,
  LANGUAGE_LINE,
].join(' '), lessons);

/** The message that continues a stalled run in its own session. */
export const resumePrompt = (key: string, engine: CronEngine = 'omc', lessons: string | null = null) => withLessons((engine === 'sous' ? [
  `Pakai skill sous. Lanjutkan tiket ${key} dari blackboard dan ledger (node $K/status.cjs show ${key}), jangan mulai dari awal.`,
  LANES_LINE,
  LANGUAGE_LINE,
] : [
  `Lanjutkan tiket ${key} dari ledger: cek status.cjs show ${key} dan worktree-nya, jangan mulai dari awal.`,
  TEAM_LINE,
  LANES_LINE,
  LANGUAGE_LINE,
]).join(' '), lessons);

const SOUS_CRON_LINE = 'Cron run: no GATE 1; work through to an opened pull request (draft when the ledger has draft=true) and make the demo video before the pull request.';

/** The line a ticket gets when its dependency is stackable: its pull requests stack on the parent's open ones. */
export const stackLine = (key: string, parent: string) => `Stack on ${parent}: base each repo on that ticket's open PR head branch (status.cjs set ${key} stackedOn=${parent}), open this PR against it, and say in the PR body that ${parent}'s PR merges first.`;

/** The cron start on engine sous: no GATE 1, the run goes as far as an opened pull request. `flow` is the ticket's Sous flow lines, none by default. */
export const sousStartPrompt = (key: string, stackOn: string | null = null, flow: readonly string[] = [], lessons: string | null = null) => withLessons([
  `Pakai skill sous: kerjakan ${key}.`,
  SOUS_CRON_LINE,
  ...(stackOn ? [stackLine(key, stackOn)] : []),
  CONTRACT_LINE,
  VAULT_LINE,
  LANES_LINE,
  LANGUAGE_LINE,
  ...flow,
].join(' '), lessons);

/** A parked ticket the owner confirmed, on engine sous: the AC are missing, so GATE 1 stays. */
export const sousConfirmedPrompt = (key: string, stackOn: string | null = null, flow: readonly string[] = [], lessons: string | null = null) => withLessons([
  `Pakai skill sous: kerjakan ${key}.`,
  ...(stackOn ? [stackLine(key, stackOn)] : []),
  CONTRACT_LINE,
  VAULT_LINE,
  LANES_LINE,
  LANGUAGE_LINE,
  ...flow,
].join(' '), lessons);

/** The chat bridge refuses a message over 8000 characters; a start prompt keeps a margin under it. */
export const START_PROMPT_MAX = 7600;
export const FLOW_RULES_LEFT_OUT_LINE = 'Sous flow rules: left out of this message because it would be too long; read them in Settings › Sous flow › Rules and in the lessons file.';

/**
 * A start prompt that fits one chat message. Over the limit, the flow rule lines go first for one line naming where they
 * are; still over, the other flow lines go from the end. `trimmed` says something was left out.
 */
export function fitStartPrompt(build: (flow: readonly string[]) => string, flow: readonly string[]): { prompt: string; trimmed: boolean } {
  const full = build(flow);
  if (full.length <= START_PROMPT_MAX) return { prompt: full, trimmed: false };
  const rest = flow.filter((line) => !line.startsWith(FLOW_RULE_PREFIX));
  const note = rest.length < flow.length ? [FLOW_RULES_LEFT_OUT_LINE] : [];
  while (rest.length && build([...rest, ...note]).length > START_PROMPT_MAX) rest.pop();
  return { prompt: build([...rest, ...note]).slice(0, START_PROMPT_MAX), trimmed: true };
}

/** The first message of the new session an owner action on a sous ticket opens; `line` is the answer or the cancel. */
export const ownerReplyPrompt = (key: string, line: string, lessons: string | null = null) => [
  `Pakai skill sous. Lanjutkan tiket ${key} dari blackboard dan ledger (node $K/status.cjs show ${key}), jangan mulai dari awal.`,
  ...lessonsLines(lessons),
  line,
].join('\n');

export interface DeferredTicket { key: string; reason: string }
export interface FillLog { at: string; day: string; skipped: string | null; started: string[]; parked: string[]; deferred: DeferredTicket[]; notMoved: string[]; failed: string[]; movedLate?: string[]; released: string[]; resumed?: string[]; dryRun?: boolean }
export interface CronSlots { busy: number; waiting: number }
/** What startFromQueue did: `held` comes back later, `refused` never starts from the queue. */
export interface QueueStart { state: 'started' | 'parked' | 'held' | 'refused'; reason: string; sessionId: string | null }
export interface CronStatus { enabled: boolean; slots: CronSlots; parallel: number; startedToday: number; maxPerDay: number; lastFill: FillLog | null }

export interface CronRun {
  key: string; machine: string; title: string; waiting: string | null; activity: string; stalled?: boolean; stalledDetail?: string | null;
  engine?: string | null;
  /** The ticket status in Jira as DOCK last saw it. */
  jiraStatus?: string | null;
  prBe?: string | null;
  prFe?: string | null;
  review?: string | null;
  issues?: Array<{ n: number; level: string; status: string; text?: string }>;
  decisions?: Array<{ n: number; status: string }>;
}

export interface OwnerAnswer { issue: number; text: string }
export interface OwnerChange { n: number; choice: string }

const CHANGEABLE = new Set(['GUESS', 'USULAN']);
const MAX_OWNER_TEXT = 4000;
export const OWNER_BUSY_TEXT = 'A session on this ticket has not finished its turn yet. Wait for it, then send again.';

export interface CronDeps {
  now(): Date;
  settingValue(key: string): Promise<string | null>;
  saveSetting(key: string, value: string, description: string): Promise<unknown>;
  cacheGet(key: string): Promise<unknown>;
  cacheSet(key: string, value: unknown): Promise<unknown>;
  cacheDelete(key: string): Promise<unknown>;
  tickets(): Promise<CronTicket[]>;
  ticket(key: string): Promise<CronTicket | null>;
  moveTicket(key: string, statusName: string): Promise<boolean>;
  dependencies(): Promise<Array<{ ticketKey: string; dependsOnKey: string }>>;
  /** Every pull request of the ticket (docs syncs aside) merged into develop; a UAT MERGED dependency then counts as settled. */
  mergedToDevelop?(key: string): Promise<boolean>;
  /** Tickets with a pending inferred dependency: held until the owner decides. */
  heldKeys(): Promise<Set<string>>;
  /** Lets the sprint planner see the tickets the cron fetched. */
  planWatch(tickets: CronTicket[]): Promise<unknown>;
  /** Notes once that a ticket waits: on `dependsOn`, or `pending` for an undecided inferred edge. */
  recordWait(key: string, dependsOn: string): Promise<unknown>;
  /** Work order numbers set in DOCK, by ticket key. */
  dockOrder(): Promise<Map<string, number>>;
  /** Tickets the owner works by hand: never picked, never resumed. */
  manualKeys(): Promise<Set<string>>;
  /** Cron sessions on the machine with a running turn (busy) and with a message waiting for a slot. */
  slots(machine: string): Promise<CronSlots>;
  machines(): Promise<string[]>;
  online(machine: string): boolean;
  limitsUsed(machine: string): { fiveHour: UsageWindow | null; sevenDay: UsageWindow | null };
  /** Every run that ever existed, dismissed ones too: a ticket is picked once. */
  takenKeys(): Promise<string[]>;
  /** Tickets whose latest cron session ended its first turn without a single reply from the agent. */
  deadStarts(): Promise<string[]>;
  runs(): Promise<CronRun[]>;
  saveRun(ledger: Record<string, unknown>, machine: string): Promise<unknown>;
  /** The Sous flow lines of the ticket's profile for the sous prompt; left out, the prompt has none. */
  sousFlowLines?(key: string): Promise<string[]>;
  /** The `Readiness <done>/<total>: ...` line of the ticket; null when it misses nothing. Information for the agent, never a reason to hold the ticket. */
  readinessLine?(key: string): Promise<string | null>;
  /** The `Sprint sources (...)` line: contract, storyboard, Figma and notes the owner kept for the ticket's sprint on Planning; null when empty. */
  sprintSourcesLine?(key: string): Promise<string | null>;
  /** True when the ticket's grade is Needs fixes and the owner did not press Start anyway; left out, nothing is held. */
  gradeHeld?(key: string): Promise<boolean>;
  /** Sets the run's waiting text and keeps the rest of its ledger. */
  park(key: string, waiting: string): Promise<unknown>;
  /** The ticket's lessons file, written for the session the prompt opens; left out, a prompt names none. */
  lessonsFile?(key: string): Promise<string | null>;
  /** The owner changed these decisions of a sous ticket (status as before the change), for Agents › Lessons. */
  ownerChanged?(key: string, changes: Array<{ n: number; status: string; choice: string }>): Promise<unknown>;
  startDecisions?(): Promise<Map<string, StartDecision>>;
  /** The newest cron session of each ticket; `stopped` when the owner stopped its last turn, `otherActive` when another session of the ticket works or spoke after it. */
  cronSessions(keys: string[]): Promise<Map<string, { id: string; status: string; stopped: boolean; otherActive: boolean }>>;
  openSession(input: { ticketKey: string; machine: string; title: string; origin: 'cron'; options: Record<string, string>; account?: string }): Promise<{ id: string }>;
  /** The turn options the machine takes: none when it never reported what it offers; throws when it refuses them. */
  machineOptions(machine: string, options: Record<string, string>): Promise<Record<string, string>>;
  deleteSession(sessionId: string): Promise<unknown>;
  /** True while an owner session of the ticket still has its first turn queued or running. */
  ownerSessionBusy(key: string): Promise<boolean>;
  /** `cronSlot: false` for an owner reply or a review: it waits for Turns at once, not for a cron slot. `queue` waits behind a running turn. */
  send(sessionId: string, text: string, options: Record<string, string>, extra?: { cronSlot?: boolean; queue?: boolean }): Promise<unknown>;
  /** Settings: where an owner answer goes, a new session or the ticket's last Task session. */
  ownerReplySession(): Promise<'new' | 'last'>;
  /** The newest Task session the cron or an owner answer opened for the ticket, or null. */
  lastTaskSession(key: string): Promise<{ id: string; machine?: string } | null>;
  /** A chat session by id with its machine and status, or null when it is gone. */
  sessionById?(sessionId: string): Promise<{ id: string; machine?: string | null; status: string } | null>;
  runningSessions(): Promise<string[]>;
  stopTurn(sessionId: string): Promise<unknown>;
  hasPushDevices(): Promise<boolean>;
  push(message: PushMessage): Promise<unknown>;
  /**
   * Dry run (staging): a fill logs the tickets it would start or park and opens no session, saves no run and moves no
   * ticket; the machine, its usage brake and stalled runs are not looked at.
   */
  dryRun?: boolean;
}

interface DayCount { started: string[]; parked: string[] }

export class OrchestratorCron {
  private running: Promise<FillLog> | null = null;
  private readonly ownerOpening = new Set<string>();
  private readonly trimWarned = new Set<string>();
  /** The lines an owner answer adds for the ticket's held review round; set where the review findings are wired. */
  reviewLines: (key: string) => Promise<string[]> = async () => [];
  /** True while the developer's Duet is on; set where the Conductor is wired. With duetQueueOnly the fill then takes no ticket. */
  duetActive: () => Promise<boolean> = async () => false;

  constructor(private readonly deps: CronDeps) {}

  async settings(): Promise<CronSettings> {
    return { ...parseCronSettings(await this.deps.settingValue(CONFIG_KEY)), waitForPublish: false, planAfterPublish: false };
  }

  async getSettings() {
    return {
      config: JSON.stringify(await this.settings(), null, 2),
      lastFill: JSON.stringify(await this.lastFill()),
    };
  }

  async updateSettings(configJson: string): Promise<void> {
    const settings = parseCronSettings(configJson);
    if (!(await this.deps.machines()).includes(settings.machine)) throw new CronInputError(`Unknown machine ${settings.machine}`);
    await this.deps.saveSetting(CONFIG_KEY, JSON.stringify(settings, null, 2), 'Orchestrator cron config');
  }

  async lastFill(): Promise<FillLog | null> {
    const saved = await this.deps.cacheGet('lastFill');
    return isRecord(saved) ? saved as unknown as FillLog : null;
  }

  /** What the Agents page shows on its Cron row. */
  async status(): Promise<CronStatus> {
    const settings = await this.settings();
    const day = await this.dayCount(wib(this.deps.now()).date);
    return { enabled: settings.enabled, slots: await this.deps.slots(settings.machine), parallel: settings.parallel, startedToday: day.started.length, maxPerDay: settings.maxPerDay, lastFill: await this.lastFill() };
  }

  /** One fill at a time: a manual run during a scheduled one gets that fill's result. "Run now" ignores the work window, nothing else. */
  runFill(ignoreWindow = false): Promise<FillLog> {
    if (!this.running) this.running = this.fill(ignoreWindow).finally(() => { this.running = null; });
    return this.running;
  }

  private async dayCount(date: string): Promise<DayCount> {
    const saved = await this.deps.cacheGet(`day:${date}`);
    const list = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
    return isRecord(saved) ? { started: list(saved.started), parked: list(saved.parked) } : { started: [], parked: [] };
  }

  private async fill(ignoreWindow: boolean): Promise<FillLog> {
    const now = this.deps.now();
    const settings = await this.settings();
    const { date } = wib(now);
    const log: FillLog = { at: now.toISOString(), day: date, skipped: null, started: [], parked: [], deferred: [], notMoved: [], failed: [], released: [] };
    if (this.deps.dryRun) return this.dryFill(settings, now, ignoreWindow, log);
    log.released = await this.releaseDeadStarts(settings, now, date).catch((error) => {
      console.error('[Orchestrator cron] Release failed:', error instanceof Error ? error.message : 'unknown error');
      return [];
    });
    log.movedLate = await this.retryInProgress(settings).catch((error) => {
      console.error('[Orchestrator cron] In Progress retry failed:', error instanceof Error ? error.message : 'unknown error');
      return [];
    });
    log.skipped = await this.reasonToSkip(settings, now, ignoreWindow);
    if (!log.skipped) {
      log.resumed = await this.resumeStalled(settings, log);
      if (log.resumed.length) log.skipped = `stalled runs are resumed first: ${log.resumed.join(', ')}`;
    }
    if (!log.skipped && settings.duetQueueOnly && await this.duetActive().catch(() => false)) log.skipped = DUET_QUEUE_TEXT;
    if (!log.skipped) {
      const day = await this.dayCount(date);
      await this.pick(settings, now, log, day);
      await this.deps.cacheSet(`day:${date}`, day);
    }
    await this.deps.cacheSet('lastFill', log);
    return log;
  }

  private async dryFill(settings: CronSettings, now: Date, ignoreWindow: boolean, log: FillLog): Promise<FillLog> {
    log.dryRun = true;
    log.skipped = ignoreWindow ? null : outsideWindow(now, settings);
    if (!log.skipped) await this.pick(settings, now, log, await this.dayCount(log.day));
    console.warn(`[Orchestrator cron] dry run: would start ${log.started.join(', ') || 'nothing'}; would park ${log.parked.join(', ') || 'nothing'}${log.skipped ? `; skipped: ${log.skipped}` : ''}${log.deferred.length ? `; deferred ${log.deferred.map((item) => `${item.key} (${item.reason})`).join(', ')}` : ''}`);
    await this.deps.cacheSet('lastFill', log);
    return log;
  }

  private async reasonToSkip(settings: CronSettings, now: Date, ignoreWindow: boolean): Promise<string | null> {
    if (!(await this.deps.machines()).includes(settings.machine)) return `machine ${settings.machine} has no ingest token`;
    if (!this.deps.online(settings.machine)) return `machine ${settings.machine} is offline`;
    const window = ignoreWindow ? null : outsideWindow(now, settings);
    if (window) return window;
    const { fiveHour, sevenDay } = this.deps.limitsUsed(settings.machine);
    // A limit whose window has already reset says nothing about now.
    const current = (used: UsageWindow | null): used is UsageWindow => !!used && (!used.resetsAt || new Date(used.resetsAt) > now);
    if (current(fiveHour) && fiveHour.usedPercentage >= settings.usageBrakePercent) return `usage brake: 5 hour usage is at ${Math.round(fiveHour.usedPercentage)}%, the brake is ${settings.usageBrakePercent}%`;
    if (current(sevenDay) && sevenDay.usedPercentage >= settings.weeklyBrakePercent) return `usage brake: 7 day usage is at ${Math.round(sevenDay.usedPercentage)}%, the brake is ${settings.weeklyBrakePercent}%`;
    return null;
  }

  /**
   * Parks tickets without acceptance criteria and starts the others while a slot and today's quota last.
   * A slot waited for by a queued message (an owner's answer, a confirmed ticket) is not free: that message goes first.
   */
  private async pick(settings: CronSettings, now: Date, log: FillLog, day: DayCount): Promise<void> {
    const [tickets, taken, { blocked, stacked, waitsOn }, dockOrder, slots, manual, held, holdOn, starts] = await Promise.all([
      this.deps.tickets(), this.deps.takenKeys(), this.dependencyState(settings), this.deps.dockOrder(), this.deps.slots(settings.machine), this.deps.manualKeys(), this.deps.heldKeys(),
      this.holdOn(), this.sprintStarts(),
    ]);
    let free = Math.max(0, settings.parallel - slots.busy - slots.waiting);
    const defer = (key: string, reason: string) => { if (log.deferred.length < MAX_DEFERRED_LOGGED) log.deferred.push({ key, reason }); };
    for (const wait of publishWaits(tickets, new Set(taken), settings, manual)) defer(wait.key, wait.reason);
    for (const ticket of candidates(tickets, new Set(taken), new Set(), settings, dockOrder, manual)) {
      if (sprintHeld(ticket.sprintName, holdOn, starts)) { defer(ticket.key, HOLD_WAIT_TEXT); continue; }
      const how = blocked.has(ticket.key) && !held.has(ticket.key) ? startsWithoutWaiting(ticket.description) : null;
      if (held.has(ticket.key) || (blocked.has(ticket.key) && !how)) {
        await this.deps.recordWait(ticket.key, held.has(ticket.key) ? 'pending' : waitsOn.get(ticket.key) ?? '').catch(() => undefined);
        continue;
      }
      try {
        if (!ticketHasAcceptanceCriteria(ticket)) {
          if (day.parked.length >= settings.maxPerDay) { defer(ticket.key, `daily cap reached: ${settings.maxPerDay} parked today`); continue; }
          if (!this.deps.dryRun) await this.saveRun(ticket, settings.machine, now, PARKED_TEXT);
          day.parked.push(ticket.key);
          log.parked.push(ticket.key);
        } else if (await this.gradeHeld(ticket.key)) {
          defer(ticket.key, GRADE_HELD_TEXT);
        } else if (day.started.length >= settings.maxPerDay) {
          defer(ticket.key, `daily cap reached: ${settings.maxPerDay} started today`);
        } else if (free <= 0) {
          defer(ticket.key, `slots full: ${settings.parallel} of ${settings.parallel} in use`);
        } else {
          free -= 1;
          day.started.push(ticket.key);
          log.started.push(ticket.key);
          if (this.deps.dryRun) continue;
          const extra = how ? [withoutWaitingLine(waitsOn.get(ticket.key) ?? 'its dependencies', how)] : [];
          if (!(await this.start(ticket, settings, now, await this.startPromptOf(settings, ticket.key, stacked.get(ticket.key), extra))).moved) log.notMoved.push(ticket.key);
        }
      } catch (error) {
        console.error(`[Orchestrator cron] ${ticket.key} failed:`, error instanceof Error ? error.message : 'unknown error');
        log.failed.push(ticket.key);
        const counted = day.started.lastIndexOf(ticket.key);
        if (counted >= 0) {
          day.started.splice(counted, 1);
          log.started = log.started.filter((key) => key !== ticket.key);
          free += 1;
        }
      }
    }
  }

  /** A ticket whose cron session is running while Jira still says To Do (the move at start failed, e.g. a 429) is moved to In Progress again. */
  private async retryInProgress(settings: CronSettings): Promise<string[]> {
    const todo = new Set(settings.todoStatuses.map((status) => status.toLowerCase()));
    const [runs, tickets] = await Promise.all([this.deps.runs(), this.deps.tickets()]);
    const stuck = new Set(tickets.filter((ticket) => todo.has(String(ticket.status || '').toLowerCase())).map((ticket) => ticket.key));
    const keys = runs.filter((run) => !run.waiting && stuck.has(run.key)).map((run) => run.key);
    if (!keys.length) return [];
    const sessions = await this.deps.cronSessions(keys);
    const moved: string[] = [];
    for (const key of keys) {
      const session = sessions.get(key);
      if (!session || session.stopped || !['running', 'idle'].includes(session.status)) continue;
      if (await this.deps.moveTicket(key, settings.inProgressStatus).catch(() => false)) moved.push(key);
    }
    return moved;
  }

  /**
   * A cron session that died before the agent answered (a hook that blocks the prompt, a machine that is not ready) did no work.
   * Its run waits on the owner with a retry, it stops counting toward today's cap, and the ticket goes back to To Do.
   */
  private async releaseDeadStarts(settings: CronSettings, now: Date, date: string): Promise<string[]> {
    const dead = new Set(await this.deps.deadStarts());
    if (!dead.size) return [];
    // Only a ticket the cron itself moved to In Progress goes back to To Do; a merged or tested one never moves backwards.
    const inProgress = settings.inProgressStatus.toLowerCase();
    const runs = (await this.deps.runs()).filter((run) => dead.has(run.key) && !run.waiting && (!run.jiraStatus || run.jiraStatus.toLowerCase() === inProgress));
    if (!runs.length) return [];
    const day = await this.dayCount(date);
    for (const run of runs) {
      await this.saveRun(run, run.machine, now, START_FAILED_TEXT);
      day.started = day.started.filter((key) => key !== run.key);
      await this.deps.moveTicket(run.key, settings.todoStatuses[0]).catch(() => false);
    }
    await this.deps.cacheSet(`day:${date}`, day);
    return runs.map((run) => run.key);
  }

  /**
   * A stalled run gets a message to continue in its own cron session, and the fill takes no new ticket: when its lead left
   * subagents running, when the session failed, or when its idle session went quiet without a reason the bridge saw.
   * Never when the owner stopped it or works the ticket in another session.
   * After MAX_RESUMES the run waits on the owner instead. Returns the tickets resumed.
   */
  private async resumeStalled(settings: CronSettings, log: FillLog): Promise<string[]> {
    const [runs, manual] = await Promise.all([this.deps.runs(), this.deps.manualKeys()]);
    const sessions = await this.deps.cronSessions(runs.filter((run) => run.stalled).map((run) => run.key));
    const resumed: string[] = [];
    for (const run of runs) {
      const session = sessions.get(run.key);
      if (!run.stalled || run.waiting || manual.has(run.key) || !session || session.stopped || session.otherActive) continue;
      if (session.status !== 'error' && session.status !== 'idle') continue;
      // A quiet run's turns end cleanly, which resets the resumes count: it keeps its own count so it still parks.
      const counter = session.status === 'idle' && !run.stalledDetail ? `quietResumes:${run.key}` : `resumes:${run.key}`;
      try {
        const count = Number(await this.deps.cacheGet(counter)) || 0;
        if (count >= MAX_RESUMES) {
          await this.deps.park(run.key, RESUME_GAVE_UP_TEXT);
          log.parked.push(run.key);
          continue;
        }
        await this.deps.send(session.id, resumePrompt(run.key, run.engine === 'sous' ? 'sous' : settings.engine, await this.lessonsOf(run.key)), this.turnOptions(settings));
        await this.deps.cacheSet(counter, count + 1);
        resumed.push(run.key);
      } catch (error) {
        console.error(`[Orchestrator cron] Resume of ${run.key} failed:`, error instanceof Error ? error.message : 'unknown error');
        log.failed.push(run.key);
      }
    }
    return resumed;
  }

  /** A cron turn that ended without leaving subagents running starts the count of resumes again. */
  resetResumes(key: string): Promise<unknown> {
    return this.deps.cacheDelete(`resumes:${key}`);
  }

  private turnOptions(settings: CronSettings): Record<string, string> {
    const options: Record<string, string> = {};
    if (settings.mode) options.permissionMode = BRIDGE_MODE[settings.mode];
    if (settings.model) options.model = settings.model;
    if (settings.effort) options.effort = settings.effort;
    return options;
  }

  /** Settings › Sous flow › Rules › Hold a new sprint until I start it. */
  private async holdOn(): Promise<boolean> {
    return readHoldNewSprint(await this.deps.settingValue(HOLD_NEW_SPRINT_KEY)).enabled;
  }

  private async sprintStarts(): Promise<Record<string, string>> {
    return parseSprintStarts(await this.deps.settingValue(SPRINT_STARTED_KEY));
  }

  /** The sprint's start state and the preview of what the cron takes first; `sprint` empty is the active sprint. Null without such a sprint. */
  async sprintStart(sprintInput?: string | null): Promise<SprintStartView | null> {
    const settings = await this.settings();
    const [tickets, taken, state, dockOrder, slots, manual, held, holdOn, starts, day] = await Promise.all([
      this.deps.tickets(), this.deps.takenKeys(), this.dependencyState(settings), this.deps.dockOrder(), this.deps.slots(settings.machine), this.deps.manualKeys(), this.deps.heldKeys(),
      this.holdOn(), this.sprintStarts(), this.dayCount(wib(this.deps.now()).date),
    ]);
    const sprint = sprintInput?.trim() || tickets.find((ticket) => String(ticket.sprintState || '').toUpperCase() === 'ACTIVE' && ticket.sprintName && !sameText(ticket.issueType || '', 'Epic'))?.sprintName;
    if (!sprint || !tickets.some((ticket) => ticket.sprintName === sprint)) return null;
    const open = candidates(tickets.filter((ticket) => ticket.sprintName === sprint), new Set(taken), new Set(), settings, dockOrder, manual);
    const free = Math.min(Math.max(0, settings.parallel - slots.busy - slots.waiting), Math.max(0, settings.maxPerDay - day.started.length));
    return { sprint, holdOn, held: sprintHeld(sprint, holdOn, starts), startedAt: starts[sprint] ?? null, preview: startPreview(open, state, held, dockOrder, free, settings.parallel) };
  }

  /** "Start sprint work": the cron may take the sprint's tickets from now on. A sprint started before keeps its first start time. */
  async startSprintWork(sprintInput: string): Promise<SprintStartView> {
    const sprint = typeof sprintInput === 'string' ? sprintInput.trim() : '';
    if (!sprint || sprint.length > 120) throw new CronInputError('A sprint name is required');
    if (!(await this.deps.tickets()).some((ticket) => ticket.sprintName === sprint)) throw new CronInputError(`No ticket of ${sprint} is known`);
    const starts = await this.sprintStarts();
    if (!starts[sprint]) {
      const kept = Object.entries({ ...starts, [sprint]: this.deps.now().toISOString() }).sort((a, b) => b[1].localeCompare(a[1])).slice(0, SPRINT_STARTS_KEPT);
      await this.deps.saveSetting(SPRINT_STARTED_KEY, JSON.stringify(Object.fromEntries(kept)), 'Sprints whose work the owner started');
    }
    return (await this.sprintStart(sprint))!;
  }

  private async dependencyState(settings: CronSettings): Promise<DependencyState> {
    return this.withDecisions(await dependencyState(this.deps, settings));
  }

  private async withDecisions(state: DependencyState): Promise<DependencyState> {
    return this.deps.startDecisions ? withStartDecisions(state, await this.deps.startDecisions().catch(() => new Map<string, StartDecision>())) : state;
  }

  async startChecks(keys: string[]): Promise<Map<string, StartCheck>> {
    const state = await dependencyState(this.deps, await this.settings());
    const checks = new Map<string, StartCheck>();
    for (const key of keys) {
      const waitsOn = state.blocked.has(key) ? state.waitsOn.get(key) ?? null : null;
      const how = waitsOn ? startsWithoutWaiting((await this.deps.ticket(key).catch(() => null))?.description) : null;
      checks.set(key, { waitsOn, stackedOn: state.stacked.get(key) ?? null, how });
    }
    return checks;
  }

  /**
   * The blocked-by check for a session the owner opens by hand on a ticket: what it waits on or stacks on, and what
   * the blockedManual rule does with it. The cron's own rule is not changed by it: the cron always waits.
   */
  async manualCheck(key: string): Promise<ManualCheck> {
    const settings = await this.settings();
    if (settings.blockedManual === 'off') return { mode: 'off', waitsOn: null, stackedOn: null };
    const state = await this.withDecisions(await dependencyState({ ...this.deps, dependencies: async () => (await this.deps.dependencies()).filter((item) => item.ticketKey === key) }, settings));
    return { mode: settings.blockedManual, waitsOn: state.waitsOn.get(key) ?? null, stackedOn: state.stacked.get(key) ?? null };
  }

  private saveRun(ticket: Pick<CronTicket, 'key' | 'title'>, machine: string, now: Date, waiting: string, engine?: CronEngine) {
    return this.deps.saveRun({ key: ticket.key, kind: 'build', title: ticket.title, stage: 'gate', waiting, note: 'Started by the orchestrator cron', ...(engine === 'sous' ? { engine } : {}), createdAt: now.toISOString(), updatedAt: now.toISOString() }, machine);
  }

  private async startPromptOf(settings: CronSettings, key: string, stackOn: string | null = null, extra: string[] = []) {
    const lessons = await this.lessonsOf(key);
    return settings.engine === 'sous' ? this.fitted(key, (flow) => sousStartPrompt(key, stackOn, flow, lessons), [...extra, ...(await this.flowLines(key))]) : startPrompt(key, lessons);
  }

  /** The start prompt cut to one chat message; the first cut of a ticket is logged once. */
  private fitted(key: string, build: (flow: readonly string[]) => string, flow: readonly string[]): string {
    const { prompt, trimmed } = fitStartPrompt(build, flow);
    if (trimmed && !this.trimWarned.has(key)) {
      this.trimWarned.add(key);
      console.warn(`[Orchestrator cron] ${key} start prompt was over ${START_PROMPT_MAX} characters; flow lines were left out of it`);
    }
    return prompt;
  }

  /** The ticket's lessons file for its prompt; null when lessons are not wired or the file cannot be written. */
  private async gradeHeld(key: string): Promise<boolean> {
    return this.deps.gradeHeld ? this.deps.gradeHeld(key).catch(() => false) : false;
  }

  private async lessonsOf(key: string): Promise<string | null> {
    return this.deps.lessonsFile ? this.deps.lessonsFile(key).catch(() => null) : null;
  }

  /** The ticket's Sous flow lines and its Readiness line; none when they are not wired or cannot be read, so the prompt stays as before. */
  private async flowLines(key: string): Promise<string[]> {
    const flow = this.deps.sousFlowLines ? await this.deps.sousFlowLines(key).catch(() => []) : [];
    const readiness = this.deps.readinessLine ? await this.deps.readinessLine(key).catch(() => null) : null;
    const sources = this.deps.sprintSourcesLine ? await this.deps.sprintSourcesLine(key).catch(() => null) : null;
    return [...flow, ...(readiness ? [readiness] : []), ...(sources ? [sources] : [])];
  }

  /**
   * Opens the cron chat session that builds the ticket and queues its first message; the bridge takes it when a slot is free.
   * `moved` is false when Jira would not move the ticket to In Progress.
   */
  private async start(ticket: CronTicket, settings: CronSettings, now: Date, prompt: string): Promise<{ moved: boolean; sessionId: string }> {
    const options = this.turnOptions(settings);
    await this.resetResumes(ticket.key);
    await this.deps.cacheDelete(`quietResumes:${ticket.key}`);
    const session = await this.deps.openSession({ ticketKey: ticket.key, machine: settings.machine, title: ticketSessionTitle('Task', ticket.key), origin: 'cron', options });
    await this.deps.send(session.id, prompt, options);
    await this.saveRun(ticket, settings.machine, now, '', settings.engine);
    return { moved: await this.deps.moveTicket(ticket.key, settings.inProgressStatus), sessionId: session.id };
  }

  /**
   * Duet's build job: starts one To Do ticket as the fill would (Task session, start prompt, run saved, moved to In
   * Progress), under the same rules: the machine, work window and usage brakes, today's cap, the sprint hold, open
   * dependencies, and a ticket without acceptance criteria is parked. Not the fill's slots: the Conductor counts those.
   */
  async startFromQueue(key: string): Promise<QueueStart> {
    const refuse = (reason: string): QueueStart => ({ state: 'refused', reason, sessionId: null });
    const hold = (reason: string): QueueStart => ({ state: 'held', reason, sessionId: null });
    const settings = await this.settings();
    if (!settings.enabled) return hold('the cron is off in Settings');
    const now = this.deps.now();
    const skip = await this.reasonToSkip(settings, now, false);
    if (skip) return hold(skip);
    const ticket = await this.deps.ticket(key);
    if (!ticket) return refuse(`${key} was not found in Jira`);
    if (!settings.todoStatuses.some((status) => sameText(status, ticket.status))) return refuse(`${key} is ${ticket.status}, not To Do`);
    const [taken, manual, held, holdOn, starts] = await Promise.all([this.deps.takenKeys(), this.deps.manualKeys(), this.deps.heldKeys(), this.holdOn(), this.sprintStarts()]);
    if (taken.includes(key)) return refuse(`${key} already has a run`);
    if (manual.has(key)) return refuse(`${key} is worked by hand`);
    if (sprintHeld(ticket.sprintName, holdOn, starts)) return hold(HOLD_WAIT_TEXT);
    if (held.has(key)) return hold(`${key} waits for an inferred dependency to be decided`);
    const { blocked, stacked, waitsOn } = await this.dependencyState(settings);
    const how = blocked.has(key) ? startsWithoutWaiting(ticket.description) : null;
    if (blocked.has(key) && !how) return hold(`${key} waits on ${waitsOn.get(key) ?? 'a dependency'}`);
    const { date } = wib(now);
    const day = await this.dayCount(date);
    if (!ticketHasAcceptanceCriteria(ticket)) {
      if (day.parked.length >= settings.maxPerDay) return hold(`daily cap reached: ${settings.maxPerDay} parked today`);
      await this.saveRun(ticket, settings.machine, now, PARKED_TEXT);
      day.parked.push(key);
      await this.deps.cacheSet(`day:${date}`, day);
      return { state: 'parked', reason: PARKED_TEXT, sessionId: null };
    }
    if (await this.gradeHeld(key)) return hold(GRADE_HELD_TEXT);
    if (day.started.length >= settings.maxPerDay) return hold(`daily cap reached: ${settings.maxPerDay} started today`);
    const extra = how ? [withoutWaitingLine(waitsOn.get(key) ?? 'its dependencies', how)] : [];
    const started = await this.start(ticket, settings, now, await this.startPromptOf(settings, key, stacked.get(key), extra));
    day.started.push(key);
    await this.deps.cacheSet(`day:${date}`, day);
    return { state: 'started', reason: started.moved ? `started; moved to ${settings.inProgressStatus}` : `started; Jira did not move it to ${settings.inProgressStatus}`, sessionId: started.sessionId };
  }

  /**
   * The owner's answer to a parked ticket: start it although it has no acceptance criteria. It queues for a slot like an answer.
   * A ticket whose cron session died before the agent answered is started again with the normal prompt.
   */
  async confirm(key: string): Promise<void> {
    const run = (await this.deps.runs()).find((item) => item.key === key);
    if (!run || (run.waiting !== PARKED_TEXT && run.waiting !== START_FAILED_TEXT)) throw new CronInputError('This ticket is not waiting for a confirmation');
    const ticket = await this.deps.ticket(key);
    if (!ticket) throw new CronInputError('The ticket was not found in Jira');
    const settings = { ...(await this.settings()), machine: run.machine };
    const stackOn = (await this.dependencyState(settings)).stacked.get(ticket.key) ?? null;
    const lessons = await this.lessonsOf(ticket.key);
    const confirmed = settings.engine === 'sous' ? this.fitted(ticket.key, (flow) => sousConfirmedPrompt(ticket.key, stackOn, flow, lessons), await this.flowLines(ticket.key)) : confirmedPrompt(ticket.key, lessons);
    await this.start(ticket, settings, this.deps.now(), run.waiting === PARKED_TEXT ? confirmed : await this.startPromptOf(settings, ticket.key, stackOn));
  }

  /** The run of a ticket the sous engine works, or null when the ticket runs the older flow. */
  async sousRun(key: string): Promise<CronRun | null> {
    const run = (await this.deps.runs()).find((item) => item.key === key);
    return run?.engine === 'sous' ? run : null;
  }

  /**
   * The owner's answer on a sous ticket goes to a new session on the ticket's machine, or to its last Task session when
   * Settings say so.
   * It answers `issue`, else the I-n the ledger waits on, else the oldest open owner issue. Returns the issue answered.
   */
  async answer(key: string, textInput: string, issue?: number | null): Promise<number | null> {
    const run = await this.sousRun(key);
    if (!run) throw new CronInputError(`${key} does not run on the sous engine`);
    const answer = ownerText(textInput);
    const open = (run.issues ?? []).filter((item) => item.status === 'open');
    if (issue != null && !open.some((item) => item.n === issue)) throw new CronInputError(`I-${issue} is not an open issue of ${key}`);
    const waited = Number(/^I-(\d+):/.exec(run.waiting ?? '')?.[1]) || null;
    const n = issue ?? waited ?? open.find((item) => item.level === 'owner')?.n ?? null;
    const review = await this.reviewLines(key).catch(() => [] as string[]);
    await this.ownerSession(run, ownerReplyPrompt(key, [n ? `Jawaban owner untuk I-${n}: ${answer}` : `Jawaban owner: ${answer}`, ...review].join('\n'), await this.lessonsOf(key)));
    return n;
  }

  /**
   * The owner's answer sheet for one ticket: every answered issue and changed decision goes in one message, because a
   * second new owner session on the ticket is refused until the first finished its first turn.
   */
  async submit(key: string, answers: OwnerAnswer[], changes: OwnerChange[]): Promise<void> {
    const run = await this.sousRun(key);
    if (!run) throw new CronInputError(`${key} does not run on the sous engine`);
    if (!answers.length && !changes.length) throw new CronInputError('Nothing to send');
    const open = new Set((run.issues ?? []).filter((item) => item.status === 'open').map((item) => item.n));
    const changeable = new Set((run.decisions ?? []).filter((item) => CHANGEABLE.has(item.status)).map((item) => item.n));
    for (const answer of answers) if (!open.has(answer.issue)) throw new CronInputError(`I-${answer.issue} is not an open issue of ${key}`);
    for (const change of changes) if (!changeable.has(change.n)) throw new CronInputError(`D-${change.n} cannot be changed`);
    const lines = [
      ...answers.map((answer) => `Jawaban owner untuk I-${answer.issue}: ${ownerText(answer.text)}`),
      ...changes.map((change) => `Owner mengubah D-${change.n}: ${ownerText(change.choice)}`),
    ];
    const review = await this.reviewLines(key).catch(() => [] as string[]);
    await this.ownerSession(run, ownerReplyPrompt(key, [...lines, ...review].join('\n'), await this.lessonsOf(key)));
    if (this.deps.ownerChanged && changes.length) {
      const status = new Map((run.decisions ?? []).map((item) => [item.n, item.status]));
      await this.deps.ownerChanged(key, changes.map((change) => ({ n: change.n, status: status.get(change.n) ?? '', choice: change.choice }))).catch(() => undefined);
    }
  }

  /**
   * The owner's message on a ticket, never behind a cron slot. In `last` mode it queues in the ticket's last Task session
   * when there is one. Otherwise one new owner session at a time per ticket, opened only with options its machine takes;
   * a session whose first message is refused is removed again, so no empty session is left behind.
   */
  private async ownerSession(run: CronRun, prompt: string) {
    if (this.ownerOpening.has(run.key)) throw new CronInputError(OWNER_BUSY_TEXT);
    this.ownerOpening.add(run.key);
    try {
      const options = await this.deps.machineOptions(run.machine, this.turnOptions(await this.settings()));
      const last = (await this.deps.ownerReplySession()) === 'last' ? await this.deps.lastTaskSession(run.key) : null;
      if (last) {
        await this.deps.send(last.id, prompt, options, { cronSlot: false, queue: true });
        return;
      }
      if (await this.deps.ownerSessionBusy(run.key)) throw new CronInputError(OWNER_BUSY_TEXT);
      const session = await this.deps.openSession({ ticketKey: run.key, machine: run.machine, title: ticketSessionTitle('Task', run.key), origin: 'cron', options });
      try {
        await this.deps.send(session.id, prompt, options, { cronSlot: false });
      } catch (error) {
        await this.deps.deleteSession(session.id).catch(() => undefined);
        throw error;
      }
    } finally {
      this.ownerOpening.delete(run.key);
    }
  }

  /**
   * A `Review-<key>` (or `QA-<key>`) session on the cron's machine with the cron's options. It waits for Turns at once,
   * not for a cron slot. Removed again when its first message is refused. Resolves to the session id.
   */
  async openReview(key: string, prompt: string, kind: 'Review' | 'QA' | 'Scout' = 'Review'): Promise<string> {
    const settings = await this.settings();
    const options = await this.deps.machineOptions(settings.machine, this.turnOptions(settings));
    const session = await this.deps.openSession({ ticketKey: key, machine: settings.machine, title: ticketSessionTitle(kind, key), origin: 'cron', options });
    try {
      await this.deps.send(session.id, prompt, options, { cronSlot: false });
    } catch (error) {
      await this.deps.deleteSession(session.id).catch(() => undefined);
      throw error;
    }
    return session.id;
  }

  /**
   * A `Judge-…` session on the cron's machine like openReview, with no ticket (an empty key), the Judge model and the Judge account
   * (empty runs on the machine's active account). Removed again when its first message is refused.
   */
  private async judgeOptions(model: string | null) {
    const settings = await this.settings();
    const base = this.turnOptions(settings);
    if (model) {
      delete base.effort;
      base.model = model;
    }
    return { settings, options: await this.deps.machineOptions(settings.machine, base) };
  }

  /** The next turn of a Judge chat that is already open. */
  async sendJudge(chatId: string, prompt: string, model: string | null): Promise<void> {
    const { options } = await this.judgeOptions(model);
    await this.deps.send(chatId, prompt, options, { cronSlot: false });
  }

  async openJudge(title: string, prompt: string, account: string, model: string | null): Promise<string> {
    const { settings, options } = await this.judgeOptions(model);
    const session = await this.deps.openSession({ ticketKey: '', machine: settings.machine, title, origin: 'cron', options, ...(account ? { account } : {}) });
    try {
      await this.deps.send(session.id, prompt, options, { cronSlot: false });
    } catch (error) {
      await this.deps.deleteSession(session.id).catch(() => undefined);
      throw error;
    }
    return session.id;
  }

  /**
   * A message for the ticket's last Task session, queued behind its running turn; without one, a new `Task-<key>` session
   * on the cron's machine, removed again when its first message is refused.
   */
  /** The next round of an auto review, in the review session that ran the last one; false when it is gone or in error, so a new one opens. */
  async continueReview(sessionId: string, prompt: string): Promise<boolean> {
    const session = this.deps.sessionById ? await this.deps.sessionById(sessionId).catch(() => null) : null;
    if (!session || session.status === 'error') return false;
    const settings = await this.settings();
    const options = await this.deps.machineOptions(session.machine ?? settings.machine, this.turnOptions(settings));
    await this.deps.send(session.id, prompt, options, { cronSlot: false, queue: true });
    return true;
  }

  async taskMessage(key: string, prompt: string): Promise<{ sessionId: string; opened: boolean }> {
    const settings = await this.settings();
    const last = await this.deps.lastTaskSession(key);
    if (last) {
      const options = await this.deps.machineOptions(last.machine ?? settings.machine, this.turnOptions(settings));
      await this.deps.send(last.id, prompt, options, { cronSlot: false, queue: true });
      return { sessionId: last.id, opened: false };
    }
    const options = await this.deps.machineOptions(settings.machine, this.turnOptions(settings));
    const session = await this.deps.openSession({ ticketKey: key, machine: settings.machine, title: ticketSessionTitle('Task', key), origin: 'cron', options });
    try {
      await this.deps.send(session.id, prompt, options, { cronSlot: false });
    } catch (error) {
      await this.deps.deleteSession(session.id).catch(() => undefined);
      throw error;
    }
    return { sessionId: session.id, opened: true };
  }

  async stopAll(): Promise<number> {
    const sessions = await this.deps.runningSessions();
    await Promise.all(sessions.map((id) => this.deps.stopTurn(id).catch(() => undefined)));
    return sessions.length;
  }

  /**
   * One notice per run and reason it waits on the owner: a push to every phone that asked for one.
   * The first call after a phone is set up only remembers what waits already.
   */
  async notifyWaiting(runs?: CronRun[]): Promise<string[]> {
    if (!(await this.deps.hasPushDevices())) return [];
    const waiting = (runs ?? await this.deps.runs()).filter((run) => run.waiting);
    return this.ping('notified', waiting, (run) => `${run.key}
${run.waiting}`, (run) => waitingNotice({ key: run.key, waiting: String(run.waiting) }));
  }

  /** Like notifyWaiting, for a run that went stalled; one that waits on the owner is already announced as waiting. */
  async notifyStalled(runs?: CronRun[]): Promise<string[]> {
    if (!(await this.deps.hasPushDevices())) return [];
    const stalled = (runs ?? await this.deps.runs()).filter((run) => run.stalled && !run.waiting);
    return this.ping('notifiedStalled', stalled, (run) => `${run.key}
${run.stalledDetail ?? ''}`, stalledNotice);
  }

  /**
   * One notice per open issue a ticket's ledger raised to the owner, tagged so it fires once. An issue the run's waiting
   * text already names is announced as waiting. The first call after a phone is set up only remembers what is open already.
   */
  async notifyOwnerIssues(runs?: CronRun[]): Promise<string[]> {
    if (!(await this.deps.hasPushDevices())) return [];
    const issues = (runs ?? await this.deps.runs()).flatMap((run) => (run.issues ?? [])
      .filter((issue) => issue.level === 'owner' && issue.status === 'open' && !(run.waiting ?? '').startsWith(`I-${issue.n}:`))
      .map((issue) => ({ key: run.key, n: issue.n, text: issue.text ?? '' })));
    return this.ping('notifiedOwnerIssues', issues, (issue) => `owner-issue-${issue.key}-${issue.n}`, async (issue) =>
      ownerIssueNotice({ ...issue, sessionId: (await this.deps.lastTaskSession(issue.key).catch(() => null))?.id ?? null }));
  }

  /** Pushes the items whose mark was not remembered; the remembered marks are rewritten only when they changed. */
  private async ping<T extends { key: string }>(cacheKey: string, runs: T[], mark: (run: T) => string, notice: (run: T) => PushMessage | Promise<PushMessage>): Promise<string[]> {
    const marks = runs.map(mark);
    const saved = await this.deps.cacheGet(cacheKey);
    const known = Array.isArray(saved) ? saved as string[] : null;
    const pinged: string[] = [];
    for (const run of known ? runs.filter((item) => !known.includes(mark(item))) : []) {
      await this.deps.push(await notice(run));
      pinged.push(run.key);
    }
    if (!known || known.length !== marks.length || known.some((item, index) => item !== marks[index])) await this.deps.cacheSet(cacheKey, marks);
    return pinged;
  }

  /** Every minute: pings, then a fill when the cron is on. The work window and every limit are checked inside the fill. */
  async tick(): Promise<void> {
    try {
      if (await this.deps.hasPushDevices()) {
        const runs = await this.deps.runs();
        await this.notifyWaiting(runs);
        await this.notifyStalled(runs);
        await this.notifyOwnerIssues(runs);
      }
    } catch (error) {
      console.error('[Orchestrator cron] Ping failed:', error instanceof Error ? error.message : 'unknown error');
    }
    const trigger = await this.deps.planWatch(await this.deps.tickets()).catch((error) => console.error('[Orchestrator cron] Plan watch failed:', error instanceof Error ? error.message : 'unknown error'));
    if (this.deps.dryRun && isRecord(trigger) && Array.isArray(trigger.keys)) console.warn(`[Orchestrator cron] dry run: would start the Plan-${String(trigger.sprint)} session (${String(trigger.kind)}) for ${trigger.keys.join(', ')}`);
    if ((await this.settings()).enabled) await this.runFill();
  }
}

export function startOrchestratorCron(cron: OrchestratorCron): () => void {
  const timer = setInterval(() => {
    cron.tick().catch((error) => console.error('[Orchestrator cron] Tick failed:', error instanceof Error ? error.message : 'unknown error'));
  }, TICK_MS);
  timer.unref();
  return () => clearInterval(timer);
}

export const CRON_CACHE = CACHE;
