import { slotsFor } from './pr-followup';

export const FORUM_TAG_KEYS = { enabled: 'forumTagsEnabled', done: 'forumDoneTagEnabled' } as const;
export const PRIORITY_TAGS: Record<string, string> = { highest: 'urgent', high: 'high', medium: 'medium', low: 'low', lowest: 'low' };
export const DONE_TAG = 'done';
const RESERVED = new Set(['urgent', 'high', 'medium', 'low', 'done', 'overdue', '-1', '-2']);
const PRIORITY_ORDER = ['highest', 'high', 'medium', 'low', 'lowest'];
const TAG_CACHE_MS = 10 * 60_000;
const MAX_APPLIED_TAGS = 5;

export interface ForumTag { id: string; name: string }

export interface ForumPostInput {
  settings: Record<string, unknown>;
  tickets: Array<{ key: string; issueType?: string | null; priority?: string | null }>;
  uatFix?: boolean;
  threadName?: string;
  customMessage?: string;
}

export const forumTagsOn = (settings: Record<string, unknown>) => settings[FORUM_TAG_KEYS.enabled] !== 'false';
export const doneTagOn = (settings: Record<string, unknown>) => settings[FORUM_TAG_KEYS.done] !== 'false';

export function reviewerCountTag(input: Pick<ForumPostInput, 'tickets' | 'uatFix' | 'threadName' | 'customMessage'>): '-1' | '-2' {
  if (input.uatFix || /\[hotfix\]/i.test(`${input.threadName ?? ''}\n${input.customMessage ?? ''}`)) return '-1';
  return slotsFor(input.tickets.map((ticket) => ticket.issueType)) ?? '-2';
}

export function priorityTag(priorities: Array<string | null | undefined>): string | null {
  const ranks = priorities.map((value) => PRIORITY_ORDER.indexOf(String(value ?? '').trim().toLowerCase())).filter((rank) => rank >= 0);
  return ranks.length ? PRIORITY_TAGS[PRIORITY_ORDER[Math.min(...ranks)]] : null;
}

export function nameTag(names: string[], tags: ForumTag[]): ForumTag | null {
  const people = tags.filter((tag) => !RESERVED.has(tag.name.trim().toLowerCase()));
  const wanted = names.map((name) => name.trim().toLowerCase()).filter(Boolean);
  const exact = people.find((tag) => wanted.includes(tag.name.trim().toLowerCase()));
  if (exact) return exact;
  const words = new Set(wanted.flatMap((name) => name.split(/[^a-z0-9]+/).filter((word) => word.length >= 3)));
  return people.find((tag) => words.has(tag.name.trim().toLowerCase())) ?? null;
}

export function tagIds(tags: ForumTag[], names: Array<string | null>): string[] {
  const ids = names.flatMap((name) => {
    const tag = name ? tags.find((item) => item.name.trim().toLowerCase() === name.toLowerCase()) : undefined;
    return tag ? [tag.id] : [];
  });
  return [...new Set(ids)].slice(0, MAX_APPLIED_TAGS);
}

export interface DiscordAnswer { status: number; body: unknown }

export interface ForumTagDeps {
  token(): Promise<string | null>;
  webhookUrl(): Promise<string>;
  webhookChannel(webhookUrl: string): Promise<string | null>;
  request(method: 'GET' | 'PATCH', path: string, token: string, body?: unknown): Promise<DiscordAnswer>;
  settings(): Promise<Record<string, unknown>>;
  ownerNames(): string[];
  threadOf(key: string): Promise<string | null>;
  rememberThread(key: string, threadId: string): Promise<unknown>;
  refusedAt(): Promise<string | null>;
  setRefused(at: string | null): Promise<unknown>;
  now(): number;
  log(message: string): void;
}

export type DoneResult = 'done' | 'already' | 'off' | 'no-thread' | 'no-tag' | 'refused' | 'failed';

export interface ForumTagStatus { name: string; nameTag: string | null; read: boolean; doneRefusedAt: string | null }

export class ForumTags {
  private forum: { webhook: string; channel: string | null } | null = null;
  private readonly cache = new Map<string, { at: number; tags: ForumTag[] }>();

  constructor(private readonly deps: ForumTagDeps, private readonly ttlMs = TAG_CACHE_MS) {}

