import { createHash } from 'node:crypto';
import { OrchestratorInputError } from './orchestrator';
import { parsePull, prSide } from './conductor-gates';
import { isQuiet, type DuetBus, type StoredEvent } from './duet-bus';
import { DUET_PERMISSION_MODE } from './duet-guard';
import { applyPlanOps, moveUp, wibDay, wibHour, WIB_OFFSET_MS, type BugTicket, type PlanRow } from './duet-plan';
import { bootPrompt, failedTurnPrompt, retryPrompt, wakePrompt, type PromptFacts } from './duet-prompt';
import { parseDuetReply, type DuetOp, type DuetReply, type DuetSayAction } from './duet-protocol';
import type { DuetSettings } from './duet-settings';
import type { NotifyInput } from './duet-notify';
import type { DuetMessageRow, RunnerStore } from './duet-store';
import { uatReadyMessage, uatReadySignature, type UatReadyRow } from './duet-uat-ready';

export interface RunnerJob { kind: string; ticketKey?: string | null; payload?: Record<string, unknown>; planItemId?: string | null; dedupKey?: string | null; reason?: string }
export interface RunnerConductor {
  enqueue(input: RunnerJob): Promise<{ state: string; jobId: string | null; reason: string | null }>;
  limits(): Promise<{ askBeforeMerge: boolean }>;
}
export interface RunnerFacts extends PromptFacts { bugs: BugTicket[] }

