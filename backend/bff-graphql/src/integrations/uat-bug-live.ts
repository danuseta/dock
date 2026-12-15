import { GitHubAPI } from '../datasources/GitHubAPI';
import { JiraAPI } from '../datasources/JiraAPI';
import { StorageAPI } from '../datasources/StorageAPI';
import { dockMode } from '../mode';
import { StorageService } from '../storage/service';
import { chatService } from './chat';
import { DiscordService } from './discord';
import { forumTags } from './forum-tags-live';
import { JiraSprintClient, createJiraHttp } from './jira-sprint';
import { lessonsFileFor } from './lessons-hook';
import { UAT_BUG_FIX_KEY, readUatBugFix } from './ops-rules';
import { orchestratorService } from './orchestrator';
import { orchestratorCron } from './orchestrator-cron-live';
import { UAT_FIX, UatBugFix, qaResultsOnly, readUatBugMarker } from './uat-bug';

const CACHE = 'uat-bug-fix';
const storage = new StorageService();
const storageAPI = new StorageAPI();
const github = new GitHubAPI();
const discord = new DiscordService();
const jira = new JiraAPI();

async function jiraClient(): Promise<JiraSprintClient> {
  const settings = await storage.getSettings();
  const value = (key: string) => settings.find((setting) => setting.key === key)?.value || '';
  const credentials = { domain: value('jiraUrl'), email: value('jiraEmail'), apiToken: value('jiraApiToken') };
  if (!credentials.domain || !credentials.email || !credentials.apiToken) throw new Error('Jira credentials are not configured in Settings');
  return new JiraSprintClient(createJiraHttp(credentials));
}

export const uatBugFix = new UatBugFix({
  comments: async (key) => {
    const client = await jiraClient();
    return qaResultsOnly(await client.comments(key), (await client.me().catch(() => null))?.accountId ?? null);
  },
  message: (key, prompt) => orchestratorCron.taskMessage(key, prompt),
  pullRequests: async (key) => (await github.getPullRequestsForTicket(key, { fresh: true }))
    .map((pr) => ({ url: pr.url, status: pr.status, repo: pr.repo, number: pr.number, headBranch: pr.headBranch })),
  post: async (threadName, content) => {
    const settings = await storageAPI.getSettings();
    const webhookUrl = String(settings.discordWebhookUrl || '');
    if (!webhookUrl) return false;
    const key = /\[([A-Z][A-Z0-9_]{1,31}-\d+)\]/.exec(threadName)?.[1];
    const ticket = key ? await jira.getTicket(key).catch(() => null) : null;
    const appliedTags = key ? await forumTags.postTags({ settings, tickets: [{ key, issueType: ticket?.issueType, priority: ticket?.priority }], uatFix: true }) : [];
    const threadId = await discord.sendSummary({ ticket: { key: '', title: '', url: '' }, prs: [] }, webhookUrl, { customMessage: content, threadName, appliedTags });
    if (key && threadId) await forumTags.posted([key], threadId);
    return true;
  },
  marker: async (key) => readUatBugMarker(await storage.getCache(CACHE, key).catch(() => null)),
  setMarker: (key, marker) => storage.upsertCache(CACHE, key, marker, 0),
  event: (key, kind, detail) => orchestratorService.recordEvent(key, kind, detail),
  lessonsFile: (key) => lessonsFileFor(key),
  settings: async () => readUatBugFix((await storage.getSettingValues([UAT_BUG_FIX_KEY]))[0]?.value),
});

// A Task session ends a UAT fix with a UAT-FIX line; a fixed TC posts the fix pull request to Discord.
const turnEndedBefore = chatService.onTurnEnded;
chatService.onTurnEnded = (turn) => {
  turnEndedBefore(turn);
  if (!turn.ticketKey || turn.failed || dockMode() !== 'workspace') return;
  void storage.getNewestChatMessage(turn.sessionId, 'assistant', `${UAT_FIX} `)
    .then((message) => uatBugFix.fixReported(turn.ticketKey!, message?.text ?? null))
    .catch((error) => console.warn('[UatBugFix] fix result failed:', error instanceof Error ? error.message : 'unknown error'));
};
