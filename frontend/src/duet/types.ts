export type PlanState = 'running' | 'queued' | 'blocked' | 'done';
export type EventSource = 'GitHub' | 'Jira' | 'Discord' | 'Session' | 'QA' | 'Machine' | 'You';
export type DuetState = 'none' | 'active' | 'paused' | 'unavailable';

export interface PlanItem {
  id: string;
  date: string;
  position: number;
  kind: string;
  ticketKey: string | null;
  title: string;
  why: string;
  after: string | null;
  weight: string;
  state: string;
  locked: boolean;
  session: string | null;
  sessionId: string | null;
  gate: string | null;
  mergeOrder: number | null;
  mergeText: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface DuetPlan {
  date: string;
  items: PlanItem[];
  workable: number;
  held: string[];
  changes: string[];
  updatedAt: string | null;
}

export interface MessageAction {
  id: string;
  label: string;
  primary: boolean;
  href: string | null;
  done?: string | null;
}

export interface DuetTable {
  columns: string[];
  rows: string[][];
}

export interface DuetQuote {
  id: string;
  role: string;
  text: string;
  at: string;
}

export interface DuetMessage {
  id: string;
  role: string;
  level: string;
  text: string;
  at: string;
  actions: MessageAction[];
  resolved: string | null;
  unseen: boolean;
  table?: DuetTable | null;
  replyTo?: DuetQuote | null;
}

export interface DuetAction {
  id: string;
  at: string;
  source: string;
  saw: string;
  did: string;
  result: string;
  ticketKey: string | null;
}

export interface DuetStatus {
  developer: string;
  state: DuetState | string;
  sessionId: string | null;
  paused: boolean;
  since: string | null;
  unseen: number;
  needsYou: number;
  promptVersion: string;
  actionsToday: number;
}

export interface ConductorLimits {
  heavy: number;
  qaSandboxes: number;
  maxLoad: number;
  minFreeRamGb: number;
  askBeforeMerge: boolean;
  mergeMethod: string;
}

export interface DuetSettings {
  model: string;
  effort: string;
  pushNotify: boolean;
  discordDm: boolean;
  discordUserId: string | null;
  mergeDocsSync: boolean;
  autoRfpAfterProof: boolean;
  autoStartAnyway: boolean;
  retryBrake: boolean;
  flakyQuarantine: boolean;
  qaAutoHeal: boolean;
  duetMcp: boolean;
  fsm: boolean;
  reconcile: boolean;
  reconcileWeekends: boolean;
  reliableEvents: boolean;
  turnCap: number;
  stopOps: boolean;
  clearQaLabels: boolean;
  qaPriority: boolean;
  shellOps: boolean;
  limitResume: boolean;
  quotaPlanner: boolean;
  autoGuess: boolean;
  escalation: boolean;
  needYouQuota: number;
  digestHours: number;
  ownerOverride: boolean;
  claimCritic: boolean;
  delegationCheck: boolean;
  schedule: boolean;
  riskRadar: boolean;
  workspaceOffAt: string;
  teamNudge: boolean;
  uatLiaison: boolean;
  uatLiaisonReply: boolean;
  roleSplit: boolean;
  plannerModel: string;
  crossCheck: string;
  dryRun: boolean;
  undo: boolean;
  proposeFix: boolean;
  retro: boolean;
  handsOff?: string[];
}

export interface DuetHealth {
  ok: boolean;
  problems: string[];
}

export type ProgressBucket = 'done' | 'running' | 'todo' | 'waiting';

export interface DuetProgressTicket {
  key: string;
  title: string;
  status: string;
  bucket: string;
  next: string | null;
  waitsOn: string[];
}

export interface DuetProgress {
  date: string;
  sprint: string | null;
  deadline: string | null;
  total: number;
  done: number;
  running: number;
  todo: number;
  waiting: number;
  percent: number;
  tickets: DuetProgressTicket[];
}

export interface DuetScoreLead {
  state: string;
  hours: number;
  count: number;
}

export interface DuetScoreDay {
  date: string;
  judgeGrade: string | null;
  needYou: number;
  claimsCorrected: number | null;
  laptopInterventions: number | null;
  qaUtilisation: number;
  leadTimes: DuetScoreLead[];
  quotaUsed: number | null;
}

export interface DuetPipelineDeploy { deployed: boolean; sha: string | null; summary: string }
export interface DuetPipelineTicket { key: string; title: string | null; state: string; since: string; reason: string; deploy?: DuetPipelineDeploy | null }
export interface DuetCapacitySlot { key: string; startAt: string; endAt: string; running: boolean }
export interface DuetCapacityRow { key: string; state: string; etaAt: string | null; minutes: number | null; position: number | null; warnings: string[] }
export interface DuetCapacity { enabled: boolean; offAt: string; now: string; slots: DuetCapacitySlot[]; rows: DuetCapacityRow[] }
export interface DuetRisk { enabled: boolean; total: number; done: number; byStatus: Array<{ status: string; count: number }>; atRisk: Array<{ key: string; level: string; reasons: string[] }> }
export interface DuetDraft { id: string; kind: string; ticketKey: string; channel: string; text: string; evidence: string | null; context: string; at: string; state: string; result: string | null }

export interface DuetDossier {
  ticketKey: string;
  triage: { cause: string; evidence: string; at: string } | null;
  decisions: Array<{ text: string; at: string }>;
  attempts: Array<{ what: string; at: string; result: string }>;
  qaRunId: string | null;
  qaVerdict: string | null;
  testedHeadBe: string | null;
  testedHeadFe: string | null;
}

export interface DuetClaim { id: string; ticketKey: string | null; text: string; evidenceRef: string | null; verified: boolean; critic: string | null; at: string }

export interface DuetQaControl {
  active: { key: string; runId: string; done: number; total: number; startedAt: string | null } | null;
  queue: Array<{ jobId: string; key: string; state: string; position: number; first: boolean; holdReason: string | null }>;
  preflight: { key: string; runId: string; ok: boolean; at: string | null; checks: Array<{ id: string; state: string; detail: string }> } | null;
  heals: Array<{ key: string; tc: string; service: string; at: string | null; ok: boolean }>;
  quarantined: Array<{ key: string; tcs: string[] }>;
  flakyQuarantine: boolean;
}

export interface DuetFeedItem { id: string; kind: string; ticketKey: string | null; result: string; at: string; undoable: boolean }

export interface DuetRetroWeek { from: string; to: string; needYou: number; claimsCorrected: number; ownerMessages: number; qaUtilisation: number | null; judgeGrade: string | null; turns: number; held: number; failed: number; undone: number }
export interface DuetRetro { weekStart: string; current: DuetRetroWeek; previous: DuetRetroWeek; holdReasons: Array<{ reason: string; count: number }>; changes: string[] }

export interface DuetAgentInfo {
  slug: string;
  model: string;
  effort: string;
  guardProfile: string;
  promptVersion: string;
  prompt: string;
  events: string[];
  gates: Array<{ name: string; detail: string }>;
  authority: Array<{ may: string; gate: string }>;
  instances: Array<{ developer: string; state: string; detail: string }>;
  settings: DuetSettings;
  limits: ConductorLimits;
  paused: boolean;
  health?: DuetHealth;
}

export type PlanFilter = 'all' | 'open' | 'waiting' | 'merge';
export const PLAN_FILTERS: Array<{ value: PlanFilter; label: string }> = [{ value: 'all', label: 'All' }, { value: 'open', label: 'Open' }, { value: 'waiting', label: 'Waiting' }, { value: 'merge', label: 'Merge order' }];
export const TIMELINE_SHOWN = 5;

export const matchesFilter = (item: PlanItem, filter: PlanFilter) => filter === 'all' || (filter === 'merge' ? item.mergeOrder !== null : filter === 'open' ? item.state !== 'done' : item.state === 'blocked' || item.kind === 'Waiting');

export const filterPlan = (items: PlanItem[], filter: PlanFilter) => {
  const shown = items.filter((item) => matchesFilter(item, filter));
  return filter === 'merge' ? shown.sort((left, right) => (left.mergeOrder ?? 0) - (right.mergeOrder ?? 0)) : shown;
};

export const moveTarget = (items: PlanItem[], id: string, toIndex: number): number | null => {
  const from = items.findIndex((item) => item.id === id);
  if (from < 0 || toIndex < 0 || toIndex >= items.length || toIndex === from || items[from].locked) return null;
  const step = toIndex > from ? 1 : -1;
  for (let index = from + step; index !== toIndex + step; index += step) if (items[index].locked) return null;
  return toIndex;
};

export const reorder = (items: PlanItem[], id: string, toIndex: number): PlanItem[] => {
  const from = items.findIndex((item) => item.id === id);
  if (from < 0) return items;
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(toIndex, 0, moved);
  return next.map((item, position) => ({ ...item, position }));
};

export const workableLine = (plan: Pick<DuetPlan, 'workable' | 'held'>) => ({ workable: `Workable today ${plan.workable}`, held: plan.held.length > 0 ? `held ${plan.held.length} (${plan.held.join(', ')})` : 'none held' });

export const openCount = (items: PlanItem[]) => items.filter((item) => item.state !== 'done').length;

export const quoteOf = (message: Pick<DuetMessage, 'id' | 'role' | 'text' | 'at'>): DuetQuote => ({ id: message.id, role: message.role, text: message.text, at: message.at });

export const quoteAuthor = (quote: Pick<DuetQuote, 'role'>) => (quote.role === 'user' ? 'You' : 'Duet');

export const quoteLine = (text: string) => text.replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();

export const messageAnchor = (id: string) => `duet-message-${id}`;

export const firstUnseenId = (messages: DuetMessage[]) => messages.find((message) => message.unseen)?.id ?? null;

export type ActionTarget = { kind: 'navigate'; to: string } | { kind: 'external'; to: string } | { kind: 'answer' };

export const actionTarget = (action: Pick<MessageAction, 'href'>): ActionTarget => (action.href ? (action.href.startsWith('/') ? { kind: 'navigate', to: action.href } : { kind: 'external', to: action.href }) : { kind: 'answer' });

export type StatusPill = 'running' | 'queued' | 'waiting' | 'done' | 'failed';
const PILL_WORDS: Record<string, StatusPill> = { running: 'running', jalan: 'running', queued: 'queued', antre: 'queued', waiting: 'waiting', nunggu: 'waiting', done: 'done', selesai: 'done', failed: 'failed', gagal: 'failed' };

/** Maps a Status cell (English or Indonesian) to a pill kind; anything else stays plain text. */
export const statusPill = (value: string): StatusPill | null => PILL_WORDS[value.trim().toLowerCase()] ?? null;

export const isStatusColumn = (name: string) => name.trim().toLowerCase() === 'status';

export const PILL_CLASS: Record<StatusPill, string> = {
  running: 'bg-status-open-bg text-status-open',
  queued: 'bg-surface-2 text-secondary-foreground',
  waiting: 'bg-status-warn-bg text-status-warn',
  done: 'bg-status-merged-bg text-status-merged',
  failed: 'bg-status-conflict-bg text-status-conflict',
};

export const BUCKET_PILL: Record<string, StatusPill> = { done: 'done', running: 'running', todo: 'queued', waiting: 'waiting' };

/** Whole days from today to a YYYY-MM-DD deadline, or null when there is no valid deadline. */
export const daysLeft = (deadline: string | null, now: Date = new Date()): number | null => {
  if (!deadline) return null;
  const end = new Date(`${deadline.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(end.getTime())) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((end.getTime() - today.getTime()) / 86400000);
};

export const deadlineLabel = (deadline: string | null, now: Date = new Date()): string | null => {
  const days = daysLeft(deadline, now);
  if (days === null) return null;
  if (days < 0) return `${-days} day${days === -1 ? '' : 's'} past the deadline`;
  if (days === 0) return 'Deadline today';
  return `${days} day${days === 1 ? '' : 's'} left`;
};

export const HEARTBEAT_MS = 5 * 60 * 1000;

export interface DuetPolicy {
  id: string;
  scope: string;
  text: string;
  priority: number;
  expiresAt: string | null;
  source: string;
  enabled: boolean;
  seeded: boolean;
  informational: boolean;
}

export interface DuetDigestItem {
  id: string;
  at: string;
  text: string;
  ticketKey: string | null;
}

export interface DuetDigestBucket {
  from: string;
  to: string;
  items: DuetDigestItem[];
}

export interface DuetPersona {
  name: string;
  voice: string;
  rules: string[];
}
