import type { PushMessage } from './push';
import type { DuetLevel } from './duet-protocol';
import type { DuetSettings } from './duet-settings';

export interface NotifyInput { level: DuetLevel; title: string; body: string; actions?: Array<{ id: string; label: string }>; ticketKey?: string | null; messageId?: string | null }
export interface NotifyResult { push: boolean; dm: boolean; skipped: string[] }

export interface DuetNotifyDeps {
  settings(): Promise<DuetSettings>;
  push(message: PushMessage): Promise<unknown>;
  dm(userId: string, content: string): Promise<unknown>;
  record(saw: string, did: string, result: string, ticketKey: string | null): Promise<unknown>;
}

export class DuetNotify {
  private dmSkipRecorded = false;

  constructor(private readonly deps: DuetNotifyDeps) {}

  async notify(input: NotifyInput): Promise<NotifyResult> {
    const out: NotifyResult = { push: false, dm: false, skipped: [] };
    if (input.level === 'info') return out;
    const settings = await this.deps.settings();
    if (input.level === 'important' && settings.escalation !== false) out.skipped.push('digest');
    else if (settings.pushNotify) {
      const actions = (input.actions ?? []).slice(0, 2).map((action) => ({ action: action.id, title: action.label }));
      await this.deps.push({
        title: input.title,
        body: input.body.slice(0, 300),
        url: '/duet',
        tag: input.messageId ? `duet-${input.messageId}` : undefined,
        ...(actions.length ? { actions } : {}),
        data: { kind: 'duet', messageId: input.messageId ?? null },
      }).then(() => { out.push = true; }).catch((error) => out.skipped.push(`push: ${error instanceof Error ? error.message : 'failed'}`));
    } else out.skipped.push('push off');
    if (input.level !== 'need-you') return out;
    if (!settings.discordDm) {
      out.skipped.push('dm off');
      return out;
    }
    if (!settings.discordUserId) {
      out.skipped.push('no Discord user id');
      if (!this.dmSkipRecorded) {
        this.dmSkipRecorded = true;
        await this.deps.record(input.title, 'Skipped the Discord DM', 'No Discord user id in Duet settings', input.ticketKey ?? null).catch(() => undefined);
      }
      return out;
    }
    const buttons = (input.actions ?? []).map((action) => `[${action.label}]`).join(' ');
    await this.deps.dm(settings.discordUserId, `**${input.title}**\n${input.body}${buttons ? `\n${buttons} in DOCK › Duet` : ''}`)
      .then(() => { out.dm = true; })
      .catch((error) => out.skipped.push(`dm: ${error instanceof Error ? error.message : 'failed'}`));
    return out;
  }

  async pushDigest(count: number): Promise<boolean> {
    const settings = await this.deps.settings();
    if (!settings.pushNotify || count < 1) return false;
    return this.deps.push({ title: 'Duet', body: `${count} update${count === 1 ? '' : 's'} in the Duet digest`, url: '/duet', tag: 'duet-digest', data: { kind: 'duet', messageId: null } }).then(() => true, () => false);
  }
}