  private async tagsOf(channel: string, token: string): Promise<ForumTag[] | null> {
    const kept = this.cache.get(channel);
    if (kept && this.deps.now() - kept.at <= this.ttlMs) return kept.tags;
    const answer = await this.deps.request('GET', `/channels/${encodeURIComponent(channel)}`, token);
    if (answer.status < 200 || answer.status >= 300) return null;
    const raw = (answer.body as { available_tags?: Array<{ id?: unknown; name?: unknown }> } | null)?.available_tags ?? [];
    const tags = raw.filter((tag): tag is ForumTag => typeof tag?.id === 'string' && typeof tag?.name === 'string');
    this.cache.set(channel, { at: this.deps.now(), tags });
    return tags;
  }

  async forumTags(): Promise<ForumTag[] | null> {
    const [token, webhook] = await Promise.all([this.deps.token(), this.deps.webhookUrl()]);
    if (!token || !webhook) return null;
    if (this.forum?.webhook !== webhook || !this.forum.channel) this.forum = { webhook, channel: await this.deps.webhookChannel(webhook) };
    return this.forum.channel ? this.tagsOf(this.forum.channel, token) : null;
  }

  async postTags(input: ForumPostInput): Promise<string[]> {
    if (!forumTagsOn(input.settings)) return [];
    try {
      const tags = await this.forumTags();
      if (!tags?.length) return [];
      const owner = nameTag(this.deps.ownerNames(), tags);
      return tagIds(tags, [reviewerCountTag(input), priorityTag(input.tickets.map((ticket) => ticket.priority)), owner?.name ?? null]);
    } catch (error) {
      this.deps.log(`[ForumTags] tags were left out: ${error instanceof Error ? error.message : 'unknown error'}`);
      return [];
    }
  }

  async posted(keys: string[], threadId: string): Promise<void> {
    await Promise.all(keys.map((key) => this.deps.rememberThread(key, threadId).catch(() => undefined)));
  }

  async markDone(key: string): Promise<DoneResult> {
    try {
      if (!doneTagOn(await this.deps.settings())) return 'off';
      const token = await this.deps.token();
      const threadId = await this.deps.threadOf(key);
      if (!token || !threadId) return 'no-thread';
      const thread = await this.deps.request('GET', `/channels/${encodeURIComponent(threadId)}`, token);
      if (thread.status === 403) return this.refused(key, 'the bot cannot read the thread');
      if (thread.status < 200 || thread.status >= 300) return 'failed';
      const body = (thread.body ?? {}) as { parent_id?: unknown; applied_tags?: unknown };
      const applied = Array.isArray(body.applied_tags) ? body.applied_tags.filter((id): id is string => typeof id === 'string') : [];
      const tags = typeof body.parent_id === 'string' ? await this.tagsOf(body.parent_id, token) : null;
      const done = tags?.find((tag) => tag.name.trim().toLowerCase() === DONE_TAG);
      if (!done) return 'no-tag';
      if (applied.includes(done.id)) return 'already';
      const next = [...applied.slice(-(MAX_APPLIED_TAGS - 1)), done.id];
      const answer = await this.deps.request('PATCH', `/channels/${encodeURIComponent(threadId)}`, token, { applied_tags: next });
      if (answer.status === 403) return this.refused(key, 'the bot needs Manage Threads');
      if (answer.status < 200 || answer.status >= 300) {
        this.deps.log(`[ForumTags] done tag of ${key}: Discord answered ${answer.status}`);
        return 'failed';
      }
      if (await this.deps.refusedAt()) await this.deps.setRefused(null);
      return 'done';
    } catch (error) {
      this.deps.log(`[ForumTags] done tag of ${key} failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      return 'failed';
    }
  }

  private async refused(key: string, why: string): Promise<DoneResult> {
    if (!(await this.deps.refusedAt())) {
      this.deps.log(`[ForumTags] done tag of ${key} refused: ${why}`);
      await this.deps.setRefused(new Date(this.deps.now()).toISOString());
    }
    return 'refused';
  }

  async status(): Promise<ForumTagStatus> {
    const names = this.deps.ownerNames();
    const tags = await this.forumTags().catch(() => null);
    return {
      name: names[0] ?? '',
      nameTag: tags ? nameTag(names, tags)?.name ?? null : null,
      read: Boolean(tags),
      doneRefusedAt: await this.deps.refusedAt().catch(() => null),
    };
  }
}
