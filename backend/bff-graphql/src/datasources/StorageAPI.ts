import { isAbsolute } from 'node:path';
import { StorageService } from '../storage/service';
import { discordTeam, workspaceDiscordSetting } from '../integrations/discord-team';
import { readImageList } from '../integrations/discord-post';
import { ARENA_SETTINGS, MESSAGE_KEYS, PERSONALITIES_KEY, arenaSetting, chosenPersonality, isArenaSetting, isMessageSetting, messageFormat, personalities, readPersonalities } from '../integrations/auto-review';
import { LIGHT_KEYS, isLightSetting, lightSettings } from '../integrations/light-runner';
import { DEFAULT_DISCORD_MESSAGE_TEMPLATE, normalizeDiscordMessageTemplate } from '../integrations/discord';
import { DEFAULT_PR_TAG_TEMPLATE, MAX_PR_TAG_ROLE_LENGTH, normalizePrTagRole, normalizePrTagTemplate } from '../integrations/pr-followup';
import { forgetNotificationPrefs, parseNotificationPrefs, validateNotificationPrefs } from '../integrations/notification-prefs';
import { isMockDiscordWebhookUrl } from '../integrations/mock-base';

const MIN_SERVICE_HEALTH_REFRESH_SECONDS = 5;
/** A Discord webhook link: https on discord.com or discordapp.com, /api/webhooks/<id>/<token>. */
export const isDiscordWebhookUrl = (value: string) => {
  if (isMockDiscordWebhookUrl(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['discord.com', 'discordapp.com'].includes(url.hostname) && /^\/api\/webhooks\/\d+\/[\w-]+\/?$/.test(url.pathname);
  } catch {
    return false;
  }
};
const MAX_SERVICE_HEALTH_REFRESH_SECONDS = 86_400;
export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'] as const;
/** What a chat offers; "default" (ask before each tool) stays for the cron's manual mode only. */
/** A value updateSettings refuses; the message says which setting and why. */
export class SettingsInputError extends Error {}

export const CHAT_MODES = ['auto', 'plan', 'acceptEdits', 'bypassPermissions'] as const;
export const RTK_SETTINGS = ['on', 'off'] as const;
export const CAVEMAN_LEVELS = ['off', 'lite', 'full', 'ultra'] as const;
export const STORAGE_PLUGINS = ['s3', 'local', 'none'] as const;
export const VOICE_PLUGINS = ['elevenlabs', 'none'] as const;
export const MAX_PARALLEL_TURNS = 6;
/** A saved turn count, or null when it is unset or not a whole number from 1 to MAX_PARALLEL_TURNS. */
/** Where the owner's answer to an I-n or D-n goes: a new session (default) or the ticket's last Task session. */
export const OWNER_REPLY_SESSIONS = ['new', 'last'] as const;
export type OwnerReplySession = typeof OWNER_REPLY_SESSIONS[number];
export const ownerReplySession = (value: unknown): OwnerReplySession => (value === 'last' ? 'last' : 'new');

export const parallelTurns = (value: unknown): number | null => {
  const n = Number(value);
  return String(value ?? '').trim() !== '' && Number.isInteger(n) && n >= 1 && n <= MAX_PARALLEL_TURNS ? n : null;
};
const MAX_CHAT_DEFAULT_CHARS = 100;
const JIRA_TICKET_KEY = /^[A-Z][A-Z0-9_]{0,31}-[1-9]\d{0,9}$/;

export const normalizeTicketKey = (value: unknown) => {
  const key = String(value || '').trim().toUpperCase();
  if (!JIRA_TICKET_KEY.test(key)) throw new Error('Invalid Jira ticket key');
  return key;
};

export const isValidServiceHealthRefreshSeconds = (value: unknown) => {
  const seconds = Number(value);
  return Number.isInteger(seconds)
    && seconds >= MIN_SERVICE_HEALTH_REFRESH_SECONDS
    && seconds <= MAX_SERVICE_HEALTH_REFRESH_SECONDS;
};

export class StorageAPI {
  private readonly sensitiveKeys = new Set([
    'jiraApiToken', 'githubToken', 'discordWebhookUrl', 'discordBotToken', 'googleClientSecret', 'googleRefreshToken',
  ]);

  constructor(private readonly storage = new StorageService()) {}

  getDemoLink(ticketKey: string) {
    return this.storage.getDemoLink(ticketKey).catch(() => null);
  }

  listDemoLinks() {
    return this.storage.listDemoLinks();
  }

  async saveDemoLink(ticketKey: string, url: string) {
    try {
      await this.storage.upsertDemoLink(ticketKey, url);
      return true;
    } catch (error) {
      console.error(`[Storage] Failed to save demo link for ${ticketKey}:`, error instanceof Error ? error.message : error);
      return false;
    }
  }

  async getTicketRelationGroup(ticketKeyInput: string) {
    const ticketKey = normalizeTicketKey(ticketKeyInput);
    const relations = await this.storage.getTicketDependencies();
    const parentByTicket = new Map(relations.map((relation) => [relation.ticketKey, relation.dependsOnKey]));
    const adjacency = new Map<string, Set<string>>();
    const connect = (first: string, second: string) => {
      if (!adjacency.has(first)) adjacency.set(first, new Set());
      adjacency.get(first)?.add(second);
    };
    relations.forEach(({ ticketKey: child, dependsOnKey: parent }) => {
      connect(child, parent);
      connect(parent, child);
    });

    const group = new Set([ticketKey]);
    const queue = [ticketKey];
    while (queue.length > 0) {
      const current = queue.shift() as string;
      for (const related of adjacency.get(current) || []) {
        if (group.has(related)) continue;
        group.add(related);
        queue.push(related);
      }
    }

    let primaryKey = ticketKey;
    const visited = new Set<string>();
    while (parentByTicket.has(primaryKey) && !visited.has(primaryKey)) {
      visited.add(primaryKey);
      primaryKey = parentByTicket.get(primaryKey) as string;
    }
    const ticketKeys = [primaryKey, ...[...group].filter((key) => key !== primaryKey).sort()];
    return { primaryKey, dependsOnKey: parentByTicket.get(ticketKey) || null, ticketKeys };
  }

  async setTicketDependency(ticketKeyInput: string, dependsOnKeyInput: string) {
    const ticketKey = normalizeTicketKey(ticketKeyInput);
    const dependsOnKey = normalizeTicketKey(dependsOnKeyInput);
    if (ticketKey === dependsOnKey) throw new Error('A ticket cannot depend on itself');
    const parentGroup = await this.getTicketRelationGroup(dependsOnKey);
    if (parentGroup.ticketKeys.includes(ticketKey)) throw new Error('Ticket dependency would create a cycle');
    await this.storage.upsertTicketDependency(ticketKey, dependsOnKey);
    return this.getTicketRelationGroup(ticketKey);
  }

  private orders: { at: number; value: Promise<Map<string, number>> } | null = null;

  /** DOCK work order numbers by ticket key, read at most once every two seconds (one board render asks per ticket). */
  ticketOrders(): Promise<Map<string, number>> {
    if (!this.orders || Date.now() - this.orders.at > 2000) this.orders = { at: Date.now(), value: this.storage.getTicketOrders() };
    return this.orders.value;
  }

  async setTicketOrder(ticketKeyInput: string, position: number) {
    if (!Number.isInteger(position) || position < 1 || position > 999) throw new Error('The order must be a whole number from 1 to 999');
    await this.storage.setTicketOrder(normalizeTicketKey(ticketKeyInput), position);
    this.orders = null;
  }

  async clearTicketOrder(ticketKeyInput: string) {
    await this.storage.deleteTicketOrder(normalizeTicketKey(ticketKeyInput));
    this.orders = null;
  }

  private manual: { at: number; value: Promise<Set<string>> } | null = null;

  /** Tickets the owner works by hand, read at most once every two seconds like the work order. */
  manualTickets(): Promise<Set<string>> {
    if (!this.manual || Date.now() - this.manual.at > 2000) this.manual = { at: Date.now(), value: this.storage.getManualTicketKeys() };
    return this.manual.value;
  }

  async setTicketManual(ticketKeyInput: string, manual: boolean) {
    await this.storage.setTicketManual(normalizeTicketKey(ticketKeyInput), manual);
    this.manual = null;
  }

  async clearTicketDependency(ticketKeyInput: string) {
    const ticketKey = normalizeTicketKey(ticketKeyInput);
    await this.storage.deleteTicketDependency(ticketKey);
    return this.getTicketRelationGroup(ticketKey);
  }

  async getSettings(): Promise<Record<string, any>> {
    const [rawSettings, hasMasterPin] = await Promise.all([
      this.storage.getSettings(), this.storage.hasMasterPin(),
    ]);
    const formatted: Record<string, any> = {};
    rawSettings.forEach((item) => { formatted[item.key] = item.value; });
    formatted.hasMasterPin = hasMasterPin;
    return formatted;
  }

  async getAutoReviews(take = 30) {
    return (await this.storage.getAutoReviews(take)).map((row) => ({ ...row, startedAt: row.startedAt.toISOString(), finishedAt: row.finishedAt?.toISOString() ?? null, postAt: row.postAt?.toISOString() ?? null, postImages: readImageList(row.postImages) }));
  }

  hasMasterPin() {
    return this.storage.hasMasterPin();
  }

  async getDiscordUserId() {
    return (await this.storage.getSettingValues(['discordUserId']))[0]?.value || null;
  }

  async getPublicSettings() {
    const settings: any = await this.getSettings();
    const saved = new Map<string, string>(Object.entries(settings));
    const post = messageFormat('post', saved);
    const reply = messageFormat('reply', saved);
    return {
      jiraUrl: settings.jiraUrl || null,
      jiraEmail: settings.jiraEmail || null,
      jiraProjectKeys: settings.jiraProjectKeys || null,
      githubRepos: settings.githubRepos || null,
      googleClientId: settings.googleClientId || null,
      googleCalendarId: settings.googleCalendarId || 'primary',
      hasJiraApiToken: Boolean(settings.jiraApiToken),
      hasGithubToken: Boolean(settings.githubToken),
      hasDiscordWebhookUrl: Boolean(settings.discordWebhookUrl),
      discordMessageTemplate: settings.discordMessageTemplate || DEFAULT_DISCORD_MESSAGE_TEMPLATE,
      prTagEnabled: settings.prTagEnabled !== 'false',
      prTagTemplate: settings.prTagTemplate || DEFAULT_PR_TAG_TEMPLATE,
      prTagRole: normalizePrTagRole(settings.prTagRole),
      forumTagsEnabled: settings.forumTagsEnabled !== 'false',
      forumDoneTagEnabled: settings.forumDoneTagEnabled !== 'false',
      hasDiscordBotToken: Boolean(settings.discordBotToken),
      discordManagedToken: !settings.discordBotToken && Boolean(workspaceDiscordSetting('discordBotToken')),
      discordManagedGuild: settings.discordGuildId ? null : workspaceDiscordSetting('discordGuildId'),
      discordTeamChannels: discordTeam()?.channels.length ?? 0,
      discordGuildId: settings.discordGuildId || null,
      discordUserId: settings.discordUserId || null,
      autoReviewOnIt: settings.autoReviewOnIt === 'true',
      autoLgtm: settings.autoLgtm === 'true',
      autoReviewPostDiscord: settings.autoReviewPostDiscord !== 'false',
      reviewPostDelayMinutes: arenaSetting('reviewPostDelayMinutes', settings.reviewPostDelayMinutes),
      reviewReReviewOnCommit: settings.reviewReReviewOnCommit === 'true',
      reviewReReviewWaitMinutes: arenaSetting('reviewReReviewWaitMinutes', settings.reviewReReviewWaitMinutes),
      reviewMaxRounds: arenaSetting('reviewMaxRounds', settings.reviewMaxRounds),
      reviewOnItRetrigger: settings.reviewOnItRetrigger === 'true',
      reviewOnItRetriggerHours: arenaSetting('reviewOnItRetriggerHours', settings.reviewOnItRetriggerHours),
      reviewReminder: settings.reviewReminder !== 'false',
      reviewReminderHours: arenaSetting('reviewReminderHours', settings.reviewReminderHours),
      reviewFindingsToTask: settings.reviewFindingsToTask !== 'false',
      reviewFindingsAutoReply: settings.reviewFindingsAutoReply !== 'false',
      reviewPostFormat: post.format,
      reviewPostSkill: post.skill,
      reviewPostTemplate: post.template,
      reviewReplyFormat: reply.format,
      reviewReplySkill: reply.skill,
      reviewReplyTemplate: reply.template,
      reviewPostPersonality: chosenPersonality('post', saved).name,
      reviewReplyPersonality: chosenPersonality('reply', saved).name,
      reviewPersonalities: JSON.stringify(personalities(settings[PERSONALITIES_KEY])),
      ...lightSettings(saved),
      hasGoogleClientSecret: Boolean(settings.googleClientSecret),
      googleCalendarConnected: Boolean(settings.googleRefreshToken),
      serviceHealthRefreshSeconds: isValidServiceHealthRefreshSeconds(settings.serviceHealthRefreshSeconds)
        ? Number(settings.serviceHealthRefreshSeconds)
        : 60,
      hasMasterPin: Boolean(settings.hasMasterPin),
      chatDefaultModel: settings.chatDefaultModel || null,
      chatDefaultEffort: settings.chatDefaultEffort || null,
      chatDefaultMode: settings.chatDefaultMode || null,
      chatRtk: settings.chatRtk || 'on',
      chatCaveman: settings.chatCaveman || 'full',
      chatParallelTurns: parallelTurns(settings.chatParallelTurns)?.toString() ?? null,
      ownerReplySession: ownerReplySession(settings.ownerReplySession),
      notificationPrefs: JSON.stringify(parseNotificationPrefs(settings.notificationPrefs)),
      planningConfluenceParent: settings.planningConfluenceParent || null,
      planningPlanner: settings.planningPlanner || null,
    };
  }

  async updateSettings(input: Record<string, unknown>) {
    let saved: Record<string, unknown>;
    try {
      if (input.serviceHealthRefreshSeconds != null
        && !isValidServiceHealthRefreshSeconds(input.serviceHealthRefreshSeconds)) {
        throw new Error('Invalid service health refresh interval');
      }
      for (const key of ['chatDefaultModel', 'chatDefaultEffort'] as const) {
        if (input[key] != null && String(input[key]).length > MAX_CHAT_DEFAULT_CHARS) throw new Error('Invalid chat default');
      }
      if (input.chatDefaultMode != null && input.chatDefaultMode !== '' && !(CHAT_MODES as readonly string[]).includes(String(input.chatDefaultMode))) throw new Error('Invalid chat default mode');
      if (input.chatRtk != null && !(RTK_SETTINGS as readonly string[]).includes(String(input.chatRtk))) throw new Error('Invalid RTK setting');
      if (input.chatCaveman != null && !(CAVEMAN_LEVELS as readonly string[]).includes(String(input.chatCaveman))) throw new Error('Invalid caveman level');
      if (input.chatParallelTurns != null && input.chatParallelTurns !== '' && parallelTurns(input.chatParallelTurns) === null) throw new Error('Invalid turn count');
      if (input.ownerReplySession != null && !(OWNER_REPLY_SESSIONS as readonly string[]).includes(String(input.ownerReplySession))) throw new Error('Invalid owner reply session');
      if (input.storagePlugin != null && !(STORAGE_PLUGINS as readonly string[]).includes(String(input.storagePlugin))) throw new Error('Invalid storage plugin');
      if (input.voicePlugin != null && !(VOICE_PLUGINS as readonly string[]).includes(String(input.voicePlugin))) throw new Error('Invalid voice plugin');
      if (input.storageLocalDir != null && input.storageLocalDir !== '' && (String(input.storageLocalDir).length > 500 || !isAbsolute(String(input.storageLocalDir).trim()))) throw new Error('Invalid local folder');
      if (input.discordMessageTemplate != null) normalizeDiscordMessageTemplate(String(input.discordMessageTemplate));
      if (input.prTagEnabled != null && input.prTagEnabled !== 'true' && input.prTagEnabled !== 'false') throw new Error('Invalid reviewer tag setting');
      if (input.prTagTemplate != null) normalizePrTagTemplate(String(input.prTagTemplate));
      if (input.prTagRole != null && (String(input.prTagRole).length > MAX_PR_TAG_ROLE_LENGTH || /[\r\n]/.test(String(input.prTagRole)))) throw new Error('Invalid reviewer role');
      for (const key of ['forumTagsEnabled', 'forumDoneTagEnabled'] as const) {
        if (input[key] != null && input[key] !== 'true' && input[key] !== 'false') throw new Error(`Invalid forum tag setting: ${key}`);
      }
      for (const key of ['autoReviewOnIt', 'autoLgtm', 'reviewFindingsToTask', 'autoReviewPostDiscord', 'reviewFindingsAutoReply', 'reviewReReviewOnCommit', 'reviewOnItRetrigger', 'reviewReminder'] as const) {
        if (input[key] != null && input[key] !== 'true' && input[key] !== 'false') throw new Error(`Invalid auto review setting: ${key}`);
      }
      for (const key of [...Object.values(MESSAGE_KEYS.post), ...Object.values(MESSAGE_KEYS.reply)]) {
        if (input[key] != null && input[key] !== '' && !isMessageSetting(key, input[key])) throw new Error(`Invalid Discord message setting: ${key}`);
      }
      if (input[PERSONALITIES_KEY] != null && !readPersonalities(input[PERSONALITIES_KEY])) throw new Error('Invalid guild personalities');
      for (const key of LIGHT_KEYS) {
        if (input[key] != null && !isLightSetting(key, input[key])) throw new Error(`Invalid light runner setting: ${key}`);
      }
      for (const key of Object.keys(ARENA_SETTINGS) as Array<keyof typeof ARENA_SETTINGS>) {
        if (input[key] != null && !isArenaSetting(key, input[key])) throw new Error(`Invalid review arena setting: ${key}`);
      }
      if (input.planningConfluenceParent != null && input.planningConfluenceParent !== '' && !/^\d{1,20}$/.test(String(input.planningConfluenceParent).trim())) throw new Error('Invalid Confluence page id');
      if (input.planningPlanner != null && String(input.planningPlanner).length > 120) throw new Error('Invalid planner');
      if (input.discordWebhookUrl != null && String(input.discordWebhookUrl).trim() !== '' && !isDiscordWebhookUrl(String(input.discordWebhookUrl).trim())) throw new Error('Invalid Discord webhook');
      if (input.discordUserId != null && input.discordUserId !== '' && !/^\d{5,25}$/.test(String(input.discordUserId).trim())) throw new Error('Invalid Discord user id');
      saved = input.notificationPrefs == null ? input : { ...input, notificationPrefs: JSON.stringify(validateNotificationPrefs(String(input.notificationPrefs))) };
    } catch (error) {
      throw new SettingsInputError(error instanceof Error ? error.message : 'Invalid setting');
    }
    try {
      await Promise.all(Object.entries(saved)
        .filter(([key, value]) => !(this.sensitiveKeys.has(key)
          && (value == null || String(value).trim() === '')))
        .map(([key, value]) => this.storage.upsertSetting(key, value == null ? '' : String(value))));
      forgetNotificationPrefs();
      return true;
    } catch { return false; }
  }

  getQuickLinks() {
    return this.storage.getQuickLinks();
  }

  async addQuickLink(input: { title?: string; url?: string; color?: string }) {
    const title = input.title?.trim() || '';
    const url = input.url?.trim() || '';
    const color = input.color?.trim() || '#60a5fa';
    let parsedUrl: URL | null = null;
    try { parsedUrl = new URL(url); } catch { parsedUrl = null; }
    if (!title || title.length > 80 || !parsedUrl
      || !['http:', 'https:'].includes(parsedUrl.protocol) || url.length > 2048) {
      throw new Error('A title and a valid HTTP(S) URL are required');
    }
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('Invalid highlight color');
    return this.storage.createQuickLink({ title, url, color });
  }

  async removeQuickLink(id: string) {
    if (!id) return false;
    await this.storage.deleteQuickLink(id);
    return true;
  }

  async setMasterPin(pin: string) {
    if (!/^\d{4,6}$/.test(pin)) return false;
    await this.storage.setMasterPin(pin);
    return true;
  }

  verifyMasterPin(pin: string) {
    if (!/^\d{4,6}$/.test(pin)) return Promise.resolve(false);
    return this.storage.verifyMasterPin(pin).catch(() => false);
  }

  changeMasterPin(oldPin: string, newPin: string) {
    if (!/^\d{4,6}$/.test(newPin)) return Promise.resolve(false);
    return this.storage.changeMasterPin(oldPin, newPin).catch(() => false);
  }

  removeMasterPin(oldPin: string) {
    return this.storage.removeMasterPin(oldPin).catch(() => false);
  }
}
