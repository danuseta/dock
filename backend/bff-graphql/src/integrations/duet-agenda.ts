import { OrchestratorInputError } from './orchestrator';
import { WIB_OFFSET_MS, isDoneStatus, type BoardTicket } from './duet-plan';
import { prSide } from './conductor-gates';

export interface DuetDaily { enabled: boolean; startHour: number; workDays: number[]; showOnHome: boolean; template: string }
export interface AgendaItem { label: string; href: string | null }
export const AGENDA_LISTS = ['due', 'myPrsWaiting', 'reviewsOwed', 'qaQueue', 'openDecisions', 'blockers'] as const;
export type AgendaList = typeof AGENDA_LISTS[number];
export type AgendaData = Record<AgendaList, AgendaItem[]>;
export interface AgendaLine { text: string; items: AgendaItem[] }
export interface Agenda { date: string; text: string; lines: AgendaLine[]; empty: boolean }

export const DUET_DAILY_KEY = 'duetDaily';
export const EMPTY_AGENDA = 'Hari ini kosong, nggak ada yang nunggu lo.';
export const DEFAULT_AGENDA_TEMPLATE = '## Agenda {{date}}\nDue hari ini: {{due}}\nPR gue nunggu reviewer: {{myPrsWaiting}}\nReview yang gue utang: {{reviewsOwed}}\nQA: {{qaQueue}}\nKeputusan: {{openDecisions}}\nBlocker: {{blockers}}';
export const DEFAULT_DUET_DAILY: DuetDaily = { enabled: true, startHour: 9, workDays: [1, 2, 3, 4, 5], showOnHome: true, template: DEFAULT_AGENDA_TEMPLATE };

const MAX_TEMPLATE = 2000;
const MAX_ITEMS = 10;
const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const hourOk = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 22;
const daysOf = (value: unknown): number[] | null => {
  if (!Array.isArray(value)) return null;
  const days = [...new Set(value)].filter((day): day is number => typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 7).sort();
  return days.length === value.length ? days : null;
};

export function readDuetDaily(raw: string | null | undefined): DuetDaily {
  let value: unknown = null;
  try {
    value = raw ? JSON.parse(raw) : null;
  } catch {
    value = null;
  }
  if (!isRecord(value)) return { ...DEFAULT_DUET_DAILY };
  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : DEFAULT_DUET_DAILY.enabled,
    startHour: hourOk(value.startHour) ? value.startHour : DEFAULT_DUET_DAILY.startHour,
    workDays: daysOf(value.workDays) ?? DEFAULT_DUET_DAILY.workDays,
    showOnHome: typeof value.showOnHome === 'boolean' ? value.showOnHome : DEFAULT_DUET_DAILY.showOnHome,
    template: typeof value.template === 'string' && value.template.trim() ? value.template.slice(0, MAX_TEMPLATE) : DEFAULT_DUET_DAILY.template,
  };
}

export function validateDuetDaily(input: unknown): DuetDaily {
  if (!isRecord(input)) throw new OrchestratorInputError('Daily session settings are required');
  if (typeof input.enabled !== 'boolean' || typeof input.showOnHome !== 'boolean') throw new OrchestratorInputError('enabled and showOnHome must be true or false');
  if (!hourOk(input.startHour)) throw new OrchestratorInputError('startHour must be a whole hour from 0 to 22');
  const workDays = daysOf(input.workDays);
  if (!workDays || !workDays.length) throw new OrchestratorInputError('workDays must be days 1 (Monday) to 7 (Sunday), at least one');
  const template = typeof input.template === 'string' ? input.template.trim() : '';
  if (!template) throw new OrchestratorInputError('template is required');
  if (template.length > MAX_TEMPLATE) throw new OrchestratorInputError(`template holds at most ${MAX_TEMPLATE} characters`);
  return { enabled: input.enabled, startHour: input.startHour, workDays, showOnHome: input.showOnHome, template };
}

const wibParts = (now: Date) => {
  const shifted = new Date(now.getTime() + WIB_OFFSET_MS);
  return { date: shifted.toISOString().slice(0, 10), hour: shifted.getUTCHours(), day: shifted.getUTCDay() || 7 };
};

