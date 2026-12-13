import { prSide } from './conductor-gates';
import type { DuetEventInput } from './duet-bus';
import { isClosed, isUatBug } from './duet-plan';

export interface SourceTicket { key: string; status: string | null; blockedBy?: string[] }
export interface SourcePr { url: string; status: string; number: number; repo: string }
export interface SourceSignal { checks: string; reviewDecision: string; approvals?: string[]; needed?: number }
export interface SourceQaRun { runId: string; state: string; verdict: string | null; passed: number; failed: number; smoke: boolean }
/** The developer's own message: written by them, or posted by their broadcast webhook (the review request and its follow-up). */
export const ownMessage = (message: { mine: boolean; webhookId?: string }, ownWebhookId: string | null) => message.mine || (Boolean(ownWebhookId) && message.webhookId === ownWebhookId);

export interface SourceThread { id: string; kind: string; title: string; state: string; tickets: string[]; lastMessageId: string | null; messages: Array<{ id: string; author: string; mine: boolean; text: string; mentions: Array<{ id: string; me: boolean }> }> }
export interface SourceQaComment { id: string; created: string }
export interface SourceLedger { key: string; prBe: string | null; prFe: string | null; decisions: Array<{ n: number; status: string; text: string }> }

export interface DuetSourcesDeps {
  /** False while no unpaused Duet session exists: every source then does nothing. */
  active(): Promise<boolean>;
  emit(input: DuetEventInput): Promise<unknown>;
  cacheGet(key: string): Promise<unknown>;
  cacheSet(key: string, value: unknown): Promise<unknown>;
  myTickets(): Promise<SourceTicket[]>;
  setMyTickets?(tickets: SourceTicket[]): void;
  session(sessionId: string): Promise<{ title: string; ticketKey: string | null; statusDetail: string | null } | null>;
  pullRequests(key: string): Promise<SourcePr[]>;
  signals(key: string, prs: SourcePr[]): Promise<Record<string, SourceSignal>>;
  qaKeys(): Promise<string[]>;
  latestQa(key: string): SourceQaRun | null;
  threads(): Promise<SourceThread[]>;
  /** Ids of Discord messages Duet posted itself. */
  postedIds(): Promise<Set<string>>;
  /** The ticket's QA REVISION comments (the QA account's "Hasil QA <KEY>: REVISION"), oldest first. */
  qaComments(key: string): Promise<SourceQaComment[]>;
  closedTexts: string[];
  delegation?(turn: { sessionId: string; ticketKey: string | null }): Promise<void>;
  lastAssistantText?(sessionId: string): Promise<string | null>;
  team?(): Promise<void>;
  now(): Date;
}

const LIVE_PR = new Set(['open', 'draft']);
const asRecord = (value: unknown): Record<string, any> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, any> : {});
const short = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const prLabel = (pr: SourcePr) => `${prSide(pr.url)?.toUpperCase() ?? pr.repo} #${pr.number}`;
const QA_COMMENT_TTL_MS = 2 * 24 * 3600_000;
const QUIET_TITLE = /^(Review|Judge)-/;
const ASKS = /\?|need you|perlu lo|butuh|blocked/i;

export class DuetSources {
  private ticking = new Set<string>();

  constructor(private readonly deps: DuetSourcesDeps) {}

  private async once(name: string, run: () => Promise<void>): Promise<void> {
    if (this.ticking.has(name) || !(await this.deps.active().catch(() => false))) return;
    this.ticking.add(name);
    try {
      await run();
    } catch (error) {
      console.warn(`[DuetSources] ${name}:`, error instanceof Error ? error.message : 'unknown error');
    } finally {
      this.ticking.delete(name);
    }
  }

