import type { UatFinding } from './duet-uat-liaison';

export const BLOCKER_NUDGE_MS = 2 * 24 * 3600_000;
const MAX_DRAFTS = 50;
const MAX_DONE = 500;
const DAY_MS = 24 * 3600_000;

export type DraftKind = 'blocker' | 'uat-reply';
export type DraftState = 'draft' | 'sent' | 'failed';
export interface Draft { id: string; kind: DraftKind; ticketKey: string; channel: 'discord' | 'jira'; text: string; evidence: string | null; context: string; at: string; state: DraftState; result: string | null }

export interface NudgeTicket { key: string; waitKeys: string[]; waitsOn: string[]; teammate: boolean; since: string | null }

const days = (from: string | null, now: Date) => (from ? Math.max(Math.floor((now.getTime() - Date.parse(from)) / DAY_MS), 0) : 0);
const old = (from: string | null, now: Date, ms: number) => from !== null && Number.isFinite(Date.parse(from)) && now.getTime() - Date.parse(from) > ms;

export function nudgeDrafts(tickets: NudgeTicket[], now: Date): Draft[] {
  const at = now.toISOString();
  const out: Draft[] = [];
  for (const ticket of tickets) {
    if (ticket.teammate && ticket.waitKeys.length && old(ticket.since, now, BLOCKER_NUDGE_MS)) {
      const waiting = ticket.waitsOn.filter((item) => !ticket.waitKeys.includes(item)).join(', ');
      out.push({
        id: `blocker:${ticket.key}:${ticket.waitKeys.join('+')}:${ticket.since!.slice(0, 10)}`, kind: 'blocker', ticketKey: ticket.key, channel: 'discord',
        text: `Hi, ${ticket.key} has been waiting on ${ticket.waitKeys.join(', ')}${waiting ? ` (${waiting})` : ''} for ${days(ticket.since, now)} days. Could you take a look when you have a moment? Thank you.`,
        evidence: null, context: `Waits on ${ticket.waitKeys.join(', ')} for ${days(ticket.since, now)} days`, at, state: 'draft', result: null,
      });
    }
  }
  return out;
}

export function replyDrafts(findings: UatFinding[], now: Date): Draft[] {
  return findings.filter((finding) => finding.kind === 'retest' && finding.draft && finding.commentId).map((finding) => ({
    id: `uat-reply:${finding.key}:${finding.commentId}`, kind: 'uat-reply' as const, ticketKey: finding.key, channel: 'jira' as const, text: finding.draft!,
    evidence: finding.evidence, context: 'UAT agent asked for retest steps', at: now.toISOString(), state: 'draft' as const, result: null,
  }));
}

export function mergeDrafts(stored: Draft[], fresh: Draft[]): Draft[] {
  const kept = stored.filter((draft) => draft.state !== 'draft' || fresh.some((item) => item.id === draft.id));
  const known = new Set(stored.map((draft) => draft.id));
  return [...kept, ...fresh.filter((draft) => !known.has(draft.id))].slice(-MAX_DRAFTS);
}

export interface TeamFlags { teamNudge: boolean; uatLiaison: boolean; uatLiaisonReply: boolean; dryRun?: boolean }
export interface TeamDeps {
  read(): Promise<Draft[]>;
  write(drafts: Draft[]): Promise<void>;
  send(draft: Draft): Promise<{ ok: boolean; result: string }>;
  readDone(): Promise<string[]>;
  writeDone(ids: string[]): Promise<void>;
  handsOff(): Promise<Set<string>>;
  active(): Promise<boolean>;
  hold(draft: Draft, auto: boolean): Promise<string | null>;
  record(draft: Draft, result: string): Promise<unknown>;
}

const auto = (draft: Draft, flags: TeamFlags) => (draft.kind === 'uat-reply' ? flags.uatLiaisonReply : flags.teamNudge);

export class TeamDrafts {
  private tail: Promise<unknown> = Promise.resolve();
  private readonly wouldSend = new Set<string>();

  constructor(private readonly deps: TeamDeps) {}

  list(): Promise<Draft[]> {
    return this.deps.read();
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work);
    this.tail = run.catch(() => undefined);
    return run;
  }

  refresh(fresh: Draft[], flags: TeamFlags): Promise<Draft[]> {
    return this.serial(async () => {
      const [off, done] = [await this.deps.handsOff(), new Set(await this.deps.readDone())];
      const free = (draft: Draft) => !off.has(draft.ticketKey.toUpperCase());
      let drafts = mergeDrafts((await this.deps.read()).filter(free), fresh.filter((draft) => free(draft) && !done.has(draft.id)));
      const live = (await this.deps.active()) && drafts.some((item) => item.state === 'draft' && auto(item, flags));
      if (live) {
        for (const draft of drafts.filter((item) => item.state === 'draft' && auto(item, flags))) {
          if (await this.deps.hold(draft, true)) continue;
          if (flags.dryRun === true) {
            if (!this.wouldSend.has(draft.id)) {
              this.wouldSend.add(draft.id);
              await this.deps.record(draft, 'dry-run: not sent').catch(() => undefined);
            }
            continue;
          }
          drafts = await this.deliver(drafts, draft, done);
        }
      }
      await this.deps.write(drafts);
      await this.deps.writeDone([...done].slice(-MAX_DONE));
      return drafts;
    });
  }

  sendOne(id: string): Promise<Draft> {
    return this.serial(async () => {
      const drafts = await this.deps.read();
      const draft = drafts.find((item) => item.id === id);
      const done = new Set(await this.deps.readDone());
      if (!draft) throw new Error('Unknown draft');
      if (draft.state === 'sent' || done.has(id)) throw new Error('That draft was already sent');
      if ((await this.deps.handsOff()).has(draft.ticketKey.toUpperCase())) throw new Error(`${draft.ticketKey} is hands-off`);
      const held = await this.deps.hold(draft, false);
      if (held) throw new Error(held);
      const next = await this.deliver(drafts, draft, done);
      await this.deps.write(next);
      await this.deps.writeDone([...done].slice(-MAX_DONE));
      return next.find((item) => item.id === id)!;
    });
  }

  dismiss(id: string): Promise<void> {
    return this.serial(async () => {
      const drafts = await this.deps.read();
      const draft = drafts.find((item) => item.id === id);
      if (!draft) throw new Error('Unknown draft');
      if (draft.state !== 'failed') throw new Error('Only a failed draft can be dismissed');
      const done = new Set(await this.deps.readDone());
      done.add(id);
      await this.deps.write(drafts.filter((item) => item.id !== id));
      await this.deps.writeDone([...done].slice(-MAX_DONE));
    });
  }

  private async deliver(drafts: Draft[], draft: Draft, done: Set<string>): Promise<Draft[]> {
    const outcome = await this.deps.send(draft).catch((error: unknown) => ({ ok: false, result: error instanceof Error ? error.message : 'The send failed' }));
    if (outcome.ok) done.add(draft.id);
    await this.deps.record(draft, `${outcome.ok ? 'sent' : 'failed'}: ${outcome.result}`).catch(() => undefined);
    return drafts.map((item) => (item.id === draft.id ? { ...item, state: outcome.ok ? 'sent' as const : 'failed' as const, result: outcome.result } : item));
  }
}
