const SECRET = /(?<![A-Za-z0-9])(dock_ing_[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|ATATT[A-Za-z0-9_-]{20,}|xox[abp]-[A-Za-z0-9-]+|sk-ant-[A-Za-z0-9_-]{20,}|https:\/\/(?:discord(?:app)?\.com)\/api\/webhooks\/\S+)/g;
export const maskSecrets = (text: string) => text.replace(SECRET, '[secret removed]');

export interface SenderResult { ok: boolean; result: string }
export interface SenderPr { url: string; number: number; checks: string; status: string }
export interface SenderAcLine { label: string; covered: boolean }

export interface DuetSendersDeps {
  addComment(key: string, text: string): Promise<string | null>;
  pullRequests(key: string): Promise<SenderPr[]>;
  acLines(key: string): Promise<SenderAcLine[] | null>;
  /** The ticket's Discord thread id, or null when none is known. */
  thread(key: string): Promise<string | null>;
  webhookUrl(): Promise<string | null>;
  post(webhookUrl: string, text: string, threadId: string, users: string[]): Promise<string>;
  /** Run ids of the ticket's local QA runs. */
  qaRunIds(key: string): Promise<string[]>;
  /** True when the path is a file on the ticket's blackboard or one of its demo videos. */
  evidenceFile(key: string, path: string): Promise<boolean>;
  /** Open teammate pull requests that block the ticket ("is blocked by" tickets). */
  blockingPrs(key: string): Promise<string[]>;
  blockedByTeammate(key: string): Promise<boolean>;
  /** Keeps the id of a message Duet posted, so the Discord source skips it. */
  posted(messageId: string): Promise<unknown>;
}

const LIVE = new Set(['open', 'draft']);
const PULL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;

export function discordGate(prs: SenderPr[], ac: SenderAcLine[] | null): string | null {
  const open = prs.filter((pr) => LIVE.has(pr.status));
  if (open.length === 0) return 'no open pull request';
  const notGreen = open.find((pr) => pr.checks !== 'passing');
  if (notGreen) return `CI ${notGreen.checks === 'failing' ? 'failing' : 'pending'} on #${notGreen.number}`;
  if (!ac || ac.length === 0) return 'no AC trace with path:line';
  const missing = ac.find((line) => !line.covered);
  if (missing) return `${missing.label} has no path:line`;
  return null;
}

export class DuetSenders {
  constructor(private readonly deps: DuetSendersDeps) {}

  async evidenceOk(key: string, evidence: string): Promise<boolean> {
    if (PULL.test(evidence)) return (await this.deps.pullRequests(key)).some((pr) => pr.url === evidence);
    if ((await this.deps.qaRunIds(key)).includes(evidence)) return true;
    if (/^[\w./ -]+$/.test(evidence) && !evidence.split(/[\\/]/).includes('..')) return this.deps.evidenceFile(key, evidence);
    return false;
  }

  async jiraComment(payload: { ticketKey?: unknown; text?: unknown; evidence?: unknown }): Promise<SenderResult> {
    const key = String(payload.ticketKey ?? '');
    const text = String(payload.text ?? '').trim();
    const evidence = String(payload.evidence ?? '').trim();
    if (!key || !text) return { ok: false, result: 'A Jira comment needs a ticket and a text' };
    if (!evidence) return { ok: false, result: 'Refused: a Jira comment needs evidence (QA run id, PR url or video path)' };
    if (!(await this.evidenceOk(key, evidence).catch(() => false))) {
      return { ok: false, result: `Refused: ${evidence.slice(0, 120)} is not a PR of ${key}, a known QA run or a blackboard or video file` };
    }
    const body = maskSecrets(`${text}\n\nEvidence: ${evidence}`);
    const id = await this.deps.addComment(key, body);
    return { ok: true, result: `Commented on ${key}${id ? ` (comment ${id})` : ''}` };
  }

  async announce(key: string, text: string): Promise<SenderResult> {
    const [thread, webhookUrl] = await Promise.all([this.deps.thread(key), this.deps.webhookUrl()]);
    if (!thread) return { ok: false, result: `no Discord thread for ${key}` };
    if (!webhookUrl) return { ok: false, result: 'no Discord webhook in Settings' };
    const id = await this.deps.post(webhookUrl, maskSecrets(text), thread, []);
    if (id) await this.deps.posted(id).catch(() => undefined);
    return { ok: true, result: `Posted to the ${key} thread (message ${id})` };
  }

  async discordPost(payload: { ticketKey?: unknown; text?: unknown; users?: unknown; ping?: unknown; blocker?: unknown }): Promise<SenderResult> {
    const key = String(payload.ticketKey ?? '');
    const text = String(payload.text ?? '').trim();
    if (!key || !text) return { ok: false, result: 'A Discord post needs a ticket and a text' };
    if (payload.ping === true) {
      if ((await this.deps.blockingPrs(key)).length === 0) return { ok: false, result: `Held: no open teammate PR blocks ${key}` };
    } else if (payload.blocker === true) {
      if (!(await this.deps.blockedByTeammate(key))) return { ok: false, result: `Held: the board does not show ${key} blocked by a teammate ticket` };
    } else {
      const [prs, ac] = await Promise.all([this.deps.pullRequests(key), this.deps.acLines(key)]);
      const held = discordGate(prs, ac);
      if (held) return { ok: false, result: `Held: ${held}` };
    }
    const [thread, webhookUrl] = await Promise.all([this.deps.thread(key), this.deps.webhookUrl()]);
    if (!thread) return { ok: false, result: `Held: no Discord thread for ${key}` };
    if (!webhookUrl) return { ok: false, result: 'Held: no Discord webhook in Settings' };
    const users = payload.blocker !== true && Array.isArray(payload.users) ? payload.users.map(String).filter((id) => /^\d{5,25}$/.test(id)) : [];
    const id = await this.deps.post(webhookUrl, maskSecrets(text), thread, users);
    if (id) await this.deps.posted(id).catch(() => undefined);
    return { ok: true, result: `Posted to the ${key} thread (message ${id})` };
  }
}
