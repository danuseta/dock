import { type LucideIcon, AlertTriangle, Clock, FlaskConical, Gauge, GraduationCap, Hand, ShieldCheck } from 'lucide-react';
import type { DuetScoreDay } from './types';

export interface Tile { key: string; label: string; icon: LucideIcon; today: string; average: string | null }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const average = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
const round = (value: number) => String(Math.round(value * 10) / 10);
const shortDate = (date: string) => {
  const [, month, day] = date.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1] ?? ''}`.trim();
};

export const hoursOf = (day: DuetScoreDay) => {
  const count = day.leadTimes.reduce((sum, lead) => sum + lead.count, 0);
  return count ? day.leadTimes.reduce((sum, lead) => sum + lead.hours * lead.count, 0) / count : null;
};

export const countTile = (key: string, label: string, icon: LucideIcon, days: DuetScoreDay[], pick: (day: DuetScoreDay) => number | null, format: (value: number) => string = round): Tile | null => {
  const today = pick(days[0]);
  if (today === null) return null;
  const mean = average(days.map(pick).filter((value): value is number => value !== null));
  return { key, label, icon, today: format(today), average: mean === null ? null : format(mean) };
};

export function scoreTiles(days: DuetScoreDay[]): Tile[] {
  if (!days.length) return [];
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  const graded = days.find((day) => day.judgeGrade);
  const grade: Tile | null = graded ? { key: 'judge', label: 'Judge grade', icon: GraduationCap, today: `${graded.judgeGrade} · ${shortDate(graded.date)}`, average: null } : null;
  return [
    grade,
    countTile('needYou', 'Needs you', AlertTriangle, days, (day) => day.needYou),
    countTile('claims', 'Claims corrected', ShieldCheck, days, (day) => day.claimsCorrected),
    countTile('laptop', 'Your messages', Hand, days, (day) => day.laptopInterventions),
    countTile('qa', 'QA slot use', FlaskConical, days, (day) => day.qaUtilisation, percent),
    countTile('lead', 'Lead time (h)', Clock, days, hoursOf),
    countTile('quota', 'Turns today', Gauge, days, (day) => day.quotaUsed),
  ].filter((tile): tile is Tile => tile !== null);
}
