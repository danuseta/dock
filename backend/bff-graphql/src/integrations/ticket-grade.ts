import { createHash } from 'node:crypto';
import { splitAc } from './ac-scope';
import { ticketRepo } from './ticket-lint';

export const GRADE_CACHE = 'ticket-grade';
export const GRADE_HELD_TEXT = 'Held: needs fixes';
const ANYWAY_PREFIX = 'anyway:';
const MAX_REASON = 300;

export type GradeItemId = 'title' | 'story' | 'ac' | 'ux' | 'reference';
export interface GradeItem { id: GradeItemId; ok: boolean; text: string }
export interface RelevanceLine { n: number; text: string; fits: boolean; reason: string | null }
export interface AcRelevance { checked: boolean; lines: RelevanceLine[] }
export interface TicketGrade {
  key: string;
  ready: boolean;
  items: GradeItem[];
  relevance: AcRelevance;
  gradedAt: string;
  startAnyway: boolean;
  held: boolean;
}
export interface GradeInput {
  key: string;
  title: string;
  userStory?: string | null;
  acceptanceCriteria?: string | null;
  description?: string | null;
  problemDefinition?: string | null;
  reference?: string | null;
  developerContext?: string | null;
  figmaUrl?: string | null;
}
export interface JudgeVerdict { n: number; fits: boolean; reason: string | null }
export type RelevanceJudge = (input: { key: string; title: string; userStory: string; lines: string[] }) => Promise<JudgeVerdict[] | null>;

const UX_FLOW = /\b(?:ux|user)[\s-]*flows?\b|\bflow\s*:|\balur\b|figma\.com\/proto\//i;
const URL = /https?:\/\/\S+/i;
const filled = (value: string | null | undefined) => !!String(value ?? '').trim();

export const isFeTicket = (input: Pick<GradeInput, 'title' | 'description'>) => /\[FE\]/i.test(input.title) || ticketRepo(input.title, input.description) === 'FE';

export const gradeHash = (input: Pick<GradeInput, 'title' | 'userStory' | 'acceptanceCriteria'>) => createHash('sha256')
  .update(JSON.stringify([input.title.trim(), String(input.userStory ?? '').trim(), splitAc(input.acceptanceCriteria)]))
  .digest('hex').slice(0, 16);

export function gradeItems(input: GradeInput): GradeItem[] {
  const title = input.title.replace(/\[[^\]]*\]/g, '').trim();
  const ac = splitAc(input.acceptanceCriteria);
  const flowText = [input.description, input.problemDefinition, input.reference, input.developerContext, input.userStory, input.figmaUrl].map((item) => String(item ?? '')).join('\n');
  return [
    title && title !== 'Untitled Ticket' ? { id: 'title', ok: true, text: 'Title ok' } : { id: 'title', ok: false, text: 'Title missing' },
    filled(input.userStory) ? { id: 'story', ok: true, text: 'User story ok' } : { id: 'story', ok: false, text: 'User story missing' },
    ac.length ? { id: 'ac', ok: true, text: `Acceptance criteria: ${ac.length} ${ac.length === 1 ? 'line' : 'lines'}` } : { id: 'ac', ok: false, text: 'Acceptance criteria missing' },
    ...(isFeTicket(input) ? [UX_FLOW.test(flowText) ? { id: 'ux' as const, ok: true, text: 'UX flow (FE ticket) ok' } : { id: 'ux' as const, ok: false, text: 'UX flow (FE ticket) missing' }] : []),
    filled(input.figmaUrl) || URL.test(String(input.reference ?? '')) ? { id: 'reference', ok: true, text: 'Reference / Figma linked' } : { id: 'reference', ok: false, text: 'Reference or Figma link missing' },
  ];
}

export function relevanceOf(lines: string[], verdicts: JudgeVerdict[] | null): AcRelevance {
  if (!verdicts) return { checked: false, lines: [] };
  const byLine = new Map(verdicts.map((verdict) => [verdict.n, verdict]));
  return {
    checked: true,
    lines: lines.map((text, index) => {
      const verdict = byLine.get(index + 1);
      return { n: index + 1, text, fits: verdict ? verdict.fits : true, reason: verdict && !verdict.fits ? verdict.reason : null };
    }),
  };
}

