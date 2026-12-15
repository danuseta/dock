import { LIMIT_WAIT_MS, isUsageLimit } from './auto-review';

export { isUsageLimit };

export const MAX_LIMIT_RESUMES = 3;
export const LOW_QUOTA_PERCENT = 20;
const RESET_GRACE_MS = 60_000;
const MAX_WAIT_MS = 8 * 24 * 3600_000;
const DAY_MS = 24 * 3600_000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const RELATIVE = /\bin\s+(?:(\d+)\s*(?:hours?|hrs?|h)\b)?(?:\s*(?:,|and)?\s*(\d+)\s*(?:minutes?|mins?|m)\b)?/i;
const RESET = /resets?\s+(?:(?:on\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+)?(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([^)]+)\))?/i;

interface Wall { year: number; month: number; day: number; hour: number; minute: number }

function wall(zone: string, at: number): Wall | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(at));
    const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
    return { year: part('year'), month: part('month') - 1, day: part('day'), hour: part('hour'), minute: part('minute') };
  } catch {
    return null;
  }
}

const asUtc = (value: Wall) => Date.UTC(value.year, value.month, value.day, value.hour, value.minute);

export function limitResetAt(text: string | null | undefined, now: Date): Date {
  const fallback = new Date(now.getTime() + LIMIT_WAIT_MS);
  const relative = RELATIVE.exec(text ?? '');
  if (relative && (relative[1] || relative[2])) {
    const wait = (Number(relative[1] ?? 0) * 60 + Number(relative[2] ?? 0)) * 60_000;
    return wait > 0 && wait <= MAX_WAIT_MS ? new Date(now.getTime() + wait + RESET_GRACE_MS) : fallback;
  }
  const match = RESET.exec(text ?? '');
  if (!match) return fallback;
  const [, monthName, dayText, hourText, minuteText, meridiem, zoneText] = match;
  let hour = Number(hourText);
  const minute = minuteText ? Number(minuteText) : 0;
  if (meridiem) {
    if (hour < 1 || hour > 12) return fallback;
    hour = (hour % 12) + (meridiem.toLowerCase() === 'pm' ? 12 : 0);
  } else if (!minuteText || hour > 23) return fallback;
  const zone = zoneText && wall(zoneText.trim(), now.getTime()) ? zoneText.trim() : 'UTC';
  const here = wall(zone, now.getTime());
  if (!here) return fallback;
  const month = monthName ? MONTHS.indexOf(monthName.slice(0, 3).toLowerCase()) : here.month;
  if (month < 0) return fallback;
  const offset = asUtc(here) - Math.floor(now.getTime() / 60_000) * 60_000;
  const build = (year: number, day: number) => asUtc({ year, month, day, hour, minute }) - offset;
  let at = build(here.year, dayText ? Number(dayText) : here.day);
  if (at <= now.getTime()) at = dayText ? build(here.year + 1, Number(dayText)) : at + DAY_MS;
  if (at - now.getTime() > MAX_WAIT_MS) return fallback;
  return new Date(at + RESET_GRACE_MS);
}

export interface QuotaWindow { usedPercentage: number; resetsAt: Date | null }

export function quotaLeft(window: QuotaWindow | null | undefined, now: Date): number | null {
  if (!window || (window.resetsAt && window.resetsAt.getTime() <= now.getTime())) return null;
  return Math.max(0, 100 - window.usedPercentage);
}

export function dailyShare(window: QuotaWindow | null | undefined, now: Date): number | null {
  const left = quotaLeft(window, now);
  if (left === null) return null;
  const days = window?.resetsAt ? Math.max(1, Math.ceil((window.resetsAt.getTime() - now.getTime()) / DAY_MS)) : 1;
  return Math.round((left / days) * 10) / 10;
}

const ROUTINE_KINDS = new Set(['conductor.job-finished', 'conductor.slot-free', 'duet.reconcile-diff']);
const ROUTINE_MACHINE_KINDS = new Set(['github.docs-merged', 'machine.load-high', 'machine.load-ok', 'conductor.interrupted']);

const parsed = (payload: string | null | undefined): Record<string, unknown> | null => {
  try {
    const value = JSON.parse(payload ?? 'null') as unknown;
    return value && typeof value === 'object' ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
};

interface WakeEvent { source: string; kind: string; payload?: string | null }

export function routineEvent(event: WakeEvent): boolean {
  const payload = parsed(event.payload);
  if (event.kind === 'session.turn-done') return payload?.asks === false;
  if (event.kind === 'conductor.job-finished') return payload?.state !== 'failed';
  if (ROUTINE_KINDS.has(event.kind)) return true;
  return event.source === 'Machine' && ROUTINE_MACHINE_KINDS.has(event.kind) && !!payload && payload.level !== 'need-you';
}

export function quotaHold(window: QuotaWindow | null | undefined, now: Date, events: WakeEvent[]): string | null {
  const left = quotaLeft(window, now);
  if (left === null || left >= LOW_QUOTA_PERCENT || events.length === 0 || !events.every(routineEvent)) return null;
  return `${Math.round(left)}% of the weekly quota is left (${dailyShare(window, now)}% a day): routine events are marked read and left to the reconciler and triage`;
}
