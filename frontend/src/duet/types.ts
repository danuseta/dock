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

export interface DuetMessage {
  id: string;
  role: string;
  level: string;
  text: string;
  at: string;
  actions: MessageAction[];
  resolved: string | null;
  unseen: boolean;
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
}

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

export const firstUnseenId = (messages: DuetMessage[]) => messages.find((message) => message.unseen)?.id ?? null;

export type ActionTarget = { kind: 'navigate'; to: string } | { kind: 'external'; to: string } | { kind: 'answer' };

export const actionTarget = (action: Pick<MessageAction, 'href'>): ActionTarget => (action.href ? (action.href.startsWith('/') ? { kind: 'navigate', to: action.href } : { kind: 'external', to: action.href }) : { kind: 'answer' });