export function parseVerdicts(text: string, count: number): JudgeVerdict[] | null {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  if (!Array.isArray(parsed)) return null;
  const verdicts = parsed.flatMap((item): JudgeVerdict[] => {
    if (!item || typeof item !== 'object') return [];
    const row = item as Record<string, unknown>;
    const n = Number(row.n);
    if (!Number.isInteger(n) || n < 1 || n > count || typeof row.fits !== 'boolean') return [];
    const reason = typeof row.reason === 'string' && row.reason.trim() ? row.reason.trim().slice(0, MAX_REASON) : null;
    return [{ n, fits: row.fits, reason: row.fits ? null : reason ?? 'Does not fit the title or the user story' }];
  });
  return verdicts.length ? verdicts : null;
}

export const relevancePrompt = (input: { key: string; title: string; userStory: string; lines: string[] }) => [
  `Ticket ${input.key}. Check whether each acceptance criteria line fits the ticket's title and user story.`,
  `Title: ${input.title}`,
  `User story: ${input.userStory || '(empty)'}`,
  'Acceptance criteria:',
  ...input.lines.map((line, index) => `${index + 1}. ${line}`),
  'Answer with only a JSON array, one object per line: {"n": <line number>, "fits": true|false, "reason": "<short English reason when it does not fit>"}.',
].join('\n');

export const gradeReady = (items: GradeItem[], relevance: AcRelevance) => items.every((item) => item.ok) && relevance.lines.every((line) => line.fits);

interface StoredGrade { hash: string; relevance: AcRelevance; gradedAt: string }
const isStored = (value: unknown): value is StoredGrade => !!value && typeof value === 'object' && typeof (value as StoredGrade).hash === 'string' && typeof (value as StoredGrade).gradedAt === 'string' && !!(value as StoredGrade).relevance;

export interface GraderDeps {
  ticket(key: string): Promise<GradeInput | null>;
  judge: RelevanceJudge;
  cacheGet(key: string): Promise<unknown>;
  cacheSet(key: string, value: unknown): Promise<unknown>;
  now(): Date;
}

export class TicketGrader {
  private readonly pending = new Map<string, Promise<TicketGrade | null>>();

  constructor(private readonly deps: GraderDeps) {}

  grade(keyInput: string, force = false): Promise<TicketGrade | null> {
    const key = keyInput.trim().toUpperCase();
    const running = this.pending.get(key);
    if (running && !force) return running;
    const next = this.run(key, force).finally(() => { if (this.pending.get(key) === next) this.pending.delete(key); });
    this.pending.set(key, next);
    return next;
  }

  private async run(key: string, force: boolean): Promise<TicketGrade | null> {
    const ticket = await this.deps.ticket(key);
    if (!ticket) return null;
    const hash = gradeHash(ticket);
    const [saved, anyway] = await Promise.all([this.deps.cacheGet(key), this.deps.cacheGet(`${ANYWAY_PREFIX}${key}`)]);
    let stored = isStored(saved) && saved.hash === hash && !force ? saved : null;
    if (!stored) {
      const lines = splitAc(ticket.acceptanceCriteria);
      const verdicts = lines.length
        ? await this.deps.judge({ key, title: ticket.title, userStory: String(ticket.userStory ?? '').trim(), lines }).catch(() => null)
        : [];
      stored = { hash, relevance: relevanceOf(lines, verdicts), gradedAt: this.deps.now().toISOString() };
      await this.deps.cacheSet(key, stored);
    }
    const items = gradeItems(ticket);
    const ready = gradeReady(items, stored.relevance);
    const startAnyway = anyway === true;
    return { key, ready, items, relevance: stored.relevance, gradedAt: stored.gradedAt, startAnyway, held: !ready && !startAnyway };
  }

  async held(key: string): Promise<boolean> {
    return (await this.grade(key).catch(() => null))?.held ?? false;
  }

  async startAnyway(key: string): Promise<TicketGrade | null> {
    await this.deps.cacheSet(`${ANYWAY_PREFIX}${key.trim().toUpperCase()}`, true);
    return this.grade(key);
  }
}
