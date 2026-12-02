export interface DiscordDmDeps {
  token(): Promise<string | null>;
  request(path: string, token: string, body: unknown): Promise<{ status: number; body: unknown }>;
}

const USER_ID = /^\d{5,25}$/;
const MAX_CONTENT = 2000;

export class DiscordDm {
  private readonly channels = new Map<string, string>();

  constructor(private readonly deps: DiscordDmDeps) {}

  async send(userId: string, content: string): Promise<string> {
    if (!USER_ID.test(userId)) throw new Error('No Discord user id for the DM');
    const token = await this.deps.token();
    if (!token) throw new Error('No Discord bot token in Settings');
    let channel = this.channels.get(userId);
    if (!channel) {
      const opened = await this.deps.request('/users/@me/channels', token, { recipient_id: userId });
      const id = (opened.body as { id?: unknown } | null)?.id;
      if (opened.status >= 300 || typeof id !== 'string') throw new Error(`Discord refused the DM channel (${opened.status})`);
      channel = id;
      this.channels.set(userId, id);
    }
    const sent = await this.deps.request(`/channels/${channel}/messages`, token, { content: content.slice(0, MAX_CONTENT), allowed_mentions: { parse: [] } });
    const id = (sent.body as { id?: unknown } | null)?.id;
    if (sent.status >= 300 || typeof id !== 'string') {
      this.channels.delete(userId);
      throw new Error(`Discord refused the DM (${sent.status})`);
    }
    return id;
  }
}
