import { wibDay } from './duet-plan';
import { duetScore, MAX_SCORE_DAYS, type ScoreDay, type ScoreSource } from './duet-score';

export const RETRO_TTL_MS = 10 * 60_000;
export const QA_USE_GATE = 0.7;
const DAY_MS = 24 * 3600_000;
const GRADE_ORDER = ['A', 'B', 'C', 'D'];
const HOLD = /^held\b/i;
const isHold = (action: RetroAction) => HOLD.test(action.result) || /^Refused /.test(action.did);
const FAILED = /^failed\b/i;

export interface RetroAction { did: string; result: string; at: Date }
export interface RetroSource { score: ScoreSource; actions(since: Date): Promise<RetroAction[]> }

export interface RetroWeek {
  from: string;
  to: string;
  needYou: number;
  claimsCorrected: number;
  ownerMessages: number;
  qaUtilisation: number | null;
  judgeGrade: string | null;
  turns: number;
  held: number;
  failed: number;
  undone: number;
}
export interface RetroReason { reason: string; count: number }
export interface Retro { weekStart: string; current: RetroWeek; previous: RetroWeek; holdReasons: RetroReason[]; changes: string[] }

const shift = (date: string, days: number) => wibDay(new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY_MS));
const span = (start: string) => ({ from: start, to: shift(start, 6) });
const inside = (date: string, range: { from: string; to: string }) => date >= range.from && date <= range.to;
const sum = (values: Array<number | null>) => values.reduce<number>((total, value) => total + (value ?? 0), 0);

export const reasonOf = (result: string) => result.replace(/^[a-z-]+:\s*/i, '').toLowerCase().replace(/\b[a-z]+-\d+\b/g, '#').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 80);

function week(range: { from: string; to: string }, days: ScoreDay[], actions: RetroAction[]): RetroWeek {
  const rows = days.filter((day) => inside(day.date, range));
  const mine = actions.filter((action) => inside(wibDay(action.at), range));
  const graded = rows.map((day) => day.judgeGrade).filter((grade): grade is string => !!grade && GRADE_ORDER.includes(grade));
  return {
    ...range,
    needYou: sum(rows.map((day) => day.needYou)),
    claimsCorrected: sum(rows.map((day) => day.claimsCorrected)),
    ownerMessages: sum(rows.map((day) => day.laptopInterventions)),
    qaUtilisation: rows.length ? Math.round(sum(rows.map((day) => day.qaUtilisation)) / rows.length * 100) / 100 : null,
    judgeGrade: graded.length ? GRADE_ORDER[Math.max(...graded.map((grade) => GRADE_ORDER.indexOf(grade)))] : null,
    turns: sum(rows.map((day) => day.quotaUsed)),
    held: mine.filter(isHold).length,
    failed: mine.filter((action) => FAILED.test(action.result) || FAILED.test(action.did)).length,
    undone: mine.filter((action) => /^Undid /.test(action.did)).length,
  };
}

export function holdReasons(actions: RetroAction[], range: { from: string; to: string }): RetroReason[] {
  const counts = new Map<string, number>();
  for (const action of actions) {
    if (!inside(wibDay(action.at), range) || !isHold(action)) continue;
    const reason = reasonOf(action.result);
    if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return [...counts].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)).slice(0, 3);
}

export function changeLines(current: RetroWeek, previous: RetroWeek, reasons: RetroReason[]): string[] {
  const lines: string[] = [];
  const top = reasons[0];
  if (top && top.count >= 3) lines.push(`"${top.reason}" held ${top.count} ops this week: fix the cause or change the rule behind it.`);
  if (current.claimsCorrected > 0) lines.push(`${current.claimsCorrected} claims were corrected${previous.claimsCorrected ? ` (${previous.claimsCorrected} the week before)` : ''}: ask Duet to cite a tool result for every status it states.`);
  if (current.qaUtilisation !== null && current.qaUtilisation < QA_USE_GATE) lines.push(`The QA slot ran ${Math.round(current.qaUtilisation * 100)}% of work hours, under the ${Math.round(QA_USE_GATE * 100)}% target: check the QA queue and the reconciler.`);
  if (current.needYou > previous.needYou && current.needYou > 0) lines.push(`Needs-you messages rose from ${previous.needYou} to ${current.needYou}: add a policy for the question that repeats.`);
  if (current.undone >= 3) lines.push(`You undid ${current.undone} actions: put the ops you undo most behind an ask.`);
  if (current.failed >= 3) lines.push(`${current.failed} ops failed: read the failed rows in the action log.`);
  if (current.ownerMessages > previous.ownerMessages && current.ownerMessages > 0) lines.push(`You wrote ${current.ownerMessages} messages to Duet, up from ${previous.ownerMessages}: look for work Duet could take on its own.`);
  return lines.slice(0, 3);
}

export async function duetRetro(source: RetroSource, weekStart: string | null | undefined, now: Date): Promise<Retro> {
  const today = wibDay(now);
  const start = weekStart && /^\d{4}-\d{2}-\d{2}$/.test(weekStart) ? weekStart : shift(today, -6);
  const earliest = shift(start, -7);
  const back = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${earliest}T12:00:00Z`)) / DAY_MS) + 1;
  if (back > MAX_SCORE_DAYS) throw new RangeError(`weekStart is more than ${MAX_SCORE_DAYS - 14} days ago`);
  const [days, actions] = await Promise.all([duetScore(source.score, Math.max(back, 1), now), source.actions(new Date(Date.parse(`${earliest}T00:00:00Z`) - 7 * 3600_000))]);
  const current = week(span(start), days, actions);
  const previous = week(span(earliest), days, actions);
  const reasons = holdReasons(actions, span(start));
  return { weekStart: start, current, previous, holdReasons: reasons, changes: changeLines(current, previous, reasons) };
}

const memo = new Map<string, { at: number; value: Retro }>();

export async function memoRetro(key: string, now: Date, produce: () => Promise<Retro>): Promise<Retro> {
  const kept = memo.get(key);
  if (kept && now.getTime() - kept.at < RETRO_TTL_MS) return kept.value;
  const value = await produce();
  if (memo.size > 50) memo.clear();
  memo.set(key, { at: now.getTime(), value });
  return value;
}

export const clearRetroMemo = () => memo.clear();