export interface DuetRunnerDeps {
  developer(): string;
  now(): Date;
  store: RunnerStore;
  bus: Pick<DuetBus, 'emit' | 'unread' | 'coalesce' | 'markRead' | 'has'>;
  /** Ticket keys of the developer's own Jira tickets, upper case. */
  myKeys(): Promise<Set<string>>;
  conductor: RunnerConductor;
  conductorSummary(): Promise<string | null>;
  settings(): Promise<DuetSettings>;
  memory(): Promise<string[]>;
  facts(items: PlanRow[]): Promise<RunnerFacts>;
  createSession(title: string, options: TurnOptions): Promise<{ id: string }>;
  sendMessage(sessionId: string, text: string, options: TurnOptions): Promise<{ id: number }>;
  busy(sessionId: string): Promise<boolean>;
  newestReply(sessionId: string): Promise<{ id: number; text: string } | null>;
  sessionDetail(sessionId: string): Promise<string | null>;
  notify(input: NotifyInput): Promise<unknown>;
  /** True when the UAT-bug fix flow is on: it sends the QA comment of a UAT BUG ticket to the Task session itself. */
  uatFixFlow?(): Promise<boolean>;
  /** The developer's UAT MERGED tickets and whether each may move to UAT CHECK; `fresh` skips the short cache. */
  uatReady?(fresh: boolean): Promise<UatReadyRow[] | null>;
  /** The signature of the last UAT CHECK proposal posted, and saving a new one. */
  lastUatReady?(): Promise<string | null>;
  saveUatReady?(signature: string): Promise<unknown>;
  /** The open docs-sync pull requests that ask the developer's review; `fresh` skips the cache. */
  docsSync?(fresh: boolean): Promise<string[] | null>;
  /** The signature of the last docs-sync set handled, and saving a new one. */
  lastDocsSync?(): Promise<string | null>;
  saveDocsSync?(signature: string): Promise<unknown>;
  newId(): string;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface TurnOptions { model: string; effort: string; permissionMode: string }

export const DEBOUNCE_MS = 45_000;
export const MAX_TURNS_PER_DAY = 150;
export const TASK_COOLDOWN_MS = 10 * 60_000;
export const MAX_COMMENTS_PER_DAY = 5;
export const MAX_POSTS_PER_HOUR = 3;
export const MAX_REMINDERS = 10;
export const MAX_GUESS_TRIES = 2;
const LEAD_TTL_MS = 2 * 24 * 3600_000;
const OWN_TICKET = new Set<DuetOp['type']>(['task', 'qa', 'merge', 'status', 'jira-comment', 'discord-post', 'ping', 'guess']);
const LIVE_STATES = new Set(['queued', 'running', 'held', 'done']);
export const MAX_WAIT_MS = 3 * 60_000;
export const YOU_MS = 5_000;
const LATER_MS = 2 * 3600_000;
const DAY_START_HOUR = 6;
const EVENING_HOUR = 17;
const MAX_EVENTS = 60;
const UAT_READY_KINDS = new Set(['qa.run-finished', 'github.merged', 'github.teammate-pr', 'jira.status-changed', 'jira.moved']);
const UAT_READY_ASK = /\b(uat[ -]?check|ready|siap)\b/i;
/** A per-ticket button of the UAT CHECK proposal: it marks only itself done and leaves the others open. */
const UAT_SINGLE = /^uat-(?:move|rerun)-(?!all$)/;

const hhmm = (date: Date) => new Date(date.getTime() + WIB_OFFSET_MS).toISOString().slice(11, 16);
const sessionTitle = (developer: string, day: string) => `Duet-${developer.replace(/\s+/g, '-')}-${day.replace(/-/g, '')}`;
const sha1 = (text: string) => createHash('sha1').update(text).digest('hex');
const wibMidnight = (now: Date) => new Date(`${wibDay(now)}T00:00:00+07:00`);
const autoFix = (bug: BugTicket) => bug.signal.startsWith('uat-bug:');
const fixPrompt = (bug: BugTicket) => `Fix ${bug.key}: ${bug.why}. Read the latest findings, fix them, and report with the usual checkpoint.`;
const pullNumber = (url: string) => /\/pull\/(\d+)/.exec(url)?.[1] ?? url;
const counted = (rows: Array<{ result: string }>) => rows.filter((row) => !/^dropped/.test(row.result)).length;
export const mergeLabel = (op: { ticketKey: string; prs: string[] }) => `Merge ${op.ticketKey}: ${op.prs.map((url) => `${(prSide(url) ?? 'PR').toUpperCase()} #${pullNumber(url)}`).join(', ')}`;

export function readActions(raw: string | null): DuetSayAction[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export class DuetRunner {
  private timer: unknown = null;
  private firstAt: number | null = null;
  private reminder: unknown = null;
  private parseRetries = 0;
  private failRetries = 0;
  private waking = false;
  private booting: Promise<string | null> | null = null;
  private bugs = new Map<string, BugTicket>();
  private readonly refusedTurns = new Set<string>();
  private capSaid: string | null = null;
  private readonly discarded = new Set<string>();
  private proposing = false;
  private docsProposing = false;

  constructor(private readonly deps: DuetRunnerDeps) {}

  private get developer() { return this.deps.developer(); }
  private today() { return wibDay(this.deps.now()); }

  private record(saw: string, did: string, result: string, ticketKey: string | null = null, jobId: string | null = null) {
    return this.deps.store.recordAction({ developer: this.developer, source: 'Duet', saw, did, result, ticketKey, jobId }).catch(() => undefined);
  }

  private async options(): Promise<TurnOptions> {
    const settings = await this.deps.settings();
    return { model: settings.model, effort: settings.effort, permissionMode: DUET_PERMISSION_MODE };
  }

  /** Counts one Duet turn against the daily cap; false once the cap is reached. */
  private async takeTurn(): Promise<boolean> {
    const day = this.today();
    const session = await this.deps.store.session(this.developer);
    const used = session?.turnsDay === day ? session.turns ?? 0 : 0;
    if (used >= MAX_TURNS_PER_DAY) {
      if (this.capSaid !== day) {
        this.capSaid = day;
        await this.say(`Duet reached ${MAX_TURNS_PER_DAY} turns today and waits until tomorrow.`, 'need-you');
      }
      return false;
    }
    await this.deps.store.upsertSession(this.developer, { turnsDay: day, turns: used + 1 });
    return true;
  }

  async say(text: string, level: 'info' | 'important' | 'need-you', actions: DuetSayAction[] = [], ticketKey: string | null = null, override: string | null = null): Promise<DuetMessageRow> {
    const message = await this.deps.store.addMessage({ developer: this.developer, role: 'duet', level, text, actions, ...(override ? { override } : {}) });
    await this.deps.notify({ level, title: level === 'need-you' ? 'Duet needs you' : 'Duet', body: text, actions: actions.filter((action) => !action.href).map(({ id, label }) => ({ id, label })), ticketKey, messageId: message.id })
      .catch(() => undefined);
    return message;
  }

  ensureSession(): Promise<string | null> {
    if (!this.booting) this.booting = this.openSession().finally(() => { this.booting = null; });
    return this.booting;
  }

  private async openSession(): Promise<string | null> {
    const session = await this.deps.store.session(this.developer);
    if (!session || session.paused) return null;
    const now = this.deps.now();
    const today = wibDay(now);
    const newDay = session.sessionDate !== today && wibHour(now) >= DAY_START_HOUR;
    if (session.chatSessionId && !newDay) return session.chatSessionId;
    const handoff = session.handoff && session.handoffAt && wibDay(session.handoffAt) === session.sessionDate ? session.handoff : await this.handoffFromDb(session.sessionDate);
    let items = await this.deps.store.planItems(this.developer, today);
    if (items.length === 0 && session.sessionDate) {
      const carried = (await this.deps.store.planItems(this.developer, session.sessionDate)).filter((item) => !item.removed && item.state !== 'done');
      items = carried.map((item, index) => ({ ...item, id: this.deps.newId(), position: index }));
      if (items.length) await this.deps.store.savePlan(this.developer, today, items);
    }
    const facts = await this.deps.facts(items);
    const decisions = (await this.deps.store.openDecisions(this.developer)).map((item) => `${item.ticketKey ? `${item.ticketKey}: ` : ''}${item.question}`);
    const options = await this.options();
    const chat = await this.deps.createSession(sessionTitle(this.developer, today), options);
    await this.deps.store.upsertSession(this.developer, { chatSessionId: chat.id, sessionDate: today, handoff, handoffAt: now, lastWakeAt: now });
    if (!(await this.takeTurn())) return chat.id;
    try {
      await this.deps.sendMessage(chat.id, bootPrompt({ handoff, facts, decisions, memory: await this.deps.memory(), today }), options);
    } catch (error) {
      await this.deps.store.upsertSession(this.developer, { chatSessionId: null });
      throw error;
    }
    this.parseRetries = 0;
    this.failRetries = 0;
    await this.handleBugs(facts.bugs);
    await this.proposeUatReady().catch(() => false);
    await this.armReminder();
    return chat.id;
  }

  private async handoffFromDb(date: string | null): Promise<string | null> {
    if (!date) return null;
    const items = (await this.deps.store.planItems(this.developer, date)).filter((item) => !item.removed && item.state !== 'done');
    const decisions = await this.deps.store.openDecisions(this.developer);
    const actions = await this.deps.store.actions(this.developer, 20);
    const lines = [
      ...items.map((item) => `Not done: ${item.ticketKey ?? ''} ${item.title} (${item.state})`.replace(/\s+/g, ' ')),
      ...decisions.map((item) => `Open decision: ${item.question}`),
      ...actions.map((item) => `Did: ${item.did} -> ${item.result}`),
    ];
    return lines.length ? lines.join('\n') : null;
  }

  onEvent(event: StoredEvent): void {
    if (event.forLead) return;
    if (UAT_READY_KINDS.has(event.kind)) void this.proposeUatReady().catch((error) => console.warn('[Duet] UAT CHECK proposal failed:', error instanceof Error ? error.message : 'unknown error'));
    if (isQuiet(event)) return;
    if (event.dueAt && event.dueAt.getTime() > this.deps.now().getTime()) {
      void this.armReminder();
      return;
    }
    this.schedule(event.source === 'You' ? YOU_MS : DEBOUNCE_MS);
  }

  schedule(delay: number): void {
    const now = this.deps.now().getTime();
    if (this.firstAt === null) this.firstAt = now;
    const due = Math.min(now + delay, this.firstAt + MAX_WAIT_MS);
    if (this.timer) this.deps.clearTimer(this.timer);
    this.timer = this.deps.setTimer(() => {
      this.timer = null;
      this.firstAt = null;
      void this.wake().catch((error) => console.warn('[Duet] wake failed:', error instanceof Error ? error.message : 'unknown error'));
    }, Math.max(0, due - now));
  }

  async armReminder(): Promise<void> {
    const next = await this.deps.store.nextReminder(this.developer, this.deps.now()).catch(() => null);
    if (this.reminder) this.deps.clearTimer(this.reminder);
    this.reminder = null;
    if (!next?.dueAt) return;
    const wait = Math.max(0, next.dueAt.getTime() - this.deps.now().getTime());
    this.reminder = this.deps.setTimer(() => {
      this.reminder = null;
      this.schedule(0);
      void this.armReminder();
    }, Math.min(wait, 2 ** 31 - 1));
  }

  async wake(): Promise<boolean> {
    if (this.waking || this.booting) return false;
    this.waking = true;
    try {
      const session = await this.deps.store.session(this.developer);
      if (!session || session.paused) return false;
      const now = this.deps.now();
      if (!session.chatSessionId || (session.sessionDate !== wibDay(now) && wibHour(now) >= DAY_START_HOUR)) {
        await this.ensureSession();
        return true;
      }
      if (await this.deps.busy(session.chatSessionId)) return false;
      await this.deps.store.expireLead(this.developer, new Date(now.getTime() - LEAD_TTL_MS), now).catch(() => undefined);
      let events = await this.deps.bus.unread(this.developer, MAX_EVENTS);
      for (let pages = 0; pages < 10 && events.length >= MAX_EVENTS && events.every((event) => isQuiet(event)); pages += 1) {
        await this.deps.bus.markRead(events.map((event) => event.id), 0);
        events = await this.deps.bus.unread(this.developer, MAX_EVENTS);
      }
      const evening = wibHour(now) >= EVENING_HOUR && !(session.handoffAt && wibDay(session.handoffAt) === wibDay(now) && wibHour(session.handoffAt) >= EVENING_HOUR);
      if (!events.some((event) => !isQuiet(event)) && !evening) return false;
      if (!(await this.takeTurn())) return false;
      const items = await this.deps.store.planItems(this.developer, wibDay(now));
      const facts = await this.deps.facts(items);
      const prompt = wakePrompt({ lines: this.deps.bus.coalesce(events), facts, conductor: await this.deps.conductorSummary().catch(() => null), evening });
      const sent = await this.deps.sendMessage(session.chatSessionId, prompt, await this.options());
      await this.deps.bus.markRead(events.map((event) => event.id), sent.id);
      await this.deps.store.upsertSession(this.developer, { lastWakeAt: now, ...(evening ? { handoffAt: now } : {}) });
      await this.handleBugs(facts.bugs);
      return true;
    } finally {
      this.waking = false;
    }
  }

  /** A turn DOCK stopped for a tool Duet may not use: its reply is never applied. */
  async discardTurn(sessionId: string, tool: string): Promise<void> {
    if (this.discarded.has(sessionId)) return;
    this.discarded.add(sessionId);
    await this.record('Duet session', `Stopped the turn: it used ${tool}`, 'Duet sessions may only read (Read, Grep, Glob); the reply is not applied');
    await this.say(`DOCK stopped a Duet turn that tried ${tool}. Duet may only read; nothing from that turn was applied.`, 'need-you');
  }

  /** A permission or plan request DOCK refused in a Duet turn: a turn that then fails is not a failure to retry. */
  async refuseRequest(sessionId: string, what: string): Promise<void> {
    this.refusedTurns.add(sessionId);
    await this.record('Duet session', `Refused ${what}`, 'Duet sessions run read-only');
  }

  async afterTurn(turn: { sessionId: string; failed: boolean }): Promise<void> {
    const discarded = this.discarded.delete(turn.sessionId);
    const refused = this.refusedTurns.delete(turn.sessionId);
    const session = await this.deps.store.session(this.developer);
    if (!session || session.paused || session.chatSessionId !== turn.sessionId || discarded) return;
    const options = await this.options();
    if (turn.failed) {
      if (refused) {
        this.failRetries = 0;
        await this.record('Duet session', 'The turn ended after DOCK refused a request', 'not counted as a failure; the next event wakes Duet');
        return;
      }
      const detail = (await this.deps.sessionDetail(turn.sessionId).catch(() => null)) || 'the turn failed';
      if (this.failRetries < 1 && (await this.takeTurn())) {
        this.failRetries += 1;
        await this.deps.sendMessage(turn.sessionId, failedTurnPrompt(detail), options);
        return;
      }
      this.failRetries = 0;
      await this.say(`Duet stopped: ${detail}`, 'need-you');
      return;
    }
    this.failRetries = 0;
    const reply = await this.deps.newestReply(turn.sessionId);
    const parsed = parseDuetReply(reply?.text);
    if (!parsed.ok) {
      if (this.parseRetries < 1 && (await this.takeTurn())) {
        this.parseRetries += 1;
        await this.deps.sendMessage(turn.sessionId, retryPrompt(parsed.error), options);
        return;
      }
      this.parseRetries = 0;
      await this.say(`Duet's reply could not be read (${parsed.error}). Open the Duet session to see it.`, 'need-you');
      return;
    }
    this.parseRetries = 0;
    await this.apply(parsed.reply);
    this.schedule(YOU_MS);
  }

  async apply(reply: DuetReply): Promise<void> {
    for (const refused of reply.refused) await this.record('Duet reply', refused.startsWith('Refused') ? refused : `Refused: ${refused}`, 'not run');
    for (const item of reply.say) {
      await this.say(item.text, item.level, item.actions);
      if (/^day summary:/i.test(item.text)) await this.deps.store.upsertSession(this.developer, { handoff: item.text, handoffAt: this.deps.now() });
    }
    if (reply.plan.length) {
      const today = this.today();
      const applied = applyPlanOps(await this.deps.store.planItems(this.developer, today), reply.plan, 'duet', () => this.deps.newId());
      await this.deps.store.savePlan(this.developer, today, applied.items);
      for (const refused of applied.refused) await this.record('Duet plan', `Refused: ${refused}`, 'locked items keep their place');
    }
    for (const op of reply.do) await this.runOp(op, 'duet');
    if (reply.seen.length) await this.deps.bus.markRead(reply.seen, 0);
  }

  private async recent(did: string, since?: Date) {
    return this.deps.store.actionsDid(this.developer, did, since).catch(() => []);
  }

  async runOp(op: DuetOp, by: 'duet' | 'developer', extra: Record<string, unknown> = {}): Promise<string> {
    const saw = by === 'duet' ? 'Duet asked' : 'Developer answered';
    const now = this.deps.now();
    const ticket = 'ticketKey' in op ? op.ticketKey : null;
    const refuse = async (why: string) => {
      await this.record(saw, `Refused ${op.type}${ticket ? ` ${ticket}` : ''}`, why, ticket);
      return 'refused';
    };
    const queue = async (kind: string, ticketKey: string | null, payload: Record<string, unknown>, dedupKey: string | null = null, did = `Queued ${kind}${ticketKey ? ` ${ticketKey}` : ''}`) => {
      const result = await this.deps.conductor.enqueue({ kind, ticketKey, payload, dedupKey, planItemId: null, reason: saw });
      await this.record(saw, did, result.reason ? `${result.state}: ${result.reason}` : result.state, ticketKey, result.jobId);
      return result.state;
    };
    if (OWN_TICKET.has(op.type) && ticket && !(await this.deps.myKeys()).has(ticket.toUpperCase())) return refuse(`${ticket} is not one of your tickets`);
    switch (op.type) {
      case 'merge': {
        if (by === 'duet' && (await this.deps.conductor.limits()).askBeforeMerge) {
          await this.askMerge(op);
          return 'asked';
        }
        const result = await this.deps.conductor.enqueue({ kind: 'merge', ticketKey: op.ticketKey, payload: { prs: op.prs, dependsOn: op.dependsOn, ...extra }, reason: saw });
        await this.record(saw, `Queued merge ${op.ticketKey}`, result.reason ? `${result.state}: ${result.reason}` : result.state, op.ticketKey, result.jobId);
        if (result.state === 'held' && /^impact [A-Z]/.test(result.reason ?? '') && extra.override !== 'impact') {
          await this.say(`Merge ${op.ticketKey} held: ${result.reason}. Run the checks of the hit tickets first, or merge anyway.`, 'need-you', [
            { id: 'merge-anyway', label: `Anyway: ${mergeLabel(op)}`, primary: false, op },
            { id: 'later', label: 'Later', primary: true },
          ], op.ticketKey, 'impact');
        }
        return result.state;
      }
      case 'task': {
        const bug = by === 'duet' ? this.bugs.get(op.ticketKey.toUpperCase()) : undefined;
        if (bug && !autoFix(bug)) {
          if (await this.deps.bus.has(`fix-asked:${bug.signal}`)) return refuse(`${op.ticketKey} only has ${bug.why}: the developer decides on a fix session`);
          await this.askFix(bug, op);
          await this.record(saw, `Asked before task ${op.ticketKey}`, `only ${bug.why}`, op.ticketKey);
          return 'asked';
        }
        if (counted(await this.recent(`Queued task ${op.ticketKey}`, new Date(now.getTime() - TASK_COOLDOWN_MS)))) {
          return refuse(`a task for ${op.ticketKey} was queued less than ${TASK_COOLDOWN_MS / 60_000} minutes ago`);
        }
        const state = await queue('task', op.ticketKey, { prompt: op.prompt, fix: op.fix });
        if (op.fix && LIVE_STATES.has(state)) await this.moveTicketUp(op.ticketKey);
        return state;
      }
      case 'qa':
        return queue('qa', op.ticketKey, { prs: op.prs });
      case 'status':
        return queue('status', op.ticketKey, { target: op.target });
      case 'jira-comment': {
        if (counted(await this.recent(`Queued jira-comment ${op.ticketKey}`, wibMidnight(now))) >= MAX_COMMENTS_PER_DAY) {
          return refuse(`${MAX_COMMENTS_PER_DAY} Jira comments on ${op.ticketKey} today already`);
        }
        return queue('jira-comment', op.ticketKey, { ticketKey: op.ticketKey, text: op.text, evidence: op.evidence }, `jira-comment:${op.ticketKey}:${sha1(op.text)}`);
      }
      case 'discord-post':
      case 'ping': {
        if (counted(await this.recent(`Queued discord-post ${op.ticketKey}`, new Date(now.getTime() - 3600_000))) >= MAX_POSTS_PER_HOUR) {
          return refuse(`${MAX_POSTS_PER_HOUR} Discord posts on ${op.ticketKey} in the last hour already`);
        }
        return queue('discord-post', op.ticketKey, { ticketKey: op.ticketKey, text: op.text, users: op.users, ping: op.type === 'ping' }, `discord:${op.ticketKey}:${sha1(op.text)}`);
      }
      case 'guess': {
        const did = `Queued guess ${op.ticketKey} D-${op.n}${by === 'developer' ? ' (developer)' : ''}`;
        const tries = await this.recent(did);
        if (tries.some((row) => LIVE_STATES.has(row.result.split(':')[0]))) return refuse(`D-${op.n} of ${op.ticketKey} is already answered or running`);
        if (by === 'duet' && counted(tries) >= MAX_GUESS_TRIES) return refuse(`D-${op.n} of ${op.ticketKey} failed ${MAX_GUESS_TRIES} times: ask the developer`);
        const approved = by === 'developer' ? { approvedBy: 'developer' } : {};
        return queue('guess', op.ticketKey, { ticketKey: op.ticketKey, n: op.n, answer: op.answer, text: op.text, quote: op.quote, ...approved }, `guess:${op.ticketKey}:${op.n}:${tries.length + 1}${by === 'developer' ? ':developer' : ''}`, did);
      }
      case 'remind': {
        const dueAt = op.at.startsWith('+') ? new Date(now.getTime() + Number(op.at.slice(1)) * 60_000) : new Date(op.at);
        if (Number.isNaN(dueAt.getTime()) || dueAt.getTime() <= now.getTime()) return refuse('the reminder time is in the past');
        if ((await this.deps.store.openReminders(this.developer, now)) >= MAX_REMINDERS) return refuse(`${MAX_REMINDERS} reminders are open already`);
        await this.deps.bus.emit({ source: 'Duet', kind: 'duet.remind', ticketKey: op.ticketKey, summary: `Reminder: ${op.text}`, dedupKey: `remind:${this.deps.newId()}`, dueAt });
        await this.armReminder();
        return 'reminder set';
      }
      case 'ask': {
        const decision = await this.deps.store.addDecision(this.developer, op.ticketKey, op.question, op.choices);
        await this.say(op.question, 'need-you', op.choices.map((choice, index) => ({ id: `choice-${index + 1}`, label: choice.slice(0, 40), primary: index === 0, decisionId: decision.id })), op.ticketKey);
        return 'asked';
      }
      case 'for-lead': {
        await this.deps.bus.emit({ source: 'Duet', kind: 'lead.review', ticketKey: op.ticketKey, summary: op.text || `Review ${op.url}`, dedupKey: `for-lead:${op.url}`, payload: { url: op.url }, forLead: true });
        await this.record(saw, `Handed ${op.url} to the DOCK lead`, 'queued for the lead');
        return 'for lead';
      }
      case 'docs-merge':
        if (by === 'duet') return refuse('DOCK proposes and merges the docs-sync pull requests itself');
        return this.mergeDocs(op.prs, saw);
    }
    return 'refused';
  }

  async askMerge(op: Extract<DuetOp, { type: 'merge' }>, why = '', override: string | null = null): Promise<void> {
    await this.say(`${why}Merge ${op.ticketKey}? ${op.prs.join(' ')}`, 'need-you', [
      { id: 'merge', label: mergeLabel(op), primary: true, op },
      { id: 'later', label: 'Later', primary: false },
    ], op.ticketKey, override);
  }

  /** A GUESS change Duet found a source for: the developer confirms it before it reaches the ticket. */
  async confirmGuess(op: Extract<DuetOp, { type: 'guess' }>, source: string): Promise<void> {
    const question = `D-${op.n} of ${op.ticketKey}: change to "${op.text ?? ''}"? Source (${source}): "${op.quote.text}"`;
    const decision = await this.deps.store.addDecision(this.developer, op.ticketKey, question, ['Change', 'Keep']);
    await this.say(question, 'need-you', [
      { id: 'choice-1', label: `Change D-${op.n}`, primary: true, op: { ...op, answer: 'change' }, decisionId: decision.id },
      { id: 'choice-2', label: 'Keep as is', primary: false, decisionId: decision.id },
    ], op.ticketKey);
  }

  private async moveTicketUp(key: string): Promise<void> {
    const today = this.today();
    const items = await this.deps.store.planItems(this.developer, today);
    const item = items.find((row) => !row.removed && row.ticketKey === key && row.state !== 'done');
    if (item) await this.deps.store.savePlan(this.developer, today, moveUp(items, item.id));
  }

  /** A bug signal that is not a Jira UAT BUG: the developer decides whether a fix session opens. */
  private async askFix(bug: BugTicket, op: Extract<DuetOp, { type: 'task' }>): Promise<void> {
    const question = `${bug.key}: ${bug.why}. Only a Jira UAT BUG opens a fix session by itself. Open one for ${bug.key}?`;
    const decision = await this.deps.store.addDecision(this.developer, bug.key, question, ['Open fix session', 'Later']);
    await this.say(question, 'need-you', [
      { id: 'choice-1', label: 'Open fix session', primary: true, op: { ...op, fix: true }, decisionId: decision.id },
      { id: 'later', label: 'Later', primary: false, decisionId: decision.id },
    ], bug.key);
    await this.deps.bus.emit({ source: 'Duet', kind: 'duet.fix-asked', ticketKey: bug.key, summary: `Asked the developer before a fix session for ${bug.key}: ${bug.why}`, dedupKey: `fix-asked:${bug.signal}` });
  }

  async handleBugs(bugs: BugTicket[]): Promise<void> {
    this.bugs = new Map(bugs.map((bug) => [bug.key.toUpperCase(), bug]));
    for (const bug of bugs) {
      const dedupKey = `fix:${bug.signal}`;
      if (await this.deps.bus.has(dedupKey) || await this.deps.bus.has(`fix-asked:${bug.signal}`)) continue;
      const op = { type: 'task' as const, ticketKey: bug.key, prompt: fixPrompt(bug), fix: true };
      if (!autoFix(bug)) {
        await this.askFix(bug, op);
        continue;
      }
      const viaUatFlow = (await this.deps.uatFixFlow?.().catch(() => false)) === true;
      const state = viaUatFlow ? 'queued' : await this.runOp(op, 'duet');
      if (!LIVE_STATES.has(state)) continue;
      if (viaUatFlow) await this.record('Jira UAT BUG', `Left ${bug.key} to the UAT-bug fix flow`, 'it sends the QA comment to the Task session', bug.key);
      await this.deps.bus.emit({ source: 'Duet', kind: 'duet.fix-opened', ticketKey: bug.key, summary: viaUatFlow ? `The UAT-bug fix flow handles ${bug.key}: ${bug.why}` : `Opened a fix session for ${bug.key}: ${bug.why}`, dedupKey });
      const today = this.today();
      const applied = applyPlanOps(await this.deps.store.planItems(this.developer, today), [{ op: 'upsert', id: null, ticketKey: bug.key, kind: bug.kind, title: `Fix ${bug.key}`, why: bug.why, weight: 'heavy', state: 'queued', after: null, gate: null, mergeOrder: null, mergeText: null }], 'duet', () => this.deps.newId());
      const row = applied.items.find((item) => !item.removed && item.ticketKey === bug.key && item.kind === bug.kind);
      await this.deps.store.savePlan(this.developer, today, row ? moveUp(applied.items, row.id) : applied.items);
    }
  }

  /**
   * One need-you message listing the UAT MERGED tickets as ready, rerun first or not ready, with DOCK's own Move and Rerun QA
   * buttons. It goes out again only when the set or a run id changes, unless the developer asked for it.
   */
  async proposeUatReady(force = false): Promise<boolean> {
    if (!this.deps.uatReady || this.proposing) return false;
    this.proposing = true;
    try {
      const session = await this.deps.store.session(this.developer);
      if (!session || session.paused) return false;
      const rows = await this.deps.uatReady(true);
      if (!rows) return false;
      const signature = uatReadySignature(rows);
      if (!force && signature === ((await this.deps.lastUatReady?.()) ?? null)) return false;
      await this.deps.saveUatReady?.(signature);
      if (!rows.length) {
        if (force) await this.say('None of your tickets is in UAT MERGED.', 'info');
        return false;
      }
      const { text, actions } = uatReadyMessage(rows);
      await this.say(text, actions.length ? 'need-you' : 'info', actions);
      const count = (kind: UatReadyRow['kind']) => rows.filter((row) => row.kind === kind).length;
      await this.record('UAT MERGED tickets', 'Proposed UAT CHECK moves', `${count('ready')} ready, ${count('rerun')} rerun QA, ${count('not-ready')} not ready`);
      return true;
    } finally {
      this.proposing = false;
    }
  }

  /**
   * The open docs-sync pull requests that ask the developer's review: merged right away when "Merge docs-sync PRs without
   * asking" is on, else one need-you message with DOCK's Merge all and Later buttons. Nothing happens again until the set changes.
   */
  async proposeDocsSync(): Promise<boolean> {
    if (!this.deps.docsSync || this.docsProposing) return false;
    this.docsProposing = true;
    try {
      const session = await this.deps.store.session(this.developer);
      if (!session || session.paused) return false;
      const prs = await this.deps.docsSync(false);
      if (!prs) return false;
      const signature = [...prs].sort().join('|');
      if (signature === ((await this.deps.lastDocsSync?.()) ?? null)) return false;
      await this.deps.saveDocsSync?.(signature);
      if (!prs.length) return false;
      if ((await this.deps.settings()).mergeDocsSync) {
        await this.mergeDocs(prs, 'Docs-sync PRs');
        return true;
      }
      const names = prs.map((url) => `${(prSide(url) ?? parsePull(url)?.repo ?? 'PR').toUpperCase()} #${pullNumber(url)}`);
      await this.say(`${prs.length} docs-sync PR${prs.length === 1 ? '' : 's'} can be merged: ${names.join(', ')}`, 'need-you', [
        { id: 'docs-merge-all', label: 'Merge all docs PRs', primary: true, op: { type: 'docs-merge', prs } },
        { id: 'later', label: 'Later', primary: false },
      ]);
      await this.record('Docs-sync PRs', 'Proposed docs-sync merges', `${prs.length} asking your review`);
      return true;
    } finally {
      this.docsProposing = false;
    }
  }

  /** Merges docs-sync pull requests one by one through the Conductor's docs-sync gate and reports what merged and what was skipped. */
  private async mergeDocs(prs: string[], saw: string): Promise<string> {
    const merged: string[] = [];
    const skipped: string[] = [];
    for (const url of prs) {
      const pull = parsePull(url);
      const name = pull ? `${pull.repo} #${pull.number}` : url;
      const result = await this.deps.conductor.enqueue({ kind: 'docs-merge', ticketKey: null, payload: { pr: url }, dedupKey: `docs-merge:${url}`, planItemId: null, reason: saw });
      if (result.state === 'done') merged.push(name);
      else skipped.push(`${name} (${result.reason ?? result.state})`);
    }
    const summary = `merged ${merged.length}, skipped ${skipped.length}`;
    await this.record(saw, 'Merged docs-sync PRs', `${summary}${skipped.length ? `: ${skipped.join('; ')}` : ''}`);
    await this.say(`Docs-sync PRs ${summary}.${merged.length ? ` Merged ${merged.join(', ')}.` : ''}${skipped.length ? ` Skipped ${skipped.join('; ')}.` : ''}`, 'info');
    return summary;
  }

  async answer(messageId: string, actionId: string): Promise<DuetMessageRow> {
    const message = await this.deps.store.message(messageId);
    if (!message || message.developer !== this.developer) throw new OrchestratorInputError('Unknown Duet message');
    if (message.resolved) throw new OrchestratorInputError('This message is already answered');
    const action = readActions(message.actions).find((item) => item.id === actionId);
    if (!action) throw new OrchestratorInputError('Unknown action');
    if (action.href) throw new OrchestratorInputError('A link action is opened by the page');
    if (action.done) throw new OrchestratorInputError('This button is already done');
    const now = this.deps.now();
    const resolvedText = `${action.label} · ${hhmm(now)}`;
    if (!(await this.deps.store.claimMessage(messageId, resolvedText))) throw new OrchestratorInputError('This message is already answered');
    const ops = action.ops ?? (action.op ? [action.op] : []);
    const single = UAT_SINGLE.test(action.id);
    if (action.id.startsWith('uat-move-') && this.deps.uatReady) {
      const rows = await this.deps.uatReady(true).catch(() => null);
      const stale = rows ? ops.flatMap((op) => {
        if (op.type !== 'status') return [];
        const row = rows.find((item) => item.key === op.ticketKey);
        return row?.kind === 'ready' ? [] : [`${op.ticketKey} ${row ? `is no longer ready: ${row.why}` : 'is no longer in UAT MERGED'}`];
      }) : [];
      if (stale.length) {
        await this.deps.store.releaseMessage(messageId).catch(() => undefined);
        await this.record('Developer answered', `${action.label} on: ${message.text.slice(0, 160)}`, `not run: ${stale.join('; ')}`, ops.length === 1 && 'ticketKey' in ops[0] ? ops[0].ticketKey : null);
        throw new OrchestratorInputError(`${action.label} did not run (${stale.join('; ')}); the message stays open`);
      }
    }
    if (ops.length) {
      const states: string[] = [];
      for (const op of ops) {
        const extra = op.type === 'merge' ? { approvedBy: 'developer', approvedAt: now.toISOString(), override: message.override === 'impact' ? 'impact' : null } : {};
        try {
          states.push(await this.runOp(op, 'developer', extra));
        } catch (error) {
          states.push(`failed: ${error instanceof Error ? error.message : 'unknown error'}`);
        }
      }
      if (states.every((state) => state === 'refused' || state.startsWith('failed'))) {
        const state = states.join(', ');
        await this.deps.store.releaseMessage(messageId).catch(() => undefined);
        await this.record('Developer answered', `${action.label} on: ${message.text.slice(0, 160)}`, `not run: ${state}`, ops.length === 1 && 'ticketKey' in ops[0] ? ops[0].ticketKey : null);
        throw new OrchestratorInputError(`${action.label} did not run (${state}); the message stays open`);
      }
    } else if (actionId === 'later') {
      await this.deps.bus.emit({ source: 'Duet', kind: 'duet.remind', summary: `Reminder: ${message.text.slice(0, 200)}`, dedupKey: `remind:${this.deps.newId()}`, dueAt: new Date(now.getTime() + LATER_MS) });
      await this.armReminder();
    }
    if (single) {
      const moved = action.op?.type === 'status' ? action.op.ticketKey : null;
      const kept = readActions(message.actions).flatMap((item): DuetSayAction[] => {
        if (item.id === action.id) return [{ ...item, done: resolvedText }];
        if (item.id !== 'uat-move-all' || !moved) return [item];
        const left = (item.ops ?? []).filter((op) => !('ticketKey' in op && op.ticketKey === moved));
        return left.length > 1 ? [{ ...item, ops: left }] : [];
      });
      if (kept.some((item) => !item.done && !item.href)) await this.deps.store.reopenMessage(messageId, kept);
    }
    if (action.decisionId) await this.deps.store.answerDecision(action.decisionId, action.label, now).catch(() => undefined);
    await this.deps.store.addMessage({ developer: this.developer, role: 'user', text: action.label });
    await this.deps.bus.emit({ source: 'You', kind: 'you.answer', summary: `Developer chose "${action.label}" on: ${message.text.slice(0, 160)}`, dedupKey: single ? `answer:${messageId}:${action.id}` : `answer:${messageId}` });
    return (await this.deps.store.message(messageId)) ?? { ...message, resolved: resolvedText };
  }

  async send(text: string): Promise<DuetMessageRow> {
    const body = text.trim();
    if (!body || body.length > 4000) throw new OrchestratorInputError('A message needs between 1 and 4000 characters');
    const message = await this.deps.store.addMessage({ developer: this.developer, role: 'user', text: body });
    await this.deps.bus.emit({ source: 'You', kind: 'you.message', summary: `Developer: ${body.slice(0, 400)}`, dedupKey: `message:${message.id}` });
    if (UAT_READY_ASK.test(body)) void this.proposeUatReady(true).catch(() => false);
    return message;
  }
}
