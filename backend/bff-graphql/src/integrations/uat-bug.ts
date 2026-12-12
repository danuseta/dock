import { isQaResultComment } from './duet-plan';
import { lessonsLines } from './lessons';
import { DEFAULT_UAT_BUG_FIX, type UatBugFixRule } from './ops-rules';
import type { QaFixItem, QaFixResult } from './qa-local';
import { adfLines } from './sprint-draft';
import type { DockMode } from '../mode';

export const UAT_BUG_STATUS = 'UAT BUG / Improvement';
export const UAT_FIX = 'UAT-FIX';

export interface UatComment { id: string; created: string; body: unknown; authorId?: string | null }
export interface UatFailedTc { id: string; severity: string | null; title: string; steps: string[] }
export interface UatFinding { commentId: string; tcs: UatFailedTc[]; confluence: string | null; video: string | null }
export interface UatFixReport { commentId: string; items: QaFixItem[] }
export interface UatFixPullRequest { url: string; status: string; repo: string; number: number; headBranch?: string }

/** What DOCK keeps per ticket: the QA comment it sent, the pull requests already there then, the session's answer and the pull requests posted. */
export interface UatBugMarker {
  commentId: string;
  at: string;
  title: string;
  tcs: Array<{ id: string; title: string }>;
  prsBefore: string[];
  result?: QaFixItem[];
  posted: string[];
}

export interface UatBugDeps {
  /** The ticket's Jira comments, oldest first. */
  comments(key: string): Promise<UatComment[]>;
  /** A message for the ticket's Task session; a new Task session when it has none. */
  message(key: string, prompt: string): Promise<unknown>;
  /** The ticket's pull requests on GitHub now, every state. */
  pullRequests(key: string): Promise<UatFixPullRequest[]>;
  /** A new thread in the pull request forum; false when Discord did not take it. */
  post(threadName: string, content: string): Promise<boolean>;
  marker(key: string): Promise<UatBugMarker | null>;
  setMarker(key: string, marker: UatBugMarker): Promise<unknown>;
  event(key: string, kind: string, detail: string): Promise<unknown>;
  lessonsFile?(key: string): Promise<string | null>;
  /** Settings › Sous flow › Aturan; left out, the defaults. */
  settings?(): Promise<UatBugFixRule>;
  now?(): Date;
}

const MAX_THREAD_NAME = 100;
const MAX_MESSAGE = 2000;
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isOpen = (status: string) => status === 'open' || status === 'draft';
const inUatBug = (status: string | null | undefined) => oneLine(String(status ?? '')).toLowerCase() === UAT_BUG_STATUS.toLowerCase();

/** A Jira comment body as text: ADF lines joined, or the string as it is. */
export function commentText(body: unknown): string {
  if (typeof body === 'string') return body;
  return body && typeof body === 'object' ? adfLines(body).join('\n') : '';
}

export const qaResultsOnly = (comments: UatComment[], ownAccountId: string | null): UatComment[] => comments.filter((comment) => isQaResultComment({ text: commentText(comment.body), authorId: comment.authorId }, ownAccountId));

/**
 * The failed test cases of a QA comment "Hasil QA <KEY>: REVISION": each `<KEY>-TCnnn [Failed]` before the
 * [DI LUAR TIKET] part, with its (GAGAL) steps; null when the comment is not a REVISION with a failed TC.
 */
export function parseUatComment(key: string, comment: Pick<UatComment, 'id' | 'body'>): UatFinding | null {
  const text = commentText(comment.body);
  if (!new RegExp(`Hasil QA\\s+${escape(key)}\\s*:\\s*REVISION`, 'i').test(text)) return null;
  const outside = text.search(/\[DI LUAR TIKET\]/i);
  const scope = outside < 0 ? text : text.slice(0, outside);
  const tcPattern = `${escape(key)}-(TC\\d+[A-Za-z]?)`;
  const tcs: UatFailedTc[] = [];
  for (const match of scope.matchAll(new RegExp(`${tcPattern}\\s*\\[Failed\\]`, 'gi'))) {
    const id = `${key}-${match[1].toUpperCase()}`;
    if (tcs.some((tc) => tc.id === id)) continue;
    const rest = scope.slice((match.index ?? 0) + match[0].length);
    const end = rest.search(new RegExp(`\\n|Langkah\\s+${escape(key)}-TC|${escape(key)}-TC\\d+[A-Za-z]?\\s*\\[`, 'i'));
    const short = match[1].toUpperCase();
    const severity = new RegExp(`\\b${short}\\s+([A-Za-z]+)\\s*:`).exec(scope)?.[1] ?? null;
    tcs.push({ id, severity, title: oneLine(end < 0 ? rest : rest.slice(0, end)), steps: failedSteps(text, key, match[1]) });
  }
  if (!tcs.length) return null;
  return {
    commentId: comment.id,
    tcs,
    confluence: /Test case di Confluence\s*:\s*(https?:\/\/\S+)/i.exec(text)?.[1] ?? null,
    video: /Video[^:\n]*:\s*(https?:\/\/\S+)/i.exec(text)?.[1] ?? null,
  };
}

