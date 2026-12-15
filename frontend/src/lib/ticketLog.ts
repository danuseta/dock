export interface TicketLogEntry { at: string; stage: string; text: string; source: string }
export interface TicketLog { key: string; stage: string; entries: TicketLogEntry[] }

export const LOG_FILTERS = ['jira', 'plan', 'code', 'decide', 'review', 'qa', 'pr'] as const;
export const TIME_STAGES = ['jira', 'plan', 'code', 'review', 'qa', 'pr'] as const;

export const stageLabel = (stage: string) => (stage === 'qa' || stage === 'pr' ? stage.toUpperCase() : stage);

const pad = (value: number) => String(value).padStart(2, '0');

export const dayOf = (at: string) => {
  const date = new Date(at);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

export const clockOf = (at: string) => {
  const date = new Date(at);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export const logDays = (entries: TicketLogEntry[]) => [...new Set(entries.map((entry) => dayOf(entry.at)))].sort().reverse();

export const entriesOn = (entries: TicketLogEntry[], day: string) => entries.filter((entry) => dayOf(entry.at) === day);

export function stageTimes(entries: TicketLogEntry[]): { total: number; stages: Array<{ stage: string; ms: number }> } {
  const sorted = [...entries].sort((a, b) => a.at.localeCompare(b.at));
  const spent = new Map<string, number>();
  let running: string | null = null;
  sorted.forEach((entry, index) => {
    if (entry.stage !== 'decide') running = entry.stage;
    const next = sorted[index + 1];
    if (!next || !running) return;
    spent.set(running, (spent.get(running) ?? 0) + Math.max(0, Date.parse(next.at) - Date.parse(entry.at)));
  });
  const total = sorted.length > 1 ? Date.parse(sorted[sorted.length - 1].at) - Date.parse(sorted[0].at) : 0;
  const order = [...TIME_STAGES, ...[...spent.keys()].filter((stage) => !(TIME_STAGES as readonly string[]).includes(stage))];
  return { total, stages: order.filter((stage) => spent.has(stage)).map((stage) => ({ stage, ms: spent.get(stage) ?? 0 })) };
}

export const formatTotal = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

export const formatClock = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  return `${Math.floor(minutes / 60)}:${pad(minutes % 60)}`;
};

export function logText(log: Pick<TicketLog, 'key' | 'stage'>, day: string, entries: TicketLogEntry[]): string {
  const times = stageTimes(entries);
  return [
    `${log.key} · ${day} · stage ${stageLabel(log.stage)} · total ${formatTotal(times.total)}`,
    ...entries.map((entry) => `${clockOf(entry.at)}  ${stageLabel(entry.stage).padEnd(7)}${entry.text}  (${entry.source})`),
    `Time per stage: ${times.stages.map((item) => `${stageLabel(item.stage)} ${formatClock(item.ms)}`).join(', ')}`,
  ].join('\n');
}
