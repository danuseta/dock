import { DiscordAPI } from '../datasources/DiscordAPI';
import { GitHubAPI } from '../datasources/GitHubAPI';
import { JiraAPI } from '../datasources/JiraAPI';
import { StorageAPI } from '../datasources/StorageAPI';
import { StorageService } from '../storage/service';
import { isBeforeReview, moveToReview } from './broadcast-review';
import { DiscordService } from './discord';
import { workspaceDiscordSetting } from './discord-team';
import { SETTING_KEYS } from './discord-reader';
import { discordApiBase } from './mock-base';
import { orchestratorService } from './orchestrator';
import { RoleLookup, sendPrFollowUps, type PrFollowUpInput } from './pr-followup';
import { eventPush } from './push';
import type { ForumPostInput } from './forum-tags';
import { forumTags } from './forum-tags-live';

export interface BroadcastInput { ticketKey: string; customMessage?: string; threadId?: string; threadName?: string; notes?: string }

/** The pull request post that went out: the thread it opened or went to, and what the follow-up messages need. */
export interface BroadcastPost extends PrFollowUpInput { threadId?: string }

export interface BroadcastDeps {
  relation(key: string): Promise<{ ticketKeys: string[]; primaryKey?: string | null }>;
  ticket(key: string): Promise<any | null>;
  pullRequests(key: string): Promise<any[]>;
  demoLink(key: string): Promise<{ url: string } | null>;
  settings(): Promise<Record<string, any>>;
  /** False when Discord did not take the post; an object carries the thread it went to. */
  send(payload: any): Promise<boolean | { threadId?: string }>;
  move(key: string, status: string): Promise<boolean>;
  /** Remembers that the ticket was broadcast, so the automatic broadcast never posts it again. */
  markPosted?(key: string): Promise<unknown>;
  /** The notes and the reviewer tag sent in the thread right after the post. */
  followUp?(post: BroadcastPost): Promise<unknown>;
  forumTags?(post: ForumPostInput): Promise<string[]>;
  forumPosted?(keys: string[], threadId: string): Promise<unknown>;
}

const isPresent = <T>(value: T | null | undefined): value is T => value != null;

const UAT_FIX_STATUSES = new Set(['uat bug / improvement', 'uat check', 'uat tested']);

/** A post for a UAT fix: its thread name or message says [UAT Fix], or a ticket is already in UAT BUG, UAT CHECK or UAT TESTED. */
export function isUatFixPost(input: { threadName?: string; customMessage?: string }, tickets: Array<{ status?: string | null }>): boolean {
  if (/\[uat fix\]/i.test(`${input.threadName ?? ''}\n${input.customMessage ?? ''}`)) return true;
  return tickets.some((ticket) => UAT_FIX_STATUSES.has(String(ticket.status ?? '').trim().toLowerCase()));
}

/**
 * The Discord broadcast of a ticket and the tickets grouped with it that have a pull request; tickets before review move
 * to PR Review once it is sent. A grouped ticket without a pull request (a dependent one still in work) is left out.
 */
