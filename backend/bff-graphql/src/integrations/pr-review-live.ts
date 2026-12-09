import { GitHubAPI } from '../datasources/GitHubAPI';
import { JiraAPI } from '../datasources/JiraAPI';
import { decrypt } from '../storage/crypto';
import { StorageService } from '../storage/service';
import { isSettledStatus } from './attention';
import { ROW_VERSION } from './discord-reader';
import { discordReader } from './discord-reader-live';
import { channelStore, threadService } from './discord-threads';
import { buildPrReview, type AutoReviewFact, type TicketFact } from './pr-review';
import { webhookIdOf } from './review-findings';

const storage = new StorageService();
const github = new GitHubAPI();
const jira = new JiraAPI();
const PULL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)$/;
const LOGIN_RETRY_MS = 10 * 60_000;
const AUTO_REVIEWS = 300;
let login: { at: number; value: string | null } | null = null;

async function githubLogin(): Promise<string | null> {
  if (login && (login.value || Date.now() - login.at < LOGIN_RETRY_MS)) return login.value;
  const value = await github.viewerLogin().catch(() => null);
  login = { at: Date.now(), value };
  return value;
}

/** The PR Review page from what DOCK already keeps: the pull request threads, the cached GitHub reviews, Jira and the auto reviews. */
export async function prReviewView(now = new Date()) {
  const [config, status, channels, stored, settings, autoReviews, githubLoginValue] = await Promise.all([
    discordReader.config(), discordReader.status(), channelStore.list(), threadService.list(),
    storage.getSettingValues(['discordUserId', 'discordWebhookUrl']), storage.getAutoReviews(AUTO_REVIEWS), githubLogin(),
  ]);
  const values = new Map(settings.map((row) => [row.key, row.value]));
  const on = new Set(channels.filter((channel) => channel.enabled && channel.kind === 'pr').map((channel) => channel.id));
  const rows = stored.filter((row) => on.has(row.channelId) && row.version === ROW_VERSION && row.kind === 'pr' && row.state !== 'CLOSED');
  const urls = [...new Set(rows.flatMap((row) => (row.posterPrs?.length ? row.posterPrs : row.prs)))];
  const pullRequests = urls.flatMap((url) => {
    const match = PULL.exec(url);
    return match ? [{ url, owner: match[1], repo: match[2], number: Number(match[3]) }] : [];
  });
  const keys = [...new Set(rows.flatMap((row) => row.tickets))];
  const [cached, found] = await Promise.all([
    github.pullReviews(pullRequests),
    Promise.all(keys.map((key) => jira.getTicket(key).catch(() => null))),
  ]);
  const tickets = new Map<string, TicketFact>();
  found.forEach((ticket: any, index) => { if (ticket) tickets.set(keys[index], { status: ticket.status ? String(ticket.status) : null, issueType: ticket.issueType ? String(ticket.issueType) : null }); });
  const reviews = new Map<string, AutoReviewFact>();
  for (const review of autoReviews) if (!reviews.has(review.prUrl)) reviews.set(review.prUrl, { status: review.status, round: review.round });
  const sections = buildPrReview({
    rows,
    me: { discordId: values.get('discordUserId')?.trim() || '', webhookId: webhookIdOf(decrypt(values.get('discordWebhookUrl') ?? '').trim()), githubLogin: githubLoginValue },
    pulls: cached.pulls,
    tickets,
    autoReviews: reviews,
    isSettled: isSettledStatus,
    now,
  });
  return {
    configured: Boolean(config),
    syncedAt: status.syncedAt,
    githubAt: cached.at ? new Date(cached.at).toISOString() : null,
    githubLogin: githubLoginValue,
    error: status.error,
    ...sections,
  };
}