  async turnEnded(turn: { sessionId: string; ticketKey: string | null; failed: boolean }): Promise<void> {
    if (!(await this.deps.active().catch(() => false))) return;
    const session = await this.deps.session(turn.sessionId);
    if (!session || /^Duet-/.test(session.title)) return;
    const at = this.deps.now().getTime();
    const detail = session.statusDetail ?? '';
    const closed = turn.failed && this.deps.closedTexts.some((text) => detail.startsWith(text));
    const kind = !turn.failed ? 'session.turn-done' : closed ? 'session.closed' : 'session.failed';
    const asks = !turn.failed ? ASKS.test((await this.deps.lastAssistantText?.(turn.sessionId).catch(() => null)) ?? '?') : null;
    const summary = !turn.failed ? `${session.title} finished a turn` : `${session.title} ${closed ? 'was closed' : 'failed'}: ${short(detail || 'no detail')}`;
    await this.deps.emit({ source: 'Session', kind, ticketKey: turn.ticketKey ?? session.ticketKey, summary, dedupKey: `turn:${turn.sessionId}:${at}`, payload: { sessionId: turn.sessionId, ...(asks === null ? {} : { asks }), ...(QUIET_TITLE.test(session.title) ? { quiet: true } : {}) } });
    if (!turn.failed && /^Task-/.test(session.title)) await this.deps.delegation?.({ sessionId: turn.sessionId, ticketKey: turn.ticketKey ?? session.ticketKey }).catch(() => undefined);
  }

  async ledger(run: SourceLedger): Promise<void> {
    if (!(await this.deps.active().catch(() => false))) return;
    const cache = asRecord(await this.deps.cacheGet('ledger'));
    const before = asRecord(cache[run.key]);
    const prs = [run.prBe, run.prFe].filter(Boolean).join(' ');
    if ((before.prs ?? '') !== prs && prs) {
      await this.deps.emit({ source: 'Session', kind: 'ledger.prs-changed', ticketKey: run.key, summary: `${run.key} pull requests: ${prs}`, dedupKey: `ledger-prs:${run.key}:${prs}` });
    }
    for (const decision of run.decisions.filter((item) => item.status === 'GUESS' || item.status === 'USULAN')) {
      await this.deps.emit({ source: 'Session', kind: 'ledger.waiting', ticketKey: run.key, summary: `${run.key} D-${decision.n} waits: ${short(decision.text)}`, dedupKey: `waiting:${run.key}:${decision.n}:${short(decision.text, 60)}` });
    }
    if ((before.prs ?? '') !== prs) await this.deps.cacheSet('ledger', { ...cache, [run.key]: { prs } });
  }

  async orchestratorEvent(key: string, kind: string, detail: string | null): Promise<void> {
    if (!(await this.deps.active().catch(() => false))) return;
    const mapped = kind === 'JIRA_MOVE_FAILED' ? 'jira.move-failed' : kind === 'JIRA' ? 'jira.moved' : /^UAT_FIX/.test(kind) ? 'uat.fix' : null;
    if (!mapped) return;
    const text = short(detail ?? kind, 200);
    await this.deps.emit({ source: 'Jira', kind: mapped, ticketKey: key, summary: `${key}: ${text}`, dedupKey: `orch:${key}:${kind}:${text}` });
  }

  async jiraTick(tickets: SourceTicket[]): Promise<void> {
    await this.once('jira', async () => {
      this.deps.setMyTickets?.(tickets);
      const before = asRecord(await this.deps.cacheGet('jira-status'));
      const now: Record<string, string> = {};
      for (const ticket of tickets) {
        const status = ticket.status ?? '';
        now[ticket.key] = status;
        const was = before[ticket.key];
        if (typeof was !== 'string' || was === status) continue;
        await this.deps.emit({ source: 'Jira', kind: isUatBug(status) ? 'jira.uat-bug' : 'jira.status-changed', ticketKey: ticket.key, summary: `${ticket.key} moved ${was} -> ${status}`, dedupKey: `jira:${ticket.key}:${was}:${status}:${this.deps.now().toISOString().slice(0, 13)}` });
      }
      await this.deps.cacheSet('jira-status', now);
      await this.readQaComments(tickets.filter((ticket) => !isClosed(ticket.status)).map((ticket) => ticket.key));
      await this.deps.team?.().catch(() => undefined);
    });
  }

