import { WIB_OFFSET_MS, wibDay } from './duet-plan';

export const WORK_START_MIN = 8 * 60;
export const WORK_END_MIN = 22 * 60 + 45;
export const MAX_SCORE_DAYS = 31;
const GRADE_ORDER = ['A', 'B', 'C', 'D'];

export interface ScoreLead { state: string; hours: number; count: number }

export interface ScoreMetrics {
  judgeGrade: string | null;
  needYou: number;
  claimsCorrected: number | null;
  laptopInterventions: number | null;
  qaUtilisation: number;
  leadTimes: ScoreLead[];
  quotaUsed: number | null;
}

export interface ScoreDay extends ScoreMetrics { date: string }

export interface ScoreRows {
  grades: Array<string | null>;
  needYou: number;
  ownerMessages: number;
  claims: { total: number; corrected: number };
  qaJobs: Array<{ startedAt: Date; finishedAt: Date | null }>;
  statusMoves: Array<{ ticketKey: string; target: string; finishedAt: Date }>;
  turns: number | null;
}

export const dayRange = (date: string) => {
  const start = Date.parse(`${date}T00:00:00Z`) - WIB_OFFSET_MS;
  return { start: new Date(start), end: new Date(start + 24 * 3600_000) };
};

const busyMinutes = (jobs: ScoreRows['qaJobs'], date: string, now: Date) => {
  const { start } = dayRange(date);
  const from = start.getTime() + WORK_START_MIN * 60_000;
  const to = start.getTime() + WORK_END_MIN * 60_000;
  const spans = jobs
    .map((job) => [Math.max(job.startedAt.getTime(), from), Math.min((job.finishedAt ?? now).getTime(), to)] as const)
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let edge = from;
  for (const [a, b] of spans) {
    const begin = Math.max(a, edge);
    if (b > begin) total += b - begin;
    edge = Math.max(edge, b);
  }
  return total / 60_000;
};

const leadTimes = (moves: ScoreRows['statusMoves'], date: string): ScoreLead[] => {
  const byTicket = new Map<string, ScoreRows['statusMoves']>();
  for (const move of [...moves].sort((a, b) => a.finishedAt.getTime() - b.finishedAt.getTime())) byTicket.set(move.ticketKey, [...byTicket.get(move.ticketKey) ?? [], move]);
  const sums = new Map<string, { ms: number; count: number }>();
  for (const list of byTicket.values()) {
    for (let index = 1; index < list.length; index += 1) {
      if (wibDay(list[index].finishedAt) !== date) continue;
      const item = sums.get(list[index - 1].target) ?? { ms: 0, count: 0 };
      sums.set(list[index - 1].target, { ms: item.ms + list[index].finishedAt.getTime() - list[index - 1].finishedAt.getTime(), count: item.count + 1 });
    }
  }
  return [...sums].map(([state, item]) => ({ state, hours: Math.round(item.ms / 3_600_000 / item.count * 10) / 10, count: item.count })).sort((a, b) => a.state.localeCompare(b.state));
};

export function computeScore(date: string, rows: ScoreRows, now: Date): ScoreDay {
  const graded = rows.grades.filter((grade): grade is string => !!grade && GRADE_ORDER.includes(grade));
  const worst = graded.length ? GRADE_ORDER[Math.max(...graded.map((grade) => GRADE_ORDER.indexOf(grade)))] : null;
  const utilisation = busyMinutes(rows.qaJobs, date, now) / (WORK_END_MIN - WORK_START_MIN);
  return {
    date,
    judgeGrade: worst,
    needYou: rows.needYou,
    claimsCorrected: rows.claims.total ? rows.claims.corrected : null,
    laptopInterventions: rows.ownerMessages,
    qaUtilisation: Math.round(utilisation * 100) / 100,
    leadTimes: leadTimes(rows.statusMoves, date),
    quotaUsed: rows.turns,
  };
}

export interface ScoreSource {
  rows(date: string): Promise<ScoreRows>;
  cached(date: string): Promise<ScoreMetrics | null>;
  save(date: string, metrics: ScoreMetrics): Promise<unknown>;
}

export async function duetScore(source: ScoreSource, days: number, now: Date): Promise<ScoreDay[]> {
  const count = Math.min(Math.max(Math.floor(days) || 7, 1), MAX_SCORE_DAYS);
  const today = wibDay(now);
  const out: ScoreDay[] = [];
  for (let back = 0; back < count; back += 1) {
    const date = wibDay(new Date(Date.parse(`${today}T12:00:00Z`) - back * 24 * 3600_000));
    const settled = date < wibDay(new Date(now.getTime() - 48 * 3600_000));
    const kept = settled ? await source.cached(date) : null;
    if (kept) {
      out.push({ ...kept, date });
      continue;
    }
    const { date: _date, ...metrics } = computeScore(date, await source.rows(date), now);
    if (settled) await source.save(date, metrics).catch(() => undefined);
    out.push({ date, ...metrics });
  }
  return out;
}
