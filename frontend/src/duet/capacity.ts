import type { DuetCapacityRow } from './types';

export const clock = (iso: string | null): string => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }) : '');

export const lateRows = (rows: DuetCapacityRow[]): DuetCapacityRow[] => rows.filter((row) => row.warnings.length > 0);

export const slotSpan = (startAt: string, endAt: string, now: string, offAt: string): { left: number; width: number } => {
  const from = Date.parse(now);
  const to = Math.max(Date.parse(`${now.slice(0, 10)}T${offAt}:00+07:00`), Date.parse(endAt), from + 3600_000);
  const total = to - from;
  const left = Math.max(Date.parse(startAt) - from, 0) / total;
  return { left: Math.min(left * 100, 100), width: Math.max(Math.min((Date.parse(endAt) - Math.max(Date.parse(startAt), from)) / total, 1 - left) * 100, 2) };
};