export const agendaDate = (date: string) => {
  const day = new Date(`${date}T00:00:00Z`);
  return `${DAYS[day.getUTCDay()]} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`;
};

export function dailyDue(settings: DuetDaily, now: Date, lastDay: string | null): boolean {
  if (!settings.enabled) return false;
  const { date, hour, day } = wibParts(now);
  return lastDay !== date && settings.workDays.includes(day) && hour >= settings.startHour;
}

const linkOf = (item: AgendaItem) => (item.href ? `[${item.label}](${item.href})` : item.label);

export function buildAgenda(template: string, data: AgendaData, date: string): Agenda {
  if (AGENDA_LISTS.every((list) => !data[list].length)) return { date, text: EMPTY_AGENDA, lines: [{ text: EMPTY_AGENDA, items: [] }], empty: true };
  const lines: AgendaLine[] = [];
  const text: string[] = [];
  for (const line of template.split(/\r?\n/)) {
    const lists = [...line.matchAll(PLACEHOLDER)].map((match) => match[1]).filter((name): name is AgendaList => (AGENDA_LISTS as readonly string[]).includes(name));
    if (lists.length && lists.every((list) => !data[list].length)) continue;
    const fill = (link: boolean) => line.replace(PLACEHOLDER, (whole, name: string) => {
      if (name === 'date') return agendaDate(date);
      if (!(AGENDA_LISTS as readonly string[]).includes(name)) return whole;
      return data[name as AgendaList].slice(0, MAX_ITEMS).map((item) => (link ? linkOf(item) : item.label)).join(', ');
    });
    text.push(fill(true));
    lines.push({ text: fill(false), items: lists.flatMap((list) => data[list].slice(0, MAX_ITEMS)) });
  }
  return { date, text: text.join('\n'), lines, empty: false };
}

export interface AgendaThread { kind: string; state: string; title: string; url: string; tickets: string[] }
export interface AgendaQaJob { ticketKey: string | null; state: string }
export interface AgendaInput { date: string; board: { tickets: BoardTicket[]; deadline: string | null } | null; threads: AgendaThread[]; qaJobs: AgendaQaJob[]; guesses: Array<{ key: string; count: number }> }

const ticketLink = (key: string) => `/detail/${encodeURIComponent(key)}`;
const OWED = new Set(['REVIEW_ASKED', 'YOURS_IN_PROGRESS']);

export function agendaFrom(input: AgendaInput): AgendaData {
  const tickets = input.board?.tickets ?? [];
  const deadline = input.board?.deadline ? wibParts(new Date(input.board.deadline)).date : null;
  const due = deadline && deadline <= input.date ? tickets.filter((ticket) => !isDoneStatus(ticket.status) && !ticket.waitsOn.length) : [];
  const number = (key: string) => key.split('-')[1] ?? key;
  return {
    due: due.map((ticket) => ({ label: ticket.key, href: ticketLink(ticket.key) })),
    myPrsWaiting: tickets.flatMap((ticket) => (ticket.reviewWait?.prs ?? []).map((url) => ({ label: `PR ${(prSide(url) ?? '').toUpperCase()} ${number(ticket.key)}`.replace(/\s+/g, ' '), href: url }))),
    reviewsOwed: input.threads.filter((thread) => thread.kind === 'pr' && OWED.has(thread.state)).map((thread) => ({ label: thread.tickets[0] ?? thread.title.slice(0, 60), href: thread.url })),
    qaQueue: input.qaJobs.filter((job) => job.ticketKey).map((job) => ({ label: `${job.ticketKey} ${job.state === 'running' ? 'jalan' : 'antre'}`, href: `/qa-queue?key=${encodeURIComponent(job.ticketKey!)}` })),
    openDecisions: input.guesses.map((item) => ({ label: `${item.key} (${item.count} GUESS)`, href: '/decisions' })),
    blockers: tickets.filter((ticket) => ticket.waitKeys.length && !isDoneStatus(ticket.status)).map((ticket) => ({ label: `${ticket.key} nunggu ${ticket.waitKeys.join(', ')}`, href: ticketLink(ticket.key) })),
  };
}