export async function sendBroadcast(deps: BroadcastDeps, { ticketKey, customMessage, threadId, threadName, notes }: BroadcastInput): Promise<boolean> {
  const relation = await deps.relation(ticketKey);
  const grouped = (await Promise.all(relation.ticketKeys.map((key) => deps.ticket(key)))).filter(isPresent);
  const groupedPullRequests = await Promise.all(grouped.map((ticket) => deps.pullRequests(ticket.key)));
  const withPullRequest = grouped.map((ticket, index) => ({ ticket, prs: groupedPullRequests[index] }))
    .filter(({ ticket, prs }) => prs.length > 0 || ticket.key === ticketKey);
  const tickets = withPullRequest.map(({ ticket }) => ticket);
  if (tickets.length === 0) return false;

  const pullRequestGroups = withPullRequest.map(({ prs }) => prs);
  const demoLinks = await Promise.all(tickets.map((ticket) => deps.demoLink(ticket.key)));
  const prs = [...new Map(pullRequestGroups.flat().map((pr: any) => [pr.url || pr.id, pr])).values()];
  const primaryTicket = tickets.find((ticket) => ticket.key === relation.primaryKey) || tickets[0];
  if (!primaryTicket) return false;
  const settings = await deps.settings();
  const uatFix = isUatFixPost({ threadName, customMessage }, tickets);
  const appliedTags = !threadId && deps.forumTags ? await deps.forumTags({ settings, tickets, uatFix, threadName, customMessage }).catch(() => []) : [];
  const demoEntries = demoLinks
    .map((demoLink, index) => ({ key: tickets[index]?.key, url: demoLink?.url }))
    .filter((entry): entry is { key: string; url: string } => Boolean(entry.key && entry.url));
  const uniqueDemoUrls = [...new Set(demoEntries.map((entry) => entry.url))];

  const payload = {
    ticket: {
      key: primaryTicket.key,
      title: primaryTicket.title,
      url: primaryTicket.url || `https://jira.example.com/browse/${primaryTicket.key}`
    },
    relatedTickets: tickets.map((ticket) => ({
      key: ticket.key,
      title: ticket.title,
      url: ticket.url || `https://jira.example.com/browse/${ticket.key}`,
    })),
    prs,
    demoUrl: (uniqueDemoUrls.length === 1
      ? `- **${tickets.map((ticket) => ticket.key).join(' + ')}:** ${uniqueDemoUrls[0]}`
      : demoEntries.map((entry) => `- **${entry.key}:** ${entry.url}`).join('\n')) || undefined,
    webhookUrl: settings.discordWebhookUrl,
    messageTemplate: settings.discordMessageTemplate,
    customMessage,
    threadId,
    threadName,
    appliedTags: appliedTags.length ? appliedTags : undefined,
  };

  const result = await deps.send(payload);
  const sent = Boolean(result);
  if (sent) {
    if (deps.markPosted) await Promise.all(tickets.map((ticket) => deps.markPosted?.(ticket.key).catch(() => undefined)));
    const opened = !threadId && typeof result === 'object' ? result.threadId : undefined;
    if (opened && deps.forumPosted) await deps.forumPosted(tickets.map((ticket) => ticket.key), opened).catch(() => undefined);
    if (deps.followUp) {
      const post = { threadId: typeof result === 'object' ? result.threadId : undefined, settings, tickets, notes, uatFix };
      await deps.followUp(post).catch((error) => console.error(`[Broadcast] follow-up of ${ticketKey} failed:`, error instanceof Error ? error.message : 'unknown error'));
    }
    const notMoved = await moveToReview(tickets, deps.move);
    if (notMoved.length) console.warn(`[Broadcast] Jira did not move ${notMoved.join(', ')} to PR Review`);
  }
  return sent;
}

export interface AutoBroadcastDeps {
  /** True once the automatic broadcast of the ticket was posted. */
  posted(key: string): Promise<boolean>;
  markPosted(key: string, at: Date): Promise<unknown>;
  hasDemo(key: string): Promise<boolean>;
  /** True when Jira has the ticket in PR Review or further on: it was announced already, by hand or by another DOCK. */
  reviewStarted(key: string): Promise<boolean>;
  /** True when the ticket has a pull request open for review. */
  hasOpenPullRequest(key: string): Promise<boolean>;
  broadcast(key: string): Promise<boolean>;
  event(key: string, kind: string, detail: string | null): Promise<unknown>;
  now(): Date;
}

export type AutoBroadcastResult = 'posted' | 'already' | 'waiting' | 'failed';

/**
 * Posts the Discord broadcast of a ticket on its own, once per ticket, as soon as it has both a demo video and an
 * open pull request: after the video upload, or after a ledger that names a pull request when the video came first.
 * A failure goes to the log and the ticket's event list; the next upload or ledger tries again.
 */
export class AutoBroadcast {
  private readonly running = new Set<string>();

  constructor(private readonly deps: AutoBroadcastDeps) {}

  async afterDemoVideo(key: string): Promise<AutoBroadcastResult> {
    return this.post(key, 'demo video');
  }

  /** A ledger that names a pull request, for a ticket whose demo video is already up. */
  async afterLedger(run: { key: string; prBe?: string | null; prFe?: string | null }): Promise<AutoBroadcastResult> {
    if (!run.prBe && !run.prFe) return 'waiting';
    if (await this.deps.posted(run.key) || !(await this.deps.hasDemo(run.key))) return 'waiting';
    return this.post(run.key, 'pull request');
  }

