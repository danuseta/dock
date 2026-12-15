export interface DuetAgendaItem { label: string; href: string | null }
export interface DuetAgenda { date: string; text: string; empty: boolean; showOnHome: boolean; lines: Array<{ text: string; items: DuetAgendaItem[] }> }
export interface DuetDaily { enabled: boolean; startHour: number; workDays: number[]; showOnHome: boolean; template: string }
export interface StartDecisionView { ticketKey: string; answer: string | null; reason: string | null; dependsOn: string | null; dependsOnStatus: string | null; by: string | null; at: string | null }

export const DEFAULT_AGENDA_TEMPLATE = '## Agenda {{date}}\nDue hari ini: {{due}}\nPR gue nunggu reviewer: {{myPrsWaiting}}\nReview yang gue utang: {{reviewsOwed}}\nQA: {{qaQueue}}\nKeputusan: {{openDecisions}}\nBlocker: {{blockers}}';
export const AGENDA_PLACEHOLDERS = ['date', 'due', 'myPrsWaiting', 'reviewsOwed', 'qaQueue', 'openDecisions', 'blockers'];
export const WEEK_DAYS = [['1', 'Mon'], ['2', 'Tue'], ['3', 'Wed'], ['4', 'Thu'], ['5', 'Fri'], ['6', 'Sat'], ['7', 'Sun']];

export const workDaysText = (days: number[]) => (days.join(',') === '1,2,3,4,5' ? 'Mon–Fri' : WEEK_DAYS.filter(([day]) => days.includes(Number(day))).map(([, name]) => name).join(', '));

/** The parts of an agenda line: plain text and its items as links, in order. */
export function agendaParts(line: { text: string; items: DuetAgendaItem[] }): Array<string | DuetAgendaItem> {
  const parts: Array<string | DuetAgendaItem> = [];
  let rest = line.text.replace(/^#+\s*/, '');
  for (const item of line.items) {
    const at = rest.indexOf(item.label);
    if (at < 0) continue;
    if (at > 0) parts.push(rest.slice(0, at));
    parts.push(item);
    rest = rest.slice(at + item.label.length);
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Which start paths read the answer and what each does with it. */
export function readBy(decision: Pick<StartDecisionView, 'answer' | 'dependsOn'>): string {
  if (decision.answer === 'hold') return `Cron: waits · manual start: told it waits${decision.dependsOn ? ` on ${decision.dependsOn}` : ''}`;
  if (decision.answer === 'stacked') return `Cron: starts it stacked on ${decision.dependsOn} · manual start: allowed, stacked`;
  return 'Cron: starts it · manual start: allowed';
}
