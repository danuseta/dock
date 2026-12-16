import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from '../storage/client';
import type { DuetBusStore, StoredEvent } from './duet-bus';
import type { PlanRow } from './duet-plan';
import { dayRange, type ScoreMetrics, type ScoreRows, type ScoreSource } from './duet-score';
import type { Dossier, DossierStore, StateKind, StateRow, TicketStateStore } from './duet-dossier';

export interface ActionInput { developer?: string; source: string; saw: string; did: string; result: string; ticketKey?: string | null; jobId?: string | null; undo?: unknown }
export interface MessageInput { developer: string; role: 'duet' | 'user'; level?: string; text: string; actions?: unknown[] | null; override?: string | null; table?: { columns: string[]; rows: string[][] } | null; replyToId?: string | null }
export interface DuetSessionRow { developer: string; chatSessionId: string | null; sessionDate: string | null; paused: boolean; handoff: string | null; handoffAt: Date | null; seenAt: Date | null; lastWakeAt: Date | null; turnsDay?: string | null; turns?: number; activeAt?: Date | null; endedAt?: Date | null; doneDay?: string | null }
export interface DuetMessageRow { id: string; developer: string; role: string; level: string; text: string; actions: string | null; resolved: string | null; at: Date; override?: string | null; table?: string | null; replyToId?: string | null }
export interface DuetActionRow { id: string; developer: string; at: Date; source: string; saw: string; did: string; result: string; ticketKey: string | null; jobId: string | null; undo?: string | null; undoneAt?: Date | null }
export interface DuetDecisionRow { id: string; developer: string; ticketKey: string | null; question: string; choices: string; answer: string | null; answeredAt: Date | null; validUntil: Date | null; createdAt: Date }

export type StoredPlanRow = PlanRow & { developer: string; date: string; session: string | null; sessionId: string | null; updatedAt: Date };

export interface RunnerStore {
  session(developer: string): Promise<DuetSessionRow | null>;
  upsertSession(developer: string, data: Partial<Omit<DuetSessionRow, 'developer'>>): Promise<DuetSessionRow>;
  planItems(developer: string, date: string): Promise<PlanRow[]>;
  savePlan(developer: string, date: string, rows: PlanRow[]): Promise<void>;
  addMessage(input: MessageInput): Promise<DuetMessageRow>;
  countMessages?(developer: string, where: Prisma.DuetMessageWhereInput): Promise<number>;
  message(id: string): Promise<DuetMessageRow | null>;
  resolveMessage(id: string, resolved: string): Promise<DuetMessageRow>;
  /** True only for the one caller that moved the message from unanswered to answered. */
  claimMessage(id: string, resolved: string): Promise<boolean>;
  releaseMessage(id: string): Promise<unknown>;
  /** Puts the message back to unanswered with its buttons updated in place. */
  reopenMessage(id: string, actions: unknown[]): Promise<unknown>;
  recordAction(input: ActionInput & { developer: string }): Promise<unknown>;
  actions(developer: string, take: number, since?: Date): Promise<DuetActionRow[]>;
  action?(id: string): Promise<DuetActionRow | null>;
  claimUndo?(id: string, at: Date): Promise<boolean>;
  releaseUndo?(id: string): Promise<unknown>;
  actionsDid(developer: string, did: string, since?: Date): Promise<DuetActionRow[]>;
  addDecision(developer: string, ticketKey: string | null, question: string, choices: string[]): Promise<DuetDecisionRow>;
  openDecisions(developer: string): Promise<DuetDecisionRow[]>;
  answerDecision(id: string, answer: string, at: Date): Promise<unknown>;
  nextReminder(developer: string, now: Date): Promise<{ dueAt: Date | null } | null>;
  openReminders(developer: string, now: Date): Promise<number>;
  expireLead(developer: string, before: Date, now: Date): Promise<unknown>;
}

const MAX_TEXT = 4000;
const cut = (value: string, max = MAX_TEXT) => value.slice(0, max);