function failedSteps(text: string, key: string, tc: string): string[] {
  const start = new RegExp(`Langkah\\s+${escape(key)}-${escape(tc)}\\s*:`, 'i').exec(text);
  if (!start) return [];
  const rest = text.slice((start.index ?? 0) + start[0].length);
  const end = rest.search(new RegExp(`Langkah\\s+${escape(key)}-TC|\\[DI LUAR TIKET\\]|Test case di Confluence|${escape(key)}-TC\\d+[A-Za-z]?\\s*\\[`, 'i'));
  const section = end < 0 ? rest : rest.slice(0, end);
  return section.split(/(?=(?:^|\s)\d+\.\s*\[)/).map(oneLine).filter((step) => /\(GAGAL\)/i.test(step));
}

/** The newest REVISION QA comment of a ticket with at least one failed TC; null when there is none. */
export function latestUatFinding(key: string, comments: UatComment[]): UatFinding | null {
  for (const comment of [...comments].reverse()) {
    const finding = parseUatComment(key, comment);
    if (finding) return finding;
  }
  return null;
}

/** The message that sends a UAT REVISION comment's failed test cases to the ticket's Task session. */
export function uatFixPrompt(key: string, finding: UatFinding, lessons: string | null = null): string {
  const first = finding.tcs[0]?.id ?? `${key}-TC001`;
  return [
    `UAT BUG ${key}: komentar QA ${finding.commentId} REVISION`,
    ...lessonsLines(lessons),
    'TC yang gagal:',
    ...finding.tcs.flatMap((tc) => [
      `- ${tc.id}${tc.severity ? ` (${tc.severity})` : ''} | ${tc.title || '-'}`,
      ...tc.steps.map((step) => `  langkah gagal: ${step}`),
    ]),
    `Test case di Confluence: ${finding.confluence ?? '-'}`,
    `Video: ${finding.video ?? '-'}`,
    'Cek tiap TC ke AC Jira (customfield) dan kontrak (rules/ticket-contract.md) sebelum ubah kode; reproduksi dulu dan tulis path:line.',
    `TC yang valid: pakai skill sous lewat light runner. Buat branch baru fix/${key}-<slug> dari develop (bukan branch PR lama yang sudah merged), tulis test untuk kasus yang gagal, verifikasi di browser untuk perubahan FE, lalu buka PR baru ready ke develop berjudul "${key} fix: <ringkas>". Jangan merge.`,
    'TC yang tidak valid: kode tidak diubah, tulis alasannya dengan kutipan AC, tanpa PR. TC di bagian [DI LUAR TIKET] dan TC Passed with Note tidak dikerjakan.',
    'Sebelum baris terakhir, tulis tiga baris untuk catatan review: "Temuan: ...", "Penyebab: ...", "Fix: ...".',
    `Baris terakhir balasanmu persis: ${UAT_FIX} ${finding.commentId} lalu satu entri per TC gagal, dipisah " | ": <TC>=fixed:<sha pendek>, <TC>=not-a-bug, <TC>=out-of-scope, atau <TC>=flaky (contoh: ${UAT_FIX} ${finding.commentId} ${first}=fixed:1a2b3c4 | ${key}-TC007=not-a-bug).`,
  ].join('\n');
}

/** The UAT-FIX line a Task session ends a UAT fix with: the QA comment it answers and what came of each failed TC; null when absent. */
export function parseUatFix(text: string | null | undefined): UatFixReport | null {
  const line = String(text ?? '').split('\n').map((item) => item.trim().replace(/^`+|`+$/g, '')).reverse().find((item) => item.startsWith(`${UAT_FIX} `));
  const parts = line ? line.split(/[\s|]+/).filter(Boolean).slice(1) : [];
  if (!parts.length || !/^\d+$/.test(parts[0])) return null;
  const items: QaFixItem[] = [];
  for (const part of parts.slice(1)) {
    const match = /^([A-Z][A-Z0-9]*-\d+-TC\d+[A-Za-z]?|TC\d+[A-Za-z]?)=(fixed(?::([0-9a-f]{6,40}))?|not-a-bug|out-of-scope|flaky)$/.exec(part);
    if (match) items.push({ tc: match[1], result: match[2].startsWith('fixed') ? 'fixed' : match[2] as QaFixResult, sha: match[3] ?? null });
  }
  return items.length ? { commentId: parts[0], items } : null;
}

/** "[UAT Fix] [QRD-1584] <title>", control characters out, cut to Discord's 100 characters. */
export function uatFixThreadName(key: string, title: string): string {
  const name = [...`[UAT Fix] [${key}] ${title}`].map((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : character;
  }).join('').replace(/\s+/g, ' ').trim();
  return name.slice(0, MAX_THREAD_NAME);
}

/** The Temuan, Penyebab and Fix lines of the session's reply; the fixed TCs' titles when it wrote none. */
export function uatFixNotes(text: string | null | undefined, marker: Pick<UatBugMarker, 'tcs'>, report: UatFixReport): string[] {
  const written = String(text ?? '').split('\n')
    .map((line) => /^\s*(?:[-*]\s*)?\**(Temuan|Penyebab|Fix)\**\s*:\s*(.+)$/i.exec(line))
    .filter((match): match is RegExpExecArray => Boolean(match))
    .map((match) => `- ${match[1][0].toUpperCase()}${match[1].slice(1).toLowerCase()}: ${oneLine(match[2]).slice(0, 400)}`);
  if (written.length) return written;
  const fixed = new Set(report.items.filter((item) => item.result === 'fixed').map((item) => item.tc.replace(/^.*-(TC\d+[A-Za-z]?)$/, '$1')));
  return marker.tcs.filter((tc) => fixed.has(tc.id.replace(/^.*-(TC\d+[A-Za-z]?)$/, '$1'))).map((tc) => `- ${tc.id}: ${oneLine(tc.title).slice(0, 300)}`);
}

/** The owner's review request for the fix pull requests, with -1 for the one approval a UAT fix needs. */
export function uatFixMessage(key: string, title: string, prs: UatFixPullRequest[], notes: string[]): string {
  const head = ['Minta tolong buat review  :', '-1', `[UAT Fix] ${key} - ${oneLine(title)}`, '', `Jira : ${key}`, 'PR :', ...prs.map((pr) => `- ${pr.repo} #${pr.number} ${pr.url}`)];
  const tail = ['', 'Terima kasih'];
  const kept: string[] = [];
  for (const note of notes) {
    if ([...head, '', 'Catatan :', ...kept, note, ...tail].join('\n').length > MAX_MESSAGE) break;
    kept.push(note);
  }
  return [...head, ...(kept.length ? ['', 'Catatan :', ...kept] : []), ...tail].join('\n');
}

/**
 * A REVISION QA comment on one of the owner's tickets in UAT BUG / Improvement goes to the ticket's Task session, once
 * per comment. When the session answers with a UAT-FIX line that fixed something, the fix pull requests it opened are
 * posted as a new [UAT Fix] thread in the pull request forum, once per pull request. DOCK never merges.
 */
export class UatBugFix {
  private busy = false;
  private readonly reporting = new Set<string>();

  constructor(private readonly deps: UatBugDeps) {}

  private rules(): Promise<UatBugFixRule> {
    return this.deps.settings ? this.deps.settings() : Promise.resolve(DEFAULT_UAT_BUG_FIX);
  }

  /** Returns the keys whose QA comment went out. The laptop DOCK sends nothing: chat runs on the workspace DOCK. */
  async tick(tickets: Array<{ key: string; status?: string | null; title?: string | null }>, mode: DockMode = 'workspace'): Promise<string[]> {
    const candidates = tickets.filter((ticket) => inUatBug(ticket.status));
    if (mode !== 'workspace' || candidates.length === 0 || this.busy) return [];
    if (!(await this.rules()).enabled) return [];
    this.busy = true;
    const sent: string[] = [];
    try {
      for (const ticket of candidates) {
        try {
          if (await this.dispatch(ticket.key, ticket.title ?? '')) sent.push(ticket.key);
        } catch (error) {
          console.error(`[UatBugFix] ${ticket.key}:`, error instanceof Error ? error.message : error);
        }
      }
    } finally {
      this.busy = false;
    }
    return sent;
  }

  private async dispatch(key: string, title: string): Promise<boolean> {
    const finding = latestUatFinding(key, await this.deps.comments(key));
    if (!finding) return false;
    const marker = await this.deps.marker(key);
    if (marker?.commentId === finding.commentId) return false;
    const prsBefore = (await this.deps.pullRequests(key)).map((pr) => pr.url).sort();
    const lessons = this.deps.lessonsFile ? await this.deps.lessonsFile(key).catch(() => null) : null;
    await this.deps.message(key, uatFixPrompt(key, finding, lessons));
    await this.deps.setMarker(key, {
      commentId: finding.commentId,
      at: (this.deps.now?.() ?? new Date()).toISOString(),
      title: title || marker?.title || '',
      tcs: finding.tcs.map((tc) => ({ id: tc.id, title: tc.title })),
      prsBefore,
      posted: marker?.posted ?? [],
    });
    await this.deps.event(key, 'UAT_BUG', `QA comment ${finding.commentId}: ${finding.tcs.map((tc) => tc.id).join(', ')} sent to the Task session`).catch(() => undefined);
    return true;
  }

  /**
   * The Task session's UAT-FIX line for the QA comment DOCK sent: kept on the marker, and with a fixed TC the open fix
   * pull requests not posted yet (head branch fix/<KEY>…, or one that was not there when the comment went out) are posted.
   */
  async fixReported(key: string, text: string | null): Promise<boolean> {
    const report = parseUatFix(text);
    if (!report || this.reporting.has(key)) return false;
    this.reporting.add(key);
    try {
      const marker = await this.deps.marker(key);
      if (!marker || marker.commentId !== report.commentId) return false;
      const saved = { ...marker, result: report.items };
      await this.deps.setMarker(key, saved);
      const rules = await this.rules();
      if (!rules.enabled || !rules.postDiscord || !report.items.some((item) => item.result === 'fixed')) return true;
      const branch = `fix/${key}`.toLowerCase();
      const prs = (await this.deps.pullRequests(key)).filter((pr) => isOpen(pr.status) && !marker.posted.includes(pr.url)
        && (String(pr.headBranch ?? '').toLowerCase().startsWith(branch) || !marker.prsBefore.includes(pr.url)));
      if (!prs.length) {
        await this.deps.event(key, 'UAT_FIX', `UAT-FIX ${report.commentId}: no open fix pull request to post`).catch(() => undefined);
        return true;
      }
      const posted = await this.deps.post(uatFixThreadName(key, marker.title), uatFixMessage(key, marker.title, prs, uatFixNotes(text, marker, report)));
      if (!posted) {
        await this.deps.event(key, 'UAT_FIX_FAILED', 'Discord did not take the [UAT Fix] thread (check the webhook in Settings)').catch(() => undefined);
        return true;
      }
      await this.deps.setMarker(key, { ...saved, posted: [...marker.posted, ...prs.map((pr) => pr.url)] });
      await this.deps.event(key, 'UAT_FIX', `[UAT Fix] thread posted: ${prs.map((pr) => pr.url).join(', ')}`).catch(() => undefined);
      return true;
    } finally {
      this.reporting.delete(key);
    }
  }
}

/** A cached marker; null when it is not one. */
export function readUatBugMarker(value: unknown): UatBugMarker | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.commentId !== 'string') return null;
  const strings = (list: unknown) => (Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : []);
  const tcs = Array.isArray(raw.tcs) ? raw.tcs.flatMap((tc) => (tc && typeof tc === 'object' && typeof (tc as any).id === 'string' ? [{ id: (tc as any).id as string, title: String((tc as any).title ?? '') }] : [])) : [];
  const result = Array.isArray(raw.result) ? raw.result as QaFixItem[] : undefined;
  return {
    commentId: raw.commentId, at: typeof raw.at === 'string' ? raw.at : '', title: typeof raw.title === 'string' ? raw.title : '',
    tcs, prsBefore: strings(raw.prsBefore), posted: strings(raw.posted), ...(result ? { result } : {}),
  };
}
