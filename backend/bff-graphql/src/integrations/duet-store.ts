import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from '../storage/client';
import type { DuetBusStore, StoredEvent } from './duet-bus';
import type { PlanRow } from './duet-plan';

export interface ActionInput { developer?: string; source: string; saw: string; did: string; result: string; ticketKey?: string | null; jobId?: string | null }
export interface MessageInput { developer: string; role: 'duet' | 'user'; level?: string; text: string; actions?: unknown[] | null; override?: string | null; table?: { columns: string[]; rows: string[][] } | null }
export interface DuetSessionRow { developer: string; chatSessionId: string | null; sessionDate: string | null; paused: boolean; handoff: string | null; handoffAt: Date | null; seenAt: Date | null; lastWakeAt: Date | null; turnsDay?: string | null; turns?: number; activeAt?: Date | null; endedAt?: Date | null; doneDay?: string | null }
export interface DuetMessageRow { id: string; developer: string; role: string; level: string; text: string; actions: string | null; resolved: string | null; at: Date; override?: string | null; table?: string | null }
export interface DuetActionRow { id: string; developer: string; at: Date; source: string; saw: string; did: string; result: string; ticketKey: string | null; jobId: string | null }
export interface DuetDecisionRow { id: string; developer: string; ticketKey: string | null; question: string; choices: string; answer: string | null; answeredAt: Date | null; validUntil: Date | null; createdAt: Date }

export type StoredPlanRow = PlanRow & { developer: string; date: string; session: string | null; sessionId: string | null; updatedAt: Date };

export interface RunnerStore {
  session(developer: string): Promise<DuetSessionRow | null>;
  upsertSession(developer: string, data: Partial<Omit<DuetSessionRow, 'developer'>>): Promise<DuetSessionRow>;
  planItems(developer: string, date: string): Promise<PlanRow[]>;
  savePlan(developer: string, date: string, rows: PlanRow[]): Promise<void>;
  addMessage(input: MessageInput): Promise<DuetMessageRow>;
  message(id: string): Promise<DuetMessageRow | null>;
  resolveMessage(id: string, resolved: string): Promise<DuetMessageRow>;
  /** True only for the one caller that moved the message from unanswered to answered. */
  claimMessage(id: string, resolved: string): Promise<boolean>;
  releaseMessage(id: string): Promise<unknown>;
  /** Puts the message back to unanswered with its buttons updated in place. */
  reopenMessage(id: string, actions: unknown[]): Promise<unknown>;
  recordAction(input: ActionInput & { developer: string }): Promise<unknown>;
  actions(developer: string, take: number, since?: Date): Promise<DuetActionRow[]>;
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

export class DuetStore implements DuetBusStore, RunnerStore {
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
      data: { developer: input.developer, role: input.role, level: input.level ?? 'info', text: cut(input.text), actions: input.actions?.length ? JSON.stringify(input.actions) : null, override: input.override ?? null, table: input.table ? JSON.stringify(input.table) : null },
    });
  }

  message(id: string) {
    return this.db.duetMessage.findUnique({ where: { id } });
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
      data: { developer: input.developer, source: input.source, saw: cut(input.saw, 1000), did: cut(input.did, 1000), result: cut(input.result, 1000), ticketKey: input.ticketKey ?? null, jobId: input.jobId ?? null },
    });
  }

  actions(developer: string, take: number, since?: Date) {
    return this.db.duetAction.findMany({ where: { developer, ...(since ? { at: { gte: since } } : {}) }, orderBy: { at: 'desc' }, take });
  }

  actionsDid(developer: string, did: string, since?: Date) {
    return this.db.duetAction.findMany({ where: { developer, did, ...(since ? { at: { gte: since } } : {}) }, orderBy: { at: 'desc' }, take: 200 });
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

  openDecisions(developer: string) {
    return this.db.duetDecision.findMany({ where: { developer, answeredAt: null }, orderBy: { createdAt: 'asc' }, take: 50 });
  }
}

export const duetStore = new DuetStore();