  /** New QA REVISION comments since the last read; the first read of a ticket only notes where it stands. */
  private async readQaComments(keys: string[]): Promise<void> {
    const before = asRecord(await this.deps.cacheGet('qa-comments'));
    const after: Record<string, unknown> = {};
    const at = this.deps.now().getTime();
    for (const key of keys) {
      const was = asRecord(before[key]);
      const comments = await this.deps.qaComments(key).catch(() => null);
      if (!comments) {
        if (before[key]) after[key] = was;
        continue;
      }
      const last = comments[comments.length - 1] ?? null;
      const known = typeof was.last === 'string' ? was.last : null;
      const seen = known ? comments.findIndex((comment) => comment.id === known) : -1;
      const fresh = !before[key] ? [] : known ? (seen >= 0 ? comments.slice(seen + 1) : []) : comments;
      const found = (Array.isArray(was.found) ? was.found : []).filter((item: any) => at - Number(item?.at) < QA_COMMENT_TTL_MS);
      for (const comment of fresh) {
        found.push({ id: comment.id, at });
        await this.deps.emit({ source: 'Jira', kind: 'jira.qa-comment', ticketKey: key, summary: `QA commented REVISION on ${key} (comment ${comment.id})`, dedupKey: `qa-comment:${comment.id}`, payload: { commentId: comment.id } });
      }
      after[key] = { last: last?.id ?? known, found };
    }
    await this.deps.cacheSet('qa-comments', after);
  }

  /** QA REVISION comments read in the last two days, for the bug signal. */
  async qaCommentSignals(): Promise<Array<{ key: string; id: string }>> {
    const cache = asRecord(await this.deps.cacheGet('qa-comments'));
    const at = this.deps.now().getTime();
    return Object.entries(cache).flatMap(([key, value]) => (Array.isArray(asRecord(value).found) ? asRecord(value).found : [])
      .filter((item: any) => at - Number(item?.at) < QA_COMMENT_TTL_MS)
      .map((item: any) => ({ key, id: String(item.id) })));
  }

  async githubTick(): Promise<void> {
    await this.once('github', async () => {
      const tickets = (await this.deps.myTickets()).filter((ticket) => !isClosed(ticket.status));
      const mine = new Set(tickets.map((ticket) => ticket.key));
      const blockers = [...new Set(tickets.flatMap((ticket) => ticket.blockedBy ?? []))].filter((key) => !mine.has(key));
      const before = asRecord(await this.deps.cacheGet('github'));
      const after: Record<string, unknown> = {};
      for (const key of [...mine, ...blockers]) {
        const prs = await this.deps.pullRequests(key).catch(() => [] as SourcePr[]);
        const open = prs.filter((pr) => LIVE_PR.has(pr.status));
        const signals = mine.has(key) && open.length ? await this.deps.signals(key, open).catch(() => ({} as Record<string, SourceSignal>)) : {};
        for (const pr of prs) {
          const was = asRecord(before[pr.url]);
          const signal = signals[pr.url];
          const state = { status: pr.status, checks: signal?.checks ?? was.checks ?? null, review: signal?.reviewDecision ?? was.review ?? null };
          const count = signal?.approvals && signal.needed ? ` (${signal.approvals.length}/${signal.needed} approvals)` : '';
          after[pr.url] = state;
          if (!before[pr.url]) continue;
          const label = prLabel(pr);
          if (!mine.has(key)) {
            if (was.status !== state.status) await this.deps.emit({ source: 'GitHub', kind: 'github.teammate-pr', ticketKey: key, summary: `${key} ${label} (blocks your ticket) is ${state.status}`, dedupKey: `gh-tm:${pr.url}:${state.status}` });
            continue;
          }
          if (was.status !== 'merged' && state.status === 'merged') await this.deps.emit({ source: 'GitHub', kind: 'github.merged', ticketKey: key, summary: `${label} of ${key} merged`, dedupKey: `gh-merged:${pr.url}` });
          if (state.checks !== was.checks && (state.checks === 'passing' || state.checks === 'failing')) {
            await this.deps.emit({ source: 'GitHub', kind: 'github.ci', ticketKey: key, summary: `CI ${state.checks === 'passing' ? 'green' : 'red'} on ${label}`, dedupKey: `gh-ci:${pr.url}:${state.checks}:${this.deps.now().toISOString().slice(0, 16)}` });
          }
          if (state.review !== was.review && state.review === 'approved') await this.deps.emit({ source: 'GitHub', kind: 'github.approved', ticketKey: key, summary: `${label} of ${key} approved${count}`, dedupKey: `gh-ok:${pr.url}:${this.deps.now().toISOString().slice(0, 16)}` });
          if (state.review !== was.review && state.review === 'changes_requested') await this.deps.emit({ source: 'GitHub', kind: 'github.changes-requested', ticketKey: key, summary: `Changes requested on ${label} of ${key}`, dedupKey: `gh-cr:${pr.url}:${this.deps.now().toISOString().slice(0, 16)}` });
        }
      }
      await this.deps.cacheSet('github', after);
    });
  }