  private async post(key: string, after: string): Promise<AutoBroadcastResult> {
    if (this.running.has(key)) return 'already';
    this.running.add(key);
    try {
      if (await this.deps.posted(key)) return 'already';
      if (await this.deps.reviewStarted(key)) {
        await this.deps.markPosted(key, this.deps.now());
        return 'already';
      }
      if (!(await this.deps.hasOpenPullRequest(key))) return 'waiting';
      let detail = 'Discord did not accept the broadcast (check the webhook in Settings)';
      let sent = false;
      try {
        sent = await this.deps.broadcast(key);
      } catch (error) {
        detail = error instanceof Error ? error.message : 'unknown error';
      }
      if (!sent) {
        console.error(`[Broadcast] automatic broadcast of ${key} failed:`, detail);
        await this.deps.event(key, 'BROADCAST_FAILED', detail).catch(() => undefined);
        return 'failed';
      }
      await this.deps.markPosted(key, this.deps.now());
      await this.deps.event(key, 'BROADCAST', `posted to Discord after the ${after}`).catch(() => undefined);
      return 'posted';
    } finally {
      this.running.delete(key);
    }
  }
}

const AUTO_BROADCAST_CACHE = 'auto-broadcast';
const storage = new StorageService();
const storageAPI = new StorageAPI();
const jiraAPI = new JiraAPI();
const githubAPI = new GitHubAPI();
const discordAPI = new DiscordAPI();
const discordService = new DiscordService();
const roleLookup = new RoleLookup({
  config: async () => {
    const settings = await storageAPI.getSettings();
    const token = settings[SETTING_KEYS.token] || workspaceDiscordSetting(SETTING_KEYS.token);
    const guild = settings[SETTING_KEYS.guild] || workspaceDiscordSetting(SETTING_KEYS.guild);
    return token && guild ? { token, guild } : null;
  },
  request: async (path, token) => {
    const response = await fetch(`${discordApiBase()}${path}`, { headers: { Authorization: `Bot ${token}` }, signal: AbortSignal.timeout(15000) });
    return { status: response.status, body: await response.json().catch(() => null) };
  },
  now: () => Date.now(),
});

export const broadcastDeps: BroadcastDeps = {
  relation: (key) => storageAPI.getTicketRelationGroup(key),
  ticket: (key) => jiraAPI.getTicket(key),
  pullRequests: (key) => githubAPI.getPullRequestsForTicket(key),
  demoLink: (key) => storageAPI.getDemoLink(key),
  settings: () => storageAPI.getSettings(),
  send: (payload) => discordAPI.sendSummary(payload),
  move: (key, status) => jiraAPI.transitionTicket(key, status),
  markPosted: (key) => storage.upsertCache(AUTO_BROADCAST_CACHE, key, { at: new Date().toISOString() }, 0),
  followUp: (post) => sendPrFollowUps({
    roleId: (name) => roleLookup.id(name),
    post: (content, allowedMentions) => discordService.sendToThread(String(post.settings.discordWebhookUrl || ''), post.threadId, content, allowedMentions),
    push: (message) => eventPush.send('needsYou', message),
  }, post),
  forumTags: (post) => forumTags.postTags(post),
  forumPosted: (keys, threadId) => forumTags.posted(keys, threadId),
};

export const autoBroadcast = new AutoBroadcast({
  posted: async (key) => Boolean(await storage.getCache(AUTO_BROADCAST_CACHE, key)),
  markPosted: (key, at) => storage.upsertCache(AUTO_BROADCAST_CACHE, key, { at: at.toISOString() }, 0),
  hasDemo: async (key) => Boolean(await storageAPI.getDemoLink(key)),
  reviewStarted: async (key) => {
    const ticket = await jiraAPI.getTicket(key);
    return Boolean(ticket) && !isBeforeReview(ticket.status);
  },
  // A draft pull request is not up for review yet, so it does not count.
  hasOpenPullRequest: async (key) => (await githubAPI.getPullRequestsForTicket(key, { fresh: true })).some((pr) => pr.status === 'open'),
  broadcast: (key) => sendBroadcast(broadcastDeps, { ticketKey: key }),
  event: (key, kind, detail) => orchestratorService.recordEvent(key, kind, detail),
  now: () => new Date(),
});
