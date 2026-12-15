import { wibDay } from './duet-plan';

export const DEFAULT_OFF_AT = '23:00';
export const DEFAULT_QA_MINUTES = 25;
const MAX_RUN_MINUTES = 360;
const OFF_AT = /^([01]\d|2[0-3]):[0-5]\d$/;

export const readOffAt = (value: unknown): string => (typeof value === 'string' && OFF_AT.test(value.trim()) ? value.trim() : DEFAULT_OFF_AT);

export interface ScheduleTicket { key: string; state: string; mergeOrder: number | null; mergeReady: boolean; waitsOn: string[] }
export interface ScheduleInput {
  now: Date;
  offAt: string;
  active: { key: string; remainingMinutes: number } | null;
  queue: string[];
  tickets: ScheduleTicket[];
  averages: Record<string, number>;
  defaultMinutes?: number;
  quotaLow?: boolean;
}
export interface ScheduleSlot { key: string; startAt: string; endAt: string; running: boolean }
export interface ScheduleRow { key: string; state: string; etaAt: string | null; minutes: number | null; position: number | null; warnings: string[] }
export interface Schedule { offAt: string; now: string; slots: ScheduleSlot[]; rows: ScheduleRow[] }

export function averageMinutes(runs: Array<{ startedAt: string | null; finishedAt: string | null }>): number | null {
  const minutes = runs.map((run) => (Date.parse(run.finishedAt ?? '') - Date.parse(run.startedAt ?? '')) / 60_000).filter((value) => Number.isFinite(value) && value > 0 && value <= MAX_RUN_MINUTES);
  return minutes.length ? Math.round(minutes.reduce((sum, value) => sum + value, 0) / minutes.length) : null;
}

export const remainingMinutes = (average: number, elapsed: number): number => Math.max(average - elapsed, average * 0.25);

export function offTime(now: Date, offAt: string): Date {
  return new Date(`${wibDay(now)}T${readOffAt(offAt)}:00+07:00`);
}

export function schedule(input: ScheduleInput): Schedule {
  const off = offTime(input.now, input.offAt);
  const offAt = readOffAt(input.offAt);
  const fallback = input.defaultMinutes ?? DEFAULT_QA_MINUTES;
  const known = new Set(input.tickets.map((ticket) => ticket.key));
  const minutesOf = (key: string) => input.averages[key] ?? fallback;
  const slots: ScheduleSlot[] = [];
  const etas = new Map<string, { at: Date; minutes: number; position: number }>();
  let cursor = input.now.getTime();
  let position = 0;
  const place = (key: string, minutes: number, running: boolean) => {
    const start = cursor;
    cursor += minutes * 60_000;
    position += 1;
    slots.push({ key, startAt: new Date(start).toISOString(), endAt: new Date(cursor).toISOString(), running });
    etas.set(key, { at: new Date(cursor), minutes, position });
  };
  if (input.active) place(input.active.key, Math.max(input.active.remainingMinutes, 0), true);
  const queued = input.queue.filter((key, index, all) => key !== input.active?.key && all.indexOf(key) === index);
  for (const key of queued) place(key, minutesOf(key), false);
  const unplaced = (match: (ticket: ScheduleTicket) => boolean) => input.tickets.filter((ticket) => !etas.has(ticket.key) && match(ticket));
  const merged = unplaced((ticket) => ticket.state === 'uat-merged').sort((a, b) => a.key.localeCompare(b.key));
  const ready = unplaced((ticket) => ticket.state === 'review' && ticket.mergeReady).sort((a, b) => (a.mergeOrder ?? Infinity) - (b.mergeOrder ?? Infinity) || a.key.localeCompare(b.key));
  for (const ticket of [...merged, ...ready]) place(ticket.key, minutesOf(ticket.key), false);
  const rows = input.tickets.map((ticket): ScheduleRow => {
    const warnings: string[] = [];
    const eta = etas.get(ticket.key) ?? null;
    if (ticket.waitsOn.length) warnings.push(`Waits on ${ticket.waitsOn.join(', ')}`);
    const before = ticket.mergeOrder === null ? [] : input.tickets.filter((other) => other.mergeOrder !== null && other.mergeOrder < (ticket.mergeOrder as number) && !other.mergeReady);
    if (before.length && (ticket.state === 'review' || ticket.state === 'build')) warnings.push(`Merge order: waits for ${before.map((other) => other.key).join(', ')}`);
    if (eta && eta.at.getTime() > off.getTime()) warnings.push(`Won't finish before ${offAt}`);
    if (eta && input.quotaLow) warnings.push('Weekly quota is low');
    return { key: ticket.key, state: ticket.state, etaAt: eta ? eta.at.toISOString() : null, minutes: eta?.minutes ?? null, position: eta?.position ?? null, warnings };
  });
  for (const key of etas.keys()) if (!known.has(key)) rows.push({ key, state: 'qa', etaAt: etas.get(key)!.at.toISOString(), minutes: etas.get(key)!.minutes, position: etas.get(key)!.position, warnings: etas.get(key)!.at.getTime() > off.getTime() ? [`Won't finish before ${offAt}`] : [] });
  return { offAt, now: input.now.toISOString(), slots, rows: rows.sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.key.localeCompare(b.key)) };
}