  async qaTick(): Promise<void> {
    await this.once('qa', async () => {
      const before = asRecord(await this.deps.cacheGet('qa'));
      const after: Record<string, unknown> = { ...before };
      for (const key of await this.deps.qaKeys()) {
        const run = this.deps.latestQa(key);
        if (!run) continue;
        const was = asRecord(before[key]);
        after[key] = { runId: run.runId, state: run.state };
        if (was.runId !== run.runId && (run.state === 'running' || run.state === 'preparing')) {
          await this.deps.emit({ source: 'QA', kind: 'qa.run-started', ticketKey: key, summary: `QA run ${run.runId} started on ${key}`, dedupKey: `qa-start:${key}:${run.runId}` });
        }
        const finished = run.state === 'done' || run.state === 'failed';
        if (finished && (was.runId !== run.runId || was.state !== run.state)) {
          const verdict = run.smoke ? 'smoke' : run.verdict ?? run.state;
          await this.deps.emit({ source: 'QA', kind: 'qa.run-finished', ticketKey: key, summary: `QA run ${run.runId} on ${key}: ${verdict} (${run.passed} passed, ${run.failed} failed)`, dedupKey: `qa-end:${key}:${run.runId}`, payload: { runId: run.runId, verdict: run.verdict } });
        }
      }
      await this.deps.cacheSet('qa', after);
    });
  }

  async discordTick(): Promise<void> {
    await this.once('discord', async () => {
      const mine = new Set((await this.deps.myTickets()).map((ticket) => ticket.key));
      const posted = await this.deps.postedIds().catch(() => new Set<string>());
      const before = asRecord(await this.deps.cacheGet('discord'));
      const after: Record<string, string | null> = {};
      for (const thread of await this.deps.threads()) {
        after[thread.id] = thread.lastMessageId;
        if (!(thread.id in before) || before[thread.id] === thread.lastMessageId) continue;
        const last = thread.messages[thread.messages.length - 1];
        const ticketKey = thread.tickets.find((key) => mine.has(key)) ?? null;
        if (thread.kind === 'pr' && thread.state === 'REVIEW_ASKED' && !ticketKey) {
          await this.deps.emit({ source: 'Discord', kind: 'discord.review-request', ticketKey: thread.tickets[0] ?? null, summary: `Review asked: ${short(thread.title)}`, dedupKey: `dc-review:${thread.id}:${thread.lastMessageId}`, forLead: true });
          continue;
        }
        if (!last || last.mine || posted.has(last.id)) continue;
        const mentioned = last.mentions.some((mention) => mention.me);
        if (!ticketKey && !mentioned) continue;
        await this.deps.emit({
          source: 'Discord', kind: 'discord.message', ticketKey,
          summary: `${last.author} in "${short(thread.title, 60)}": ${short(last.text)}`,
          dedupKey: `dc:${thread.id}:${last.id}`,
          payload: { threadId: thread.id, mentions: last.mentions.filter((mention) => mention.me).map((mention) => mention.id) },
        });
      }
      await this.deps.cacheSet('discord', after);
    });
  }
}