export interface DuetPolicyRow { id: string; developer: string; rule: string; scope: string; enabled: boolean; source: string; priority: number; expiresAt: Date | null; tag: string; createdAt: Date; updatedAt: Date }
export interface DuetClaimRow { id: string; developer: string; ticketKey: string | null; text: string; evidenceRef: string | null; verified: boolean; critic: string | null; createdAt: Date; updatedAt: Date }

const parseList = (raw: string | null | undefined) => {
  try {
    const list = JSON.parse(raw ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

const seeding = new Map<string, Promise<number>>();

export class DuetStore implements DuetBusStore, RunnerStore, TicketStateStore, DossierStore {
  constructor(private readonly db: PrismaClient = prisma) {}

  session(developer: string) {
    return this.db.duetSession.findUnique({ where: { developer } });
  }

  upsertSession(developer: string, data: Partial<Omit<DuetSessionRow, 'developer'>>) {
    return this.db.duetSession.upsert({ where: { developer }, create: { developer, ...data }, update: data });
  }

  async createEvent(row: Omit<StoredEvent, 'id' | 'receivedAt' | 'readAt' | 'turnMessageId'>): Promise<StoredEvent | null> {
    try {
      return await this.db.duetEvent.create({ data: row });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
      throw error;
    }
  }

  unread(developer: string, max: number, now: Date) {
    return this.db.duetEvent.findMany({
      where: { developer, readAt: null, forLead: false, OR: [{ dueAt: null }, { dueAt: { lte: now } }] },
      orderBy: { receivedAt: 'asc' },
      take: max,
    });
  }

  markRead(ids: string[], turnMessageId: number, now: Date) {
    return this.db.duetEvent.updateMany({ where: { id: { in: ids } }, data: { readAt: now, turnMessageId } });
  }

  hasEvent(dedupKey: string) {
    return this.db.duetEvent.count({ where: { dedupKey } }).then((count) => count > 0);
  }

  expireLead(developer: string, before: Date, now: Date) {
    return this.db.duetEvent.updateMany({ where: { developer, forLead: true, readAt: null, receivedAt: { lt: before } }, data: { readAt: now } });
  }

  async takeLeadEvents(developer: string, now: Date) {
    const rows = await this.db.duetEvent.findMany({ where: { developer, forLead: true, readAt: null }, orderBy: { receivedAt: 'asc' }, take: 100 });
    if (rows.length) await this.db.duetEvent.updateMany({ where: { id: { in: rows.map((row) => row.id) } }, data: { readAt: now } });
    return rows;
  }

  openReminders(developer: string, now: Date) {
    return this.db.duetEvent.count({ where: { developer, readAt: null, dueAt: { gt: now } } });
  }

  events(developer: string, take: number) {
    return this.db.duetEvent.findMany({ where: { developer }, orderBy: { receivedAt: 'desc' }, take });
  }

  nextReminder(developer: string, now: Date) {
    return this.db.duetEvent.findFirst({ where: { developer, readAt: null, dueAt: { gt: now } }, orderBy: { dueAt: 'asc' } });
  }

  planItems(developer: string, date: string): Promise<StoredPlanRow[]> {
    return this.db.duetPlanItem.findMany({ where: { developer, date }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  }

  planItem(id: string) {
    return this.db.duetPlanItem.findUnique({ where: { id } });
  }

  async savePlan(developer: string, date: string, rows: PlanRow[]): Promise<void> {
    const known = new Set((await this.db.duetPlanItem.findMany({ where: { developer, date }, select: { id: true } })).map((row) => row.id));
    await this.db.$transaction(rows.map((row) => {
      const data = {
        position: row.position, kind: row.kind, ticketKey: row.ticketKey, title: cut(row.title, 300), why: cut(row.why, 500), after: row.after,
        weight: row.weight, state: row.state, locked: row.locked, gate: row.gate, mergeOrder: row.mergeOrder, mergeText: row.mergeText,
        removed: row.removed, updatedBy: row.updatedBy, session: row.session ?? null, sessionId: row.sessionId ?? null,
      };
      return known.has(row.id)
        ? this.db.duetPlanItem.update({ where: { id: row.id }, data })
        : this.db.duetPlanItem.create({ data: { id: row.id, developer, date, ...data } });
    }));
  }

  updatePlanItem(id: string, data: Prisma.DuetPlanItemUpdateInput) {
    return this.db.duetPlanItem.update({ where: { id }, data });
  }

  addMessage(input: MessageInput) {
    return this.db.duetMessage.create({
      data: { developer: input.developer, role: input.role, level: input.level ?? 'info', text: cut(input.text), actions: input.actions?.length ? JSON.stringify(input.actions) : null, override: input.override ?? null, table: input.table ? JSON.stringify(input.table) : null, replyToId: input.replyToId ?? null },
    });
  }

  message(id: string) {
    return this.db.duetMessage.findUnique({ where: { id } });
  }

  messagesByIds(developer: string, ids: string[]) {
    return ids.length ? this.db.duetMessage.findMany({ where: { developer, id: { in: ids } } }) : Promise.resolve([]);
  }

  resolveMessage(id: string, resolved: string) {
    return this.db.duetMessage.update({ where: { id }, data: { resolved } });
  }

  async claimMessage(id: string, resolved: string) {
    return (await this.db.duetMessage.updateMany({ where: { id, resolved: null }, data: { resolved } })).count === 1;
  }

  releaseMessage(id: string) {
    return this.db.duetMessage.update({ where: { id }, data: { resolved: null } });
  }

  reopenMessage(id: string, actions: unknown[]) {
    return this.db.duetMessage.update({ where: { id }, data: { resolved: null, actions: JSON.stringify(actions) } });
  }

  async messages(developer: string, take: number) {
    return (await this.db.duetMessage.findMany({ where: { developer }, orderBy: { at: 'desc' }, take })).reverse();
  }

  countMessages(developer: string, where: Prisma.DuetMessageWhereInput) {
    return this.db.duetMessage.count({ where: { developer, ...where } });
  }

  recordAction(input: ActionInput & { developer: string }) {
    return this.db.duetAction.create({
      data: { developer: input.developer, source: input.source, saw: cut(input.saw, 1000), did: cut(input.did, 1000), result: cut(input.result, 1000), ticketKey: input.ticketKey ?? null, jobId: input.jobId ?? null, undo: input.undo ? JSON.stringify(input.undo) : null },
    });
  }

  action(id: string) {
    return this.db.duetAction.findUnique({ where: { id } });
  }

  async claimUndo(id: string, at: Date) {
    return (await this.db.duetAction.updateMany({ where: { id, undoneAt: null }, data: { undoneAt: at } })).count === 1;
  }

  releaseUndo(id: string) {
    return this.db.duetAction.update({ where: { id }, data: { undoneAt: null } });
  }

  actions(developer: string, take: number, since?: Date) {
    return this.db.duetAction.findMany({ where: { developer, ...(since ? { at: { gte: since } } : {}) }, orderBy: { at: 'desc' }, take });
  }

  actionsDid(developer: string, did: string, since?: Date) {
    return this.db.duetAction.findMany({ where: { developer, did, ...(since ? { at: { gte: since } } : {}) }, orderBy: { at: 'desc' }, take: 200 });
  }

  retroActions(developer: string, since: Date) {
    return this.db.duetAction.findMany({ where: { developer, at: { gte: since } }, select: { did: true, result: true, at: true }, orderBy: { at: 'desc' }, take: 5000 });
  }

  countActions(developer: string, since: Date) {
    return this.db.duetAction.count({ where: { developer, at: { gte: since } } });
  }

  addDecision(developer: string, ticketKey: string | null, question: string, choices: string[]) {
    return this.db.duetDecision.create({ data: { developer, ticketKey, question: cut(question, 1000), choices: JSON.stringify(choices) } });
  }

  answerDecision(id: string, answer: string, at: Date) {
    return this.db.duetDecision.updateMany({ where: { id, answeredAt: null }, data: { answer: cut(answer, 1000), answeredAt: at } });
  }

  async askedQuestions(developer: string): Promise<Set<string>> {
    return new Set((await this.db.duetDecision.findMany({ where: { developer }, select: { question: true }, distinct: ['question'] })).map((row) => row.question));
  }

  openDecisions(developer: string) {
    return this.db.duetDecision.findMany({ where: { developer, answeredAt: null }, orderBy: { createdAt: 'asc' }, take: 50 });
  }

  async loadState(developer: string): Promise<StateRow[]> {
    await this.db.duetTicketState.deleteMany({ where: { developer, updatedAt: { lt: new Date(Date.now() - 30 * 24 * 3600_000) } } }).catch(() => undefined);
    return (await this.db.duetTicketState.findMany({ where: { developer } })).map((row) => ({ ticketKey: row.ticketKey, kind: row.kind as StateKind, ref: row.ref, value: row.value }));
  }

  saveState(developer: string, row: StateRow) {
    const data = { ticketKey: row.ticketKey, value: cut(row.value, 2000) };
    return this.db.duetTicketState.upsert({ where: { developer_kind_ref: { developer, kind: row.kind, ref: row.ref } }, create: { developer, kind: row.kind, ref: row.ref, ...data }, update: data });
  }

  deleteState(developer: string, kind: StateKind, ref: string) {
    return this.db.duetTicketState.deleteMany({ where: { developer, kind, ref } });
  }

  async dossier(developer: string, ticketKey: string): Promise<Dossier | null> {
    const row = await this.db.duetDossier.findUnique({ where: { developer_ticketKey: { developer, ticketKey } } });
    if (!row) return null;
    let triage: Dossier['triage'] = null;
    try {
      triage = row.triage ? JSON.parse(row.triage) : null;
    } catch {
      triage = null;
    }
    return { ticketKey, triage, decisions: parseList(row.decisions), attempts: parseList(row.attempts), qaRunId: row.qaRunId, qaVerdict: row.qaVerdict, testedHeadBe: row.testedHeadBe, testedHeadFe: row.testedHeadFe };
  }

  saveDossier(developer: string, dossier: Dossier) {
    const data = {
      triage: dossier.triage ? JSON.stringify(dossier.triage) : null, decisions: JSON.stringify(dossier.decisions), attempts: JSON.stringify(dossier.attempts),
      qaRunId: dossier.qaRunId, qaVerdict: dossier.qaVerdict, testedHeadBe: dossier.testedHeadBe, testedHeadFe: dossier.testedHeadFe,
    };
    return this.db.duetDossier.upsert({ where: { developer_ticketKey: { developer, ticketKey: dossier.ticketKey } }, create: { developer, ticketKey: dossier.ticketKey, ...data }, update: data });
  }

  policies(developer: string, enabledOnly = false): Promise<DuetPolicyRow[]> {
    return this.db.duetPolicy.findMany({ where: { developer, ...(enabledOnly ? { enabled: true } : {}) }, orderBy: { createdAt: 'asc' }, take: 200 });
  }

  addPolicy(developer: string, rule: string, scope = 'all', source: 'owner' | 'auto' = 'owner', extra: { priority?: number; expiresAt?: Date | null; tag?: string } = {}) {
    return this.db.duetPolicy.create({ data: { developer, rule: cut(rule, 1000), scope: cut(scope, 100), source, priority: extra.priority ?? 0, expiresAt: extra.expiresAt ?? null, tag: extra.tag ?? '' } });
  }

  seedPolicies(developer: string, seeds: Array<{ tag: string; rule: string; scope?: string; priority?: number }>): Promise<number> {
    const running = seeding.get(developer);
    if (running) return running;
    const run = this.seedOnce(developer, seeds).finally(() => seeding.delete(developer));
    seeding.set(developer, run);
    return run;
  }

  private async seedOnce(developer: string, seeds: Array<{ tag: string; rule: string; scope?: string; priority?: number }>): Promise<number> {
    const known = new Set((await this.db.duetPolicy.findMany({ where: { developer, tag: { not: '' } }, select: { tag: true } })).map((row) => row.tag));
    let added = 0;
    for (const seed of seeds) {
      if (known.has(seed.tag)) continue;
      known.add(seed.tag);
      await this.addPolicy(developer, seed.rule, seed.scope ?? 'all', 'owner', { priority: seed.priority, tag: seed.tag });
      added += 1;
    }
    return added;
  }

  setPolicyEnabled(id: string, enabled: boolean) {
    return this.db.duetPolicy.update({ where: { id }, data: { enabled } });
  }

  claims(developer: string, take: number, ticketKey?: string): Promise<DuetClaimRow[]> {
    return this.db.duetClaim.findMany({ where: { developer, ...(ticketKey ? { ticketKey } : {}) }, orderBy: { createdAt: 'desc' }, take });
  }

  addClaim(developer: string, input: { ticketKey?: string | null; text: string; evidenceRef?: string | null }) {
    return this.db.duetClaim.create({ data: { developer, ticketKey: input.ticketKey ?? null, text: cut(input.text, 1000), evidenceRef: input.evidenceRef ?? null } });
  }

  updateClaim(id: string, data: { verified?: boolean; critic?: string | null }) {
    return this.db.duetClaim.update({ where: { id }, data });
  }

  scoreSource(developer: string): ScoreSource {
    return {
      rows: (date) => this.scoreRows(developer, date),
      cached: async (date) => {
        const row = await this.db.duetScoreDay.findUnique({ where: { developer_date: { developer, date } } });
        try {
          return row ? JSON.parse(row.metrics) as ScoreMetrics : null;
        } catch {
          return null;
        }
      },
      save: (date, metrics) => this.db.duetScoreDay.upsert({ where: { developer_date: { developer, date } }, create: { developer, date, metrics: JSON.stringify(metrics) }, update: { metrics: JSON.stringify(metrics) } }),
    };
  }

  private async scoreRows(developer: string, date: string): Promise<ScoreRows> {
    const { start, end } = dayRange(date);
    const within = { gte: start, lt: end };
    const [sessions, needYou, ownerMessages, claimTotal, claimCorrected, qaJobs, moves, session] = await Promise.all([
      this.db.judgeSession.findMany({ where: { day: date, status: 'judged' }, select: { grade: true } }),
      this.db.duetMessage.count({ where: { developer, role: 'duet', level: 'need-you', at: within } }),
      this.db.duetMessage.count({ where: { developer, role: 'user', at: within } }),
      this.db.duetClaim.count({ where: { developer, createdAt: within } }),
      this.db.duetClaim.count({ where: { developer, createdAt: within, critic: 'corrected' } }),
      this.db.conductorJob.findMany({ where: { kind: 'qa', startedAt: { not: null, lt: end }, OR: [{ finishedAt: null }, { finishedAt: { gt: start } }] }, select: { startedAt: true, finishedAt: true } }),
      this.db.conductorJob.findMany({ where: { kind: 'status', state: 'done', finishedAt: { not: null }, ticketKey: { not: null } }, select: { ticketKey: true, payload: true, finishedAt: true }, orderBy: { finishedAt: 'desc' }, take: 2000 }),
      this.db.duetSession.findUnique({ where: { developer } }),
    ]);
    return {
      grades: sessions.map((row) => row.grade),
      needYou,
      ownerMessages,
      claims: { total: claimTotal, corrected: claimCorrected },
      qaJobs: qaJobs.flatMap((job) => (job.startedAt ? [{ startedAt: job.startedAt, finishedAt: job.finishedAt }] : [])),
      statusMoves: moves.flatMap((job) => {
        let target: unknown = null;
        try {
          target = JSON.parse(job.payload).target;
        } catch {
          target = null;
        }
        return job.ticketKey && job.finishedAt && typeof target === 'string' ? [{ ticketKey: job.ticketKey, target, finishedAt: job.finishedAt }] : [];
      }),
      turns: session?.turnsDay === date ? session.turns : null,
    };
  }
}

export const duetStore = new DuetStore();
