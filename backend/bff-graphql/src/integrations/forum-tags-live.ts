import { StorageAPI } from '../datasources/StorageAPI';
import { StorageService } from '../storage/service';
import { reporterName } from './dock-issues';
import { workspaceDiscordSetting } from './discord-team';
import { SETTING_KEYS } from './discord-reader';
import { ForumTags } from './forum-tags';
import { discordApiBase } from './mock-base';

const CACHE = 'forum-tags';
const THREAD_TTL_SECONDS = 90 * 24 * 3600;
const storage = new StorageService();
const storageAPI = new StorageAPI();

export const forumTags = new ForumTags({
  token: async () => (await storageAPI.getSettings())[SETTING_KEYS.token] || workspaceDiscordSetting(SETTING_KEYS.token),
  webhookUrl: async () => String((await storageAPI.getSettings()).discordWebhookUrl || ''),
  webhookChannel: async (webhookUrl) => {
    const response = await fetch(webhookUrl, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const body = await response.json().catch(() => null) as { channel_id?: unknown } | null;
    return typeof body?.channel_id === 'string' ? body.channel_id : null;
  },
  request: async (method, path, token, body) => {
    const response = await fetch(`${discordApiBase()}${path}`, {
      method,
      headers: { Authorization: `Bot ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  },
  settings: () => storageAPI.getSettings(),
  ownerNames: () => [...new Set([process.env.CODER_WORKSPACE_OWNER_NAME?.trim() ?? '', reporterName()].filter(Boolean))],
  threadOf: async (key) => {
    const value = await storage.getCache(CACHE, `thread:${key.toUpperCase()}`) as { threadId?: unknown } | null;
    return typeof value?.threadId === 'string' ? value.threadId : null;
  },
  rememberThread: (key, threadId) => storage.upsertCache(CACHE, `thread:${key.toUpperCase()}`, { threadId }, THREAD_TTL_SECONDS),
  refusedAt: async () => {
    const value = await storage.getCache(CACHE, 'done-refused') as { at?: unknown } | null;
    return typeof value?.at === 'string' ? value.at : null;
  },
  setRefused: (at) => storage.upsertCache(CACHE, 'done-refused', { at }, 0),
  now: () => Date.now(),
  log: (message) => console.warn(message),
});
