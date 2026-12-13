import { Prisma, type PrismaClient, type ReviewRound } from '@prisma/client';
import { EXPIRED_DETAIL, GITHUB_HEAD_DETAIL, NO_MARKER_DETAIL, WAITING_GITHUB } from '../integrations/review-findings';
import { prisma } from './client';
import { decrypt, encrypt, hashPin, verifyPin } from './crypto';

const RUN_WITHOUT_LEDGER = {
  key: true, title: true, stage: true, waiting: true, payload: true, activity: true, activityDetail: true, activityEndedAt: true,
  lastEventAt: true, ledgerUpdatedAt: true, transcriptAt: true, dismissedAt: true, machine: true, jiraStatus: true, jiraStage: true, stalledDetail: true, stalledAt: true, createdAt: true, updatedAt: true,
} as const;
const KEPT_EVENT_KINDS = ['STAGE', 'WAITING', 'DEP_WAIT', 'CONFLICT', 'CHECKPOINT'];

export interface PlanEdgeInput { ticketKey: string; dependsOnKey: string; reason?: string | null }
export interface SprintDraftInput { sprint: string; sprintId: number; sprintDays: number; startDate: Date | null; createdBy: string | null; refStatuses: string; merges?: string }
export interface SprintDraftTicketInput {
  key: string; summary: string; dev: string | null; sp: number | null; wave: number | null; status: string; planRank?: number | null;
  ac: string[]; jiraAc: string[]; jiraDev: string | null; dependsOn: string[]; epic?: string | null; frames?: string[];
  /** Kept from the previous load: the test cases and what was last posted. */
  tcs?: string; tcAt?: Date | null; tcPosted?: string | null;
  /** The ticket is also in a closed sprint: carried over from an earlier one. */
  carried?: boolean;
  /** What the writing check reads besides the AC; null when Jira holds none or the load did not read it. */
  issueType?: string | null; description?: string | null; userStory?: string | null; problem?: string | null;
}
/** A drafted new ticket as stored; ac is the JSON of its lines. */
export interface SprintDraftNewTicketData {
  summary: string; type: string; epic: string | null; dev: string | null; sp: number | null; priority: string | null;
  userStory: string; problem: string; ac: string; reference: string | null; source: string; createdKey?: string | null; error?: string | null; flagReason?: string | null;
}
/** A revision as stored; after and before are JSON objects keyed by field name. */
export interface SprintDraftRevisionData { summary: string; note: string | null; source: string; after: string; before: string; jiraUpdated: string; error: string | null; createdAt?: Date }
export interface SprintDraftRevisionUpdate { summary?: string; status?: string; error?: string | null; flagReason?: string | null; appliedAt?: Date | null; appliedBy?: string | null }
export interface SprintPlanData { status?: string; mappingKeys?: string[]; sessionId?: string | null; mappedKeys?: string[]; groups?: string[][]; error?: string | null; startedAt?: Date | null; mappedAt?: Date | null }

const SENSITIVE_KEYS = new Set([
  'jiraApiToken',
  'githubToken',
  'discordWebhookUrl',
  'discordBotToken',
  'orchestratorCronWebhookUrl',
  'pushVapidPrivateKey',
  'googleClientSecret',
  'googleRefreshToken',
  'demoStorage',
  'gmLogKey',
]);

export interface ChatActivityInput {
  eventId: string;
  parentId: string | null;
  kind: string;
  agent: string;
  name: string;
  label: string;
  summary: string;
  detail: string | null;
  status: string;
  startedAt: Date;
  endedAt: Date | null;
}

export interface ChatInteractionInput {
  sessionId: string;
  turnId: number;
  requestId: string;
  kind: string;
  title: string;
  body: string;
  expiresAt: Date;
}

export class StorageService {
  constructor(private readonly db: PrismaClient = prisma) {}

  private cacheKey(namespace: string, key: string) { return `cache:${namespace}:${key}`; }

  async getCache(namespace: string, key: string) {
    const cache = await this.db.cacheEntry.findUnique({ where: { key: this.cacheKey(namespace, key) } });
    if (!cache) return null;
    if (cache.expiresAt && cache.expiresAt <= new Date()) {
      await this.db.cacheEntry.delete({ where: { key: cache.key } }).catch(() => undefined);
      return null;
    }
    return JSON.parse(cache.value);
  }

  /** Every live entry of a namespace, keyed without the namespace prefix. */
  async listCache(namespace: string): Promise<Array<{ key: string; value: unknown }>> {
    const prefix = this.cacheKey(namespace, '');
    const now = new Date();
    const rows = await this.db.cacheEntry.findMany({ where: { key: { startsWith: prefix } } });
    return rows.filter((row) => !row.expiresAt || row.expiresAt > now).flatMap((row) => {
      try { return [{ key: row.key.slice(prefix.length), value: JSON.parse(row.value) as unknown }]; } catch { return []; }
    });
  }

  upsertCache(namespace: string, key: string, value: unknown, ttlSeconds = 3600) {
    const cacheKey = this.cacheKey(namespace, key);
    const expiresAt = ttlSeconds > 0 ? new Date(Date.now() + ttlSeconds * 1000) : null;
    const serializedValue = JSON.stringify(value);
    return this.db.cacheEntry.upsert({
      where: { key: cacheKey },
      update: { value: serializedValue, expiresAt },
      create: { key: cacheKey, value: serializedValue, expiresAt },
    });
  }

  deleteCache(namespace: string, key: string) {
    return this.db.cacheEntry.delete({ where: { key: this.cacheKey(namespace, key) } }).catch(() => undefined);
  }

  getDemoLink(ticketKey: string) { return this.db.demoLink.findUnique({ where: { ticketKey } }); }
  upsertDemoLink(ticketKey: string, url: string) {
    return this.db.demoLink.upsert({ where: { ticketKey }, update: { url }, create: { ticketKey, url } });
  }
  listDemoLinks() { return this.db.demoLink.findMany({ orderBy: { updatedAt: 'desc' } }); }
  deleteDemoLink(ticketKey: string) { return this.db.demoLink.delete({ where: { ticketKey } }); }

  getTicketDependencies() {
    return this.db.ticketDependency.findMany({ orderBy: [{ dependsOnKey: 'asc' }, { ticketKey: 'asc' }] });
  }

  upsertTicketDependency(ticketKey: string, dependsOnKey: string) {
    return this.db.ticketDependency.upsert({
      where: { ticketKey },
      update: { dependsOnKey },
      create: { ticketKey, dependsOnKey },
    });
  }

  async getTicketOrders(): Promise<Map<string, number>> {
    return new Map((await this.db.ticketOrder.findMany({ where: { position: { not: null } } })).map((row) => [row.ticketKey, row.position!]));
  }

  setTicketOrder(ticketKey: string, position: number) {
    return this.db.ticketOrder.upsert({ where: { ticketKey }, update: { position }, create: { ticketKey, position } });
  }

  /** A ticket marked manual keeps its row without a number. */
  async deleteTicketOrder(ticketKey: string) {
    await this.db.ticketOrder.deleteMany({ where: { ticketKey, manual: false } });
    await this.db.ticketOrder.updateMany({ where: { ticketKey }, data: { position: null } });
  }

  async getManualTicketKeys(): Promise<Set<string>> {
    return new Set((await this.db.ticketOrder.findMany({ where: { manual: true }, select: { ticketKey: true } })).map((row) => row.ticketKey));
  }

  async setTicketManual(ticketKey: string, manual: boolean) {
    await this.db.ticketOrder.upsert({ where: { ticketKey }, update: { manual }, create: { ticketKey, manual } });
    await this.db.ticketOrder.deleteMany({ where: { ticketKey, manual: false, position: null } });
  }

  deleteTicketDependency(ticketKey: string) {
    return this.db.ticketDependency.delete({ where: { ticketKey } }).catch(() => undefined);
  }

  getSettingValues(keys: string[]) {
    return this.db.appSettings.findMany({ where: { key: { in: keys } }, select: { key: true, value: true } });
  }

  async getSettings() {
    const settings = await this.db.appSettings.findMany();
    return settings.map((setting) => SENSITIVE_KEYS.has(setting.key)
      ? { ...setting, value: decrypt(setting.value) }
      : setting);
  }

  upsertSetting(key: string, value: string, description?: string) {
    const storedValue = SENSITIVE_KEYS.has(key) ? encrypt(value) : value;
    return this.db.appSettings.upsert({
      where: { key }, update: { value: storedValue, description },
      create: { key, value: storedValue, description },
    });
  }

  deleteSetting(key: string) {
    return this.db.appSettings.delete({ where: { key } }).catch(() => undefined);
  }

  getSprintSnapshots() {
    return this.db.sprintSnapshot.findMany({ orderBy: { startDate: 'desc' } });
  }

  getSprintSnapshot(sprintId: number) {
    return this.db.sprintSnapshot.findUnique({ where: { sprintId } });
  }

  upsertSprintSnapshot(data: {
    sprintId: number; name: string; state: string; startDate: Date; endDate: Date;
    result?: string | null; computedAt?: Date | null; lastError?: string | null;
  }) {
    const { sprintId, ...fields } = data;
    return this.db.sprintSnapshot.upsert({ where: { sprintId }, update: fields, create: { sprintId, ...fields } });
  }

  getSprintIssueEvents(sprintId: number) {
    return this.db.sprintIssueEvents.findUnique({ where: { sprintId } });
  }

  upsertSprintIssueEvents(sprintId: number, issues: string, fetchedAt: Date, labelPool?: string) {
    return this.db.sprintIssueEvents.upsert({
      where: { sprintId }, update: { issues, fetchedAt, labelPool }, create: { sprintId, issues, fetchedAt, labelPool },
    });
  }

  getQuickLinks() {
    return this.db.quickLink.findMany({ orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  }

  createQuickLink(data: { title: string; url: string; color: string; position?: number }) {
    return this.db.quickLink.create({ data: { ...data, position: data.position ?? 0 } });
  }

  deleteQuickLink(id: string) {
    return this.db.quickLink.delete({ where: { id } });
  }

  getMonitorTargets() {
    return this.db.monitorTarget.findMany({ orderBy: [{ name: 'asc' }, { createdAt: 'asc' }] });
  }

  countMonitorTargets() {
    return this.db.monitorTarget.count();
  }

  getMonitorTarget(id: string) {
    return this.db.monitorTarget.findUnique({ where: { id } });
  }

  createMonitorTarget(data: { name: string; url: string; expectedStatus: number; timeoutMs: number }) {
    return this.db.monitorTarget.create({ data });
  }

  updateMonitorTarget(id: string, data: { name: string; url: string; expectedStatus: number; timeoutMs: number }) {
    return this.db.monitorTarget.update({ where: { id }, data });
  }

  updateMonitorResult(id: string, data: {
    lastStatus: string;
    lastStatusCode?: number | null;
    lastLatencyMs: number;
    lastCheckedAt: Date;
    lastError?: string | null;
  }) {
    return this.db.monitorTarget.update({ where: { id }, data });
  }

  deleteMonitorTarget(id: string) {
    return this.db.monitorTarget.delete({ where: { id } });
  }

  async hasMasterPin() {
    const pin = await this.db.appSettings.findUnique({ where: { key: 'masterPin' } });
    return Boolean(pin?.value);
  }

  setMasterPin(pin: string) {
    const value = hashPin(pin);
    return this.db.appSettings.upsert({
      where: { key: 'masterPin' }, update: { value, description: 'Master Passcode PIN Hash' },
      create: { key: 'masterPin', value, description: 'Master Passcode PIN Hash' },
    });
  }

  async verifyMasterPin(pin: string) {
    const stored = await this.db.appSettings.findUnique({ where: { key: 'masterPin' } });
    return !stored?.value || verifyPin(pin, stored.value);
  }

  async changeMasterPin(oldPin: string, newPin: string) {
    if (!await this.verifyMasterPin(oldPin)) return false;
    await this.setMasterPin(newPin);
    return true;
  }

  async removeMasterPin(oldPin: string) {
    if (!await this.verifyMasterPin(oldPin)) return false;
    await this.db.appSettings.delete({ where: { key: 'masterPin' } }).catch(() => undefined);
    return true;
  }

  getOrchestratorRuns() {
    return this.db.orchestratorRun.findMany({ select: RUN_WITHOUT_LEDGER, orderBy: [{ ledgerUpdatedAt: 'desc' }, { key: 'asc' }] });
  }

  getOrchestratorRun(key: string) {
    return this.db.orchestratorRun.findUnique({ where: { key }, select: RUN_WITHOUT_LEDGER });
  }

  getOrchestratorRunWithLedger(key: string) {
    return this.db.orchestratorRun.findUnique({ where: { key } });
  }

  countLiveOrchestratorRuns(machine: string) {
    return this.db.orchestratorRun.count({ where: { machine, dismissedAt: null } });
  }

  async upsertOrchestratorRun(key: string, data: { title: string; stage: string; waiting: string; payload: string; ledgerUpdatedAt: Date; machine: string; ledgerRaw: string | null; stalledDetail?: null; stalledAt?: null }) {
    const { machine, ...fields } = data;
    const updated = await this.db.orchestratorRun.updateMany({ where: { key, machine }, data: { ...fields, dismissedAt: null } });
    if (updated.count === 0) {
      try {
        return await this.db.orchestratorRun.create({ data: { key, ...data } });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
      }
    }
    return this.db.orchestratorRun.findUniqueOrThrow({ where: { key } });
  }

  async takeDismissedOrchestratorRun(key: string, data: { title: string; stage: string; waiting: string; payload: string; ledgerUpdatedAt: Date; machine: string; ledgerRaw: string | null; stalledDetail?: null; stalledAt?: null }) {
    await this.db.orchestratorRun.updateMany({ where: { key, dismissedAt: { not: null } }, data: { ...data, dismissedAt: null, activity: 'IDLE', activityDetail: null, activityEndedAt: null, lastEventAt: null, transcriptAt: null, stalledDetail: null, stalledAt: null } });
    return this.db.orchestratorRun.findUniqueOrThrow({ where: { key } });
  }

  updateOrchestratorRun(key: string, data: {
    activity?: string;
    activityDetail?: string | null;
    activityEndedAt?: Date | null;
    lastEventAt?: Date;
    transcriptAt?: Date;
    dismissedAt?: Date | null;
    stage?: string;
    jiraStatus?: string | null;
    jiraStage?: string | null;
    stalledDetail?: string | null;
    stalledAt?: Date | null;
  }) {
    return this.db.orchestratorRun.update({ where: { key }, data, select: RUN_WITHOUT_LEDGER });
  }

  /** Removes a run with its events, and remembers when, so a ledger older than that cannot bring it back. */
  async resetOrchestratorRun(key: string, machine: string, resetAt: Date) {
    await this.db.$transaction([
      this.db.orchestratorToolEvent.deleteMany({ where: { ticketKey: key } }),
      this.db.orchestratorEvent.deleteMany({ where: { ticketKey: key } }),
      this.db.orchestratorRun.deleteMany({ where: { key } }),
      this.db.orchestratorReset.upsert({ where: { key }, create: { key, machine, resetAt }, update: { machine, resetAt } }),
    ]);
  }

  getOrchestratorReset(key: string) {
    return this.db.orchestratorReset.findUnique({ where: { key } });
  }

  getOrchestratorResets(machine: string) {
    return this.db.orchestratorReset.findMany({ where: { machine } });
  }

  getOrchestratorEvents(ticketKey: string, take?: number, kinds?: string[]) {
    return this.db.orchestratorEvent.findMany({ where: { ticketKey, ...(kinds ? { kind: { in: kinds } } : {}) }, orderBy: { createdAt: 'desc' }, take });
  }

  /** Stage changes and gates are the run's history and are never trimmed; the activity flips around them are. */
  async addOrchestratorEvent(ticketKey: string, kind: string, detail: string | null, keep: number) {
    const event = await this.db.orchestratorEvent.create({ data: { ticketKey, kind, detail } });
    const stale = await this.db.orchestratorEvent.findMany({
      where: { ticketKey, kind: { notIn: KEPT_EVENT_KINDS } }, orderBy: { createdAt: 'desc' }, skip: keep, select: { id: true },
    });
    if (stale.length > 0) {
      await this.db.orchestratorEvent.deleteMany({ where: { id: { in: stale.map((item) => item.id) } } });
    }
    return event;
  }

  /** The newest `take` tool calls, and every spawn and stop: who worked on which stage outlives the tool calls. */
  async getOrchestratorToolEvents(ticketKey: string, take: number) {
    const [tools, members] = await Promise.all([
      this.db.orchestratorToolEvent.findMany({ where: { ticketKey, kind: 'tool' }, orderBy: { id: 'desc' }, take }),
      this.db.orchestratorToolEvent.findMany({ where: { ticketKey, kind: { not: 'tool' } }, orderBy: { id: 'desc' } }),
    ]);
    return [...tools, ...members].sort((a, b) => b.id - a.id);
  }

  /** Records an event once per (ticket, kind, detail), counting only events since `since` when given. */
  async addOrchestratorEventOnce(ticketKey: string, kind: string, detail: string | null, since?: Date) {
    if (await this.db.orchestratorEvent.findFirst({ where: { ticketKey, kind, detail, ...(since ? { createdAt: { gte: since } } : {}) }, select: { id: true } })) return null;
    return this.db.orchestratorEvent.create({ data: { ticketKey, kind, detail } });
  }

  /** Distinct tickets (or distinct details) with an event of `kind` for one of `keys` between `from` and `to`. */
  async countEventTickets(kind: string, keys: string[], from: Date, to: Date, by: 'ticketKey' | 'detail' = 'ticketKey') {
    const rows = await this.db.orchestratorEvent.findMany({
      where: { kind, ticketKey: { in: keys }, createdAt: { gte: from, lte: to } }, select: { ticketKey: true, detail: true },
    });
    return new Set(rows.map((row) => row[by])).size;
  }

  getSprintPlan(sprint: string) {
    return this.db.sprintPlan.findUnique({ where: { sprint } });
  }

  saveSprintPlan(sprint: string, data: SprintPlanData) {
    const { mappingKeys, mappedKeys, groups, ...rest } = data;
    const fields = {
      ...rest,
      ...(mappingKeys ? { mappingKeys: JSON.stringify(mappingKeys) } : {}),
      ...(mappedKeys ? { mappedKeys: JSON.stringify(mappedKeys) } : {}),
      ...(groups ? { groups: JSON.stringify(groups) } : {}),
    };
    return this.db.sprintPlan.upsert({ where: { sprint }, update: fields, create: { sprint, ...fields } });
  }

  getPlanEdges(sprint: string) {
    return this.db.sprintPlanEdge.findMany({ where: { sprint }, orderBy: [{ ticketKey: 'asc' }, { createdAt: 'asc' }] });
  }

  /** Jira links apply at once: stale jira rows go, the rest are accepted. Inferred rows stay. */
  async replaceJiraEdges(sprint: string, edges: PlanEdgeInput[]) {
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      const current = await tx.sprintPlanEdge.findMany({ where: { sprint, source: 'jira' } });
      const wanted = new Set(edges.map((edge) => `${edge.ticketKey}|${edge.dependsOnKey}`));
      const stale = current.filter((row) => !wanted.has(`${row.ticketKey}|${row.dependsOnKey}`)).map((row) => row.id);
      if (stale.length > 0) await tx.sprintPlanEdge.deleteMany({ where: { id: { in: stale } } });
      for (const edge of edges) {
        const reason = edge.reason ?? null;
        const row = current.find((item) => item.ticketKey === edge.ticketKey && item.dependsOnKey === edge.dependsOnKey);
        if (row?.state === 'accepted' && row.reason === reason) continue;
        const data = { source: 'jira', reason, state: 'accepted', decidedAt: now };
        await tx.sprintPlanEdge.upsert({
          where: { sprint_ticketKey_dependsOnKey: { sprint, ticketKey: edge.ticketKey, dependsOnKey: edge.dependsOnKey } },
          update: data,
          create: { sprint, ticketKey: edge.ticketKey, dependsOnKey: edge.dependsOnKey, ...data },
        });
      }
    });
  }

  /** New edges are pending; accepted and rejected ones keep their state, a pending one the draft dropped is deleted (only for `scope` tickets when given), a jira edge is skipped. */
  async applyInferredEdges(sprint: string, edges: PlanEdgeInput[], scope?: string[]) {
    await this.db.$transaction(async (tx) => {
      const current = await tx.sprintPlanEdge.findMany({ where: { sprint } });
      const id = (edge: PlanEdgeInput) => `${edge.ticketKey}|${edge.dependsOnKey}`;
      const held = new Map(current.map((row) => [id(row), row]));
      const wanted = new Set(edges.map(id));
      const stale = current.filter((row) => row.source === 'inferred' && row.state === 'pending' && !wanted.has(id(row)) && (!scope || scope.includes(row.ticketKey))).map((row) => row.id);
      if (stale.length > 0) await tx.sprintPlanEdge.deleteMany({ where: { id: { in: stale } } });
      for (const edge of edges) {
        const row = held.get(id(edge));
        if (!row) await tx.sprintPlanEdge.create({ data: { sprint, ticketKey: edge.ticketKey, dependsOnKey: edge.dependsOnKey, source: 'inferred', reason: edge.reason ?? null } });
        else if (row.source === 'inferred' && row.state === 'pending') await tx.sprintPlanEdge.update({ where: { id: row.id }, data: { reason: edge.reason ?? null } });
      }
    });
  }

  setPlanEdgeState(id: string, state: 'accepted' | 'rejected') {
    return this.db.sprintPlanEdge.update({ where: { id }, data: { state, decidedAt: new Date() } });
  }

  getAcceptedPlanEdges(sprint: string) {
    return this.db.sprintPlanEdge.findMany({ where: { sprint, state: 'accepted' } });
  }

  async getPendingPlanKeys(sprint: string): Promise<Set<string>> {
    return new Set((await this.db.sprintPlanEdge.findMany({ where: { sprint, state: 'pending' }, select: { ticketKey: true } })).map((row) => row.ticketKey));
  }

  async getSprintDraft(sprint: string) {
    const draft = await this.db.sprintDraft.findUnique({ where: { sprint } });
    if (!draft) return null;
    return {
      ...draft,
      tickets: await this.db.sprintDraftTicket.findMany({ where: { draftSprint: sprint }, orderBy: { position: 'asc' } }),
      newTickets: await this.db.sprintDraftNewTicket.findMany({ where: { draftSprint: sprint }, orderBy: { position: 'asc' } }),
      revisions: await this.db.sprintDraftRevision.findMany({ where: { draftSprint: sprint }, orderBy: { createdAt: 'asc' } }),
    };
  }

  /** Replaces the pending revision of the key, or adds one when there is none; applied and discarded ones stay as history. */
  saveSprintDraftRevision(sprint: string, key: string, data: SprintDraftRevisionData) {
    return this.db.$transaction(async (tx) => {
      const pending = await tx.sprintDraftRevision.findFirst({ where: { draftSprint: sprint, key, status: 'pending' }, select: { id: true } });
      if (pending) return tx.sprintDraftRevision.update({ where: { id: pending.id }, data });
      return tx.sprintDraftRevision.create({ data: { ...data, draftSprint: sprint, key } });
    });
  }

  updateSprintDraftRevision(id: string, data: SprintDraftRevisionUpdate) {
    return this.db.sprintDraftRevision.update({ where: { id }, data });
  }

  /** A new ticket gets the next NEW-n of the draft; the counter only grows, so a removed id is never given out again. */
  async addSprintDraftNewTicket(sprint: string, data: SprintDraftNewTicketData): Promise<string> {
    return this.db.$transaction(async (tx) => {
      const { newTicketSeq } = await tx.sprintDraft.update({ where: { sprint }, data: { newTicketSeq: { increment: 1 } }, select: { newTicketSeq: true } });
      const id = `NEW-${newTicketSeq}`;
      await tx.sprintDraftNewTicket.create({ data: { ...data, draftSprint: sprint, id, position: newTicketSeq } });
      return id;
    });
  }

  updateSprintDraftNewTicket(sprint: string, id: string, data: Partial<SprintDraftNewTicketData>) {
    return this.db.sprintDraftNewTicket.update({ where: { draftSprint_id: { draftSprint: sprint, id } }, data });
  }

  removeSprintDraftNewTicket(sprint: string, id: string) {
    return this.db.sprintDraftNewTicket.deleteMany({ where: { draftSprint: sprint, id } });
  }

  /** A load from Jira replaces the tickets and leaves the draft unpublished; decisions stay and apply to the lines that still match. */
  async replaceSprintDraft(draft: SprintDraftInput, tickets: SprintDraftTicketInput[]) {
    const { sprint, ...fields } = draft;
    const reset = { ...fields, status: 'draft', publishedAt: null, loadedAt: new Date(), addedKeys: '[]', addedAt: null };
    const rows = tickets.map((ticket, position) => ({
      draftSprint: sprint, key: ticket.key, summary: ticket.summary, dev: ticket.dev, sp: ticket.sp, wave: ticket.wave, planRank: ticket.planRank ?? null, status: ticket.status,
      ac: JSON.stringify(ticket.ac), jiraAc: JSON.stringify(ticket.jiraAc), jiraDev: ticket.jiraDev, dependsOn: JSON.stringify(ticket.dependsOn), position,
      epic: ticket.epic ?? null, frames: JSON.stringify(ticket.frames ?? []), tcs: ticket.tcs ?? '[]', tcAt: ticket.tcAt ?? null, tcPosted: ticket.tcPosted ?? null,
      carried: ticket.carried ?? false,
      issueType: ticket.issueType ?? null, description: ticket.description ?? null, userStory: ticket.userStory ?? null, problem: ticket.problem ?? null,
    }));
    await this.db.$transaction([
      this.db.sprintDraft.upsert({ where: { sprint }, update: reset, create: { sprint, ...reset } }),
      this.db.sprintDraftTicket.deleteMany({ where: { draftSprint: sprint } }),
      ...rows.map((data) => this.db.sprintDraftTicket.create({ data })),
    ]);
  }

  /** Tickets that joined the sprint after the last load are added as they are in Jira; nothing already in the draft, no decision, is touched. */
  async addSprintDraftTickets(sprint: string, tickets: SprintDraftTicketInput[], addedKeys: string[]) {
    const last = await this.db.sprintDraftTicket.aggregate({ where: { draftSprint: sprint }, _max: { position: true } });
    const from = (last._max.position ?? -1) + 1;
    await this.db.$transaction([
      ...tickets.map((ticket, index) => this.db.sprintDraftTicket.create({
        data: {
          draftSprint: sprint, key: ticket.key, summary: ticket.summary, dev: ticket.dev, sp: ticket.sp, wave: ticket.wave, planRank: ticket.planRank ?? null, status: ticket.status,
          ac: JSON.stringify(ticket.ac), jiraAc: JSON.stringify(ticket.jiraAc), jiraDev: ticket.jiraDev, dependsOn: JSON.stringify(ticket.dependsOn), position: from + index,
          epic: ticket.epic ?? null, frames: JSON.stringify(ticket.frames ?? []), carried: ticket.carried ?? false,
          issueType: ticket.issueType ?? null, description: ticket.description ?? null, userStory: ticket.userStory ?? null, problem: ticket.problem ?? null,
        },
      })),
      this.db.sprintDraft.update({ where: { sprint }, data: { addedKeys: JSON.stringify(addedKeys), addedAt: new Date() } }),
    ]);
  }

  listSprintDrafts() {
    return this.db.sprintDraft.findMany({ select: { sprint: true, sprintId: true, status: true } });
  }

  updateSprintDraftTicket(sprint: string, key: string, data: { dev?: string | null; sp?: number | null; wave?: number | null; ac?: string[]; jiraAc?: string[]; jiraDev?: string | null; prediction?: string | null; tcs?: string; tcAt?: Date; tcPosted?: string | null }) {
    const { ac, jiraAc, ...rest } = data;
    return this.db.sprintDraftTicket.update({
      where: { draftSprint_key: { draftSprint: sprint, key } },
      data: { ...rest, ...(ac ? { ac: JSON.stringify(ac) } : {}), ...(jiraAc ? { jiraAc: JSON.stringify(jiraAc) } : {}) },
    });
  }

  /** When the draft row or one of its tickets last changed; null without a draft. */
  async sprintDraftChangedAt(sprint: string): Promise<Date | null> {
    const draft = await this.db.sprintDraft.findUnique({ where: { sprint }, select: { updatedAt: true } });
    if (!draft) return null;
    const tickets = await this.db.sprintDraftTicket.aggregate({ where: { draftSprint: sprint }, _max: { updatedAt: true } });
    const latest = tickets._max.updatedAt;
    return latest && latest > draft.updatedAt ? latest : draft.updatedAt;
  }

  listSprintDraftVisuals(sprint: string) {
    return this.db.sprintDraftVisual.findMany({ where: { sprint }, orderBy: { createdAt: 'asc' } });
  }

  getSprintDraftVisual(id: string) {
    return this.db.sprintDraftVisual.findUnique({ where: { id } });
  }

  putSprintDraftVisual(data: { id: string; sprint: string; title: string; sessionId: string | null; draftStamp: Date; createdAt: Date }) {
    const { id, ...rest } = data;
    return this.db.sprintDraftVisual.upsert({ where: { id }, create: data, update: rest });
  }

  setSprintDraftVisualSaved(id: string, saved: boolean) {
    return this.db.sprintDraftVisual.update({ where: { id }, data: { saved } });
  }

  deleteSprintDraftVisual(id: string) {
    return this.db.sprintDraftVisual.deleteMany({ where: { id } });
  }

  /** The drafts holding a ticket of the epic, so a new storyboard version flags them all. */
  async sprintDraftsWithEpic(epic: string): Promise<string[]> {
    return (await this.db.sprintDraftTicket.findMany({ where: { epic }, select: { draftSprint: true }, distinct: ['draftSprint'] })).map((row) => row.draftSprint);
  }

  /** The drafts holding any of the tickets, for the ticket summary and readiness. */
  async sprintDraftsWithKeys(keys: string[]): Promise<string[]> {
    return (await this.db.sprintDraftTicket.findMany({ where: { key: { in: keys } }, select: { draftSprint: true }, distinct: ['draftSprint'] })).map((row) => row.draftSprint);
  }

  updateSprintDraft(sprint: string, data: { decisions?: string; qaReason?: string | null; status?: string; publishedAt?: Date | null; storyboards?: string; questions?: string }) {
    return this.db.sprintDraft.update({ where: { sprint }, data });
  }

  updateSprintDraftDrift(sprint: string, drift: string) {
    return this.db.sprintDraft.update({ where: { sprint }, data: { drift } });
  }

  /** The predictions of one run: a ticket the script did not answer for loses its old one. */
  async saveSprintDraftPredictions(sprint: string, predictions: Map<string, string> | null, qaReason: string | null) {
    await this.db.$transaction([
      this.db.sprintDraft.update({ where: { sprint }, data: { qaReason } }),
      this.db.sprintDraftTicket.updateMany({ where: { draftSprint: sprint }, data: { prediction: null } }),
      ...[...(predictions || new Map<string, string>()).entries()].map(([key, prediction]) => this.db.sprintDraftTicket.updateMany({ where: { draftSprint: sprint, key }, data: { prediction } })),
    ]);
  }

  getRetroItems(sprint: string) {
    return this.db.retroItem.findMany({ where: { sprint }, orderBy: { createdAt: 'asc' } });
  }

  getRetroItem(id: string) {
    return this.db.retroItem.findUnique({ where: { id } });
  }

  /** A new draft replaces the lines still open from the same sources; lines the owner accepted or closed stay. */
  async replaceRetroDraft(sprint: string, items: Array<{ kind: string; text: string; evidence: string[]; dest: string; source?: string }>, sources: string[] = ['ledger']) {
    const creates = items.map((item) => this.db.retroItem.create({ data: { sprint, kind: item.kind, text: item.text, evidence: JSON.stringify(item.evidence), dest: item.dest, source: item.source ?? 'ledger' } }));
    const [, ...created] = await this.db.$transaction([this.db.retroItem.deleteMany({ where: { sprint, status: 'open', source: { in: sources } } }), ...creates]);
    return created as Array<Awaited<typeof creates[number]>>;
  }

  /** A line DOCK proposes itself: added once by its text, its evidence refreshed while it is still open. */
  async upsertRetroSuggestion(sprint: string, item: { kind: string; text: string; evidence: string[]; dest: string }) {
    const existing = await this.db.retroItem.findFirst({ where: { sprint, dest: item.dest, text: item.text } });
    if (!existing) return this.db.retroItem.create({ data: { sprint, kind: item.kind, text: item.text, evidence: JSON.stringify(item.evidence), dest: item.dest } });
    if (existing.status !== 'open' || existing.evidence === JSON.stringify(item.evidence)) return existing;
    return this.db.retroItem.update({ where: { id: existing.id }, data: { evidence: JSON.stringify(item.evidence) } });
  }

  updateRetroItem(id: string, data: { status?: string; text?: string; sessionId?: string | null }) {
    return this.db.retroItem.update({ where: { id }, data });
  }

  /** The sessions on the machine that moved since `since`, with their first owner message and their newest message id. */
  async getJudgeCandidates(machine: string, since: Date, take = 300) {
    const sessions = await this.db.chatSession.findMany({
      where: { machine, lastMessageAt: { gte: since } }, orderBy: { lastMessageAt: 'desc' }, take,
      select: { id: true, title: true, ticketKey: true, status: true, origin: true, startedAt: true, lastMessageAt: true },
    });
    const ids = sessions.map((session) => session.id);
    if (!ids.length) return [];
    const [newest, firsts] = await Promise.all([
      this.db.chatMessage.groupBy({ by: ['sessionId'], where: { sessionId: { in: ids }, state: { not: 'draft' } }, _max: { id: true } }),
      this.db.chatMessage.groupBy({ by: ['sessionId'], where: { sessionId: { in: ids }, role: 'user' }, _min: { id: true } }),
    ]);
    const firstIds = firsts.map((row) => row._min.id).filter((id): id is number => id !== null);
    const texts = new Map((firstIds.length ? await this.db.chatMessage.findMany({ where: { id: { in: firstIds } }, select: { sessionId: true, text: true } }) : []).map((row) => [row.sessionId, row.text]));
    const last = new Map(newest.map((row) => [row.sessionId, row._max.id ?? null]));
    return sessions.map((session) => ({ ...session, firstText: texts.get(session.id) ?? null, lastMessageId: last.get(session.id) ?? null }));
  }

  /** The session's messages after `afterId`, oldest first, drafts left out. */
  getJudgeMessages(sessionId: string, afterId: number | null, take = 2000) {
    return this.db.chatMessage.findMany({
      where: { sessionId, state: { not: 'draft' }, ...(afterId !== null ? { id: { gt: afterId } } : {}) },
      orderBy: { id: 'asc' }, take, select: { id: true, role: true, text: true, at: true },
    });
  }

  /** The tool steps of the session's turns, oldest first. */
  getJudgeActivity(sessionId: string, take = 3000) {
    return this.db.chatActivity.findMany({
      where: { sessionId, kind: { in: ['tool', 'agent', 'skill'] } }, orderBy: { seq: 'asc' }, take,
      select: { name: true, label: true, summary: true, detail: true, status: true, agent: true, startedAt: true, kind: true },
    });
  }

  /** Sessions on the machine with a turn running or waiting, Judge's own sessions left out. */
  async countBusyChatSessions(machine: string, exceptTitlePrefix: string) {
    const [row] = await this.db.$queryRaw<Array<{ total: number | bigint }>>(Prisma.sql`
      SELECT COUNT(DISTINCT s."id") AS "total" FROM "ChatSession" s JOIN "ChatMessage" m ON m."sessionId" = s."id"
      WHERE s."machine" = ${machine} AND s."source" = 'dock' AND m."state" IN ('taken', 'queued') AND s."title" NOT LIKE ${`${exceptTitlePrefix}%`}`);
    return Number(row?.total ?? 0);
  }

  /** Auto reviews still at work: deciding, starting, or running with a turn taken or queued. A run whose session went quiet without a verdict does not count. */
  async countRunningAutoReviews() {
    const [row] = await this.db.$queryRaw<Array<{ total: number | bigint }>>(Prisma.sql`
      SELECT COUNT(*) AS "total" FROM "AutoReview" a
      WHERE a."status" = 'deciding' OR (a."status" = 'running' AND (a."sessionId" IS NULL OR EXISTS (
        SELECT 1 FROM "ChatMessage" m WHERE m."sessionId" = a."sessionId" AND m."state" IN ('taken', 'queued'))))`);
    return Number(row?.total ?? 0);
  }

  getJudgeSession(sessionId: string) {
    return this.db.judgeSession.findUnique({ where: { sessionId } });
  }

  getJudgeSessions(where: { sessionIds?: string[]; statuses?: string[]; days?: string[] } = {}) {
    return this.db.judgeSession.findMany({
      where: {
        ...(where.sessionIds ? { sessionId: { in: where.sessionIds } } : {}),
        ...(where.statuses ? { status: { in: where.statuses } } : {}),
        ...(where.days ? { day: { in: where.days } } : {}),
      },
      orderBy: { updatedAt: 'asc' },
    });
  }

  upsertJudgeSession(sessionId: string, data: { day: string; status: string; error?: string | null }) {
    return this.db.judgeSession.upsert({ where: { sessionId }, create: { sessionId, ...data }, update: data });
  }

  /** Drops queue rows that never ran; a row that ran or was judged is left alone. */
  deleteJudgeSessions(sessionIds: string[]) {
    return this.db.judgeSession.deleteMany({ where: { sessionId: { in: sessionIds }, status: 'pending', judgedAt: null, judgedUntilMessageId: null } });
  }

  updateJudgeSession(sessionId: string, data: {
    day?: string; status?: string; judgedUntilMessageId?: number | null; runUntilMessageId?: number | null; judgeChatId?: string | null; grade?: string | null;
    ownerWaitMinutes?: number; attempts?: number; startedAt?: Date | null; judgedAt?: Date | null; error?: string | null;
  }) {
    return this.db.judgeSession.update({ where: { sessionId }, data });
  }

  /** Stores one Judge run: its findings and the session's new state, together. */
  async saveJudgeRun(sessionId: string, findings: Array<{ day: string; messageId: number | null; threadUrl: string | null; cause: string; text: string; quote: string; shouldHave: string; judgeCall: string }>, data: { judgedUntilMessageId: number | null; ownerWaitMinutes: number; judgedAt: Date }) {
    await this.db.$transaction([
      ...findings.map((finding) => this.db.judgeFinding.create({ data: { sessionId, ...finding } })),
      this.db.judgeSession.update({ where: { sessionId }, data: { ...data, status: 'judged', runUntilMessageId: null, judgeChatId: null, attempts: 0, error: null } }),
    ]);
  }

  getJudgeFindings(where: { sessionIds?: string[]; days?: string[] }) {
    return this.db.judgeFinding.findMany({
      where: { ...(where.sessionIds ? { sessionId: { in: where.sessionIds } } : {}), ...(where.days ? { day: { in: where.days } } : {}) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  getJudgeFinding(id: string) {
    return this.db.judgeFinding.findUnique({ where: { id } });
  }

  updateJudgeFinding(id: string, data: { ownerCall: string | null; note?: string | null }) {
    return this.db.judgeFinding.update({ where: { id }, data });
  }

  /** Before judging a session again from the start: its findings go, except the ones the owner called not a mistake. */
  deleteJudgeFindings(sessionId: string) {
    return this.db.judgeFinding.deleteMany({ where: { sessionId, OR: [{ ownerCall: null }, { ownerCall: { not: 'not' } }] } });
  }

  /** The negative examples: the newest findings the owner called not a mistake. */
  getJudgeExamples(take: number) {
    return this.db.judgeFinding.findMany({ where: { ownerCall: 'not' }, orderBy: { createdAt: 'desc' }, take });
  }

  getJudgeDays(days: string[]) {
    return this.db.judgeDay.findMany({ where: { day: { in: days } } });
  }

  upsertJudgeDay(day: string, data: { confirmedAt: Date | null; note: string | null }) {
    return this.db.judgeDay.upsert({ where: { day }, create: { day, ...data }, update: data });
  }

  /** A lesson source, kept once per ref: null when the ref is in the queue already. */
  async addLessonSource(input: { kind: string; ref: string; sessionId?: string | null; messageId?: number | null; sprint?: string | null; ticketKey?: string | null; text: string; cause: string; shouldHave?: string; targetKind?: string | null; targetName?: string | null; lesson?: string | null; lessonTextId?: string | null }) {
    if (await this.db.lessonSource.findUnique({ where: { ref: input.ref }, select: { id: true } })) return null;
    return this.db.lessonSource.create({ data: { ...input, shouldHave: input.shouldHave ?? '' } }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
      throw error;
    });
  }

  getLessonSources(where: { statuses?: string[]; lessonIds?: string[] } = {}) {
    return this.db.lessonSource.findMany({
      where: { ...(where.statuses ? { status: { in: where.statuses } } : {}), ...(where.lessonIds ? { lessonId: { in: where.lessonIds } } : {}) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  updateLessonSource(id: string, data: { status?: string; lessonId?: string | null; error?: string | null; processedAt?: Date | null }) {
    return this.db.lessonSource.update({ where: { id }, data });
  }

  getLessons(where: { statuses?: string[] } = {}) {
    return this.db.lesson.findMany({ where: where.statuses ? { status: { in: where.statuses } } : {}, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }

  getLesson(id: string) {
    return this.db.lesson.findUnique({ where: { id } });
  }

  createLesson(data: Prisma.LessonCreateInput) {
    return this.db.lesson.create({ data });
  }

  updateLesson(id: string, data: Prisma.LessonUpdateInput) {
    return this.db.lesson.update({ where: { id }, data });
  }

  /** The ticket's chat sessions, so their activity can join the run's log. */
  private async ticketSessionIds(ticketKey: string): Promise<string[]> {
    const sessions = await this.db.chatSession.findMany({ where: { ticketKey }, select: { id: true } });
    return sessions.map((session) => session.id);
  }

  /** Commits, pushes and pull request commands the ticket's sessions ran, newest first. */
  async getTicketGitActivity(ticketKey: string, take = 200) {
    const ids = await this.ticketSessionIds(ticketKey);
    if (ids.length === 0) return [];
    const rows = await this.db.chatActivity.findMany({
      where: { sessionId: { in: ids }, kind: 'tool', name: 'Bash', OR: ['git commit', 'git push', 'gh pr create', 'gh pr edit', 'gh pr ready', 'gh pr merge'].map((command) => ({ label: { contains: command } })) },
      orderBy: { startedAt: 'desc' },
      take,
      select: { agent: true, label: true, summary: true, startedAt: true },
    });
    return rows;
  }

  /** What the ticket's sessions did in a window: the raw layer behind one row of the Thinking column. */
  async getTicketActivityWindow(ticketKey: string, from: Date, to: Date, take = 60) {
    const ids = await this.ticketSessionIds(ticketKey);
    if (ids.length === 0) return [];
    return this.db.chatActivity.findMany({
      where: { sessionId: { in: ids }, startedAt: { gte: from, lte: to }, kind: { in: ['tool', 'agent', 'note', 'skill'] } },
      orderBy: { startedAt: 'asc' },
      take,
      select: { kind: true, agent: true, name: true, label: true, summary: true, startedAt: true },
    });
  }

  async addOrchestratorToolEvents(
    ticketKey: string,
    events: Array<{ kind: string; agentId: string; agentType: string | null; name: string; detail: string | null; at: Date }>,
    keep: number,
  ) {
    if (events.length === 0) return;
    await this.db.orchestratorToolEvent.createMany({ data: events.map((event) => ({ ticketKey, ...event })) });
    const oldestKept = await this.db.orchestratorToolEvent.findFirst({
      where: { ticketKey, kind: 'tool' }, orderBy: { id: 'desc' }, skip: keep - 1, select: { id: true },
    });
    if (oldestKept) {
      await this.db.orchestratorToolEvent.deleteMany({ where: { ticketKey, kind: 'tool', id: { lt: oldestKept.id } } });
    }
  }

  getIngestTokens() {
    return this.db.ingestToken.findMany({ where: { revokedAt: null }, orderBy: { createdAt: 'asc' } });
  }

  countIngestTokens() {
    return this.db.ingestToken.count({ where: { revokedAt: null } });
  }

  createIngestToken(data: { name: string; prefix: string; tokenHash: string; machine: string }) {
    return this.db.ingestToken.create({ data });
  }

  findIngestToken(tokenHash: string) {
    return this.db.ingestToken.findFirst({ where: { tokenHash, revokedAt: null } });
  }

  touchIngestToken(id: string, lastUsedAt: Date) {
    return this.db.ingestToken.update({ where: { id }, data: { lastUsedAt } });
  }

  revokeIngestToken(id: string) {
    return this.db.ingestToken.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  getChatSessions(source: string | null, take: number, machine: string | null = null) {
    return this.db.chatSession.findMany({
      where: { ...(source ? { source } : {}), ...(machine ? { machine } : {}) }, orderBy: [{ lastMessageAt: 'desc' }, { id: 'asc' }], take,
    });
  }

  getChatSession(id: string) {
    return this.db.chatSession.findUnique({ where: { id } });
  }

  getChatSessionsOnMachine(machine: string) {
    return this.db.chatSession.findMany({ where: { machine }, select: { id: true, source: true }, orderBy: { id: 'asc' } });
  }

  /** What removing every session of a machine would take with it, attachment files included. */
  async countChatRowsOnMachine(machine: string) {
    const onMachine = Prisma.sql`"sessionId" IN (SELECT "id" FROM "ChatSession" WHERE "machine" = ${machine})`;
    const count = async (table: string) => {
      const [row] = await this.db.$queryRaw<Array<{ total: number | bigint }>>(Prisma.sql`SELECT COUNT(*) AS "total" FROM ${Prisma.raw(`"${table}"`)} WHERE ${onMachine}`);
      return Number(row?.total ?? 0);
    };
    const [files] = await this.db.$queryRaw<Array<{ total: number | bigint; bytes: number | bigint | null }>>(Prisma.sql`
      SELECT COUNT(*) AS "total", SUM("size") AS "bytes" FROM "ChatAttachment" WHERE "state" <> 'deleted' AND ${onMachine}`);
    return {
      messages: await count('ChatMessage'),
      activity: await count('ChatActivity'),
      interactions: await count('ChatInteraction'),
      attachments: Number(files?.total ?? 0),
      attachmentBytes: Number(files?.bytes ?? 0),
    };
  }

  getChatSessionsByIds(ids: string[]) {
    return this.db.chatSession.findMany({ where: { id: { in: ids } } });
  }

  getAutoReviews(take: number) {
    return this.db.autoReview.findMany({ orderBy: { startedAt: 'desc' }, take });
  }

  getTicketAutoReviews(ticketKey: string) {
    return this.db.autoReview.findMany({ where: { ticketKey }, orderBy: { startedAt: 'asc' } });
  }

  getLatestAutoReview(prUrl: string) {
    return this.db.autoReview.findFirst({ where: { prUrl }, orderBy: { startedAt: 'desc' } });
  }

  getRunningAutoReview(ticketKey: string) {
    return this.db.autoReview.findFirst({ where: { ticketKey, status: 'running' }, orderBy: { startedAt: 'desc' } });
  }

  /** Auto reviews still running that started before the cutoff, oldest first. */
  getRunningAutoReviewsBefore(before: Date) {
    return this.db.autoReview.findMany({ where: { status: 'running', startedAt: { lt: before } }, orderBy: { startedAt: 'asc' } });
  }

  /** Auto reviews that started since the cutoff and ran in a session, newest first. */
  getAutoReviewsWithSessionSince(since: Date) {
    return this.db.autoReview.findMany({ where: { startedAt: { gte: since }, sessionId: { not: null } }, orderBy: { startedAt: 'desc' }, take: 200 });
  }

  getAutoReview(id: string) {
    return this.db.autoReview.findUnique({ where: { id } });
  }

  getDueAutoReviewPosts(now: Date) {
    return this.db.autoReview.findMany({ where: { postStatus: 'pending', postAt: { lte: now } }, orderBy: { postAt: 'asc' }, take: 20 });
  }

  createAutoReview(data: { prUrl: string; headSha: string; ticketKey: string; threadUrl: string; startedAt: Date; round?: number }) {
    return this.db.autoReview.create({ data });
  }

  updateAutoReview(id: string, data: {
    sessionId?: string | null; status?: string; detail?: string | null; finishedAt?: Date | null; startedAt?: Date; round?: number; retries?: number | null;
    postStatus?: string | null; postAt?: Date | null; postText?: string | null; postMessageId?: string | null; postDetail?: string | null; postImages?: string | null;
  }) {
    return this.db.autoReview.update({ where: { id }, data });
  }

  /** Changes an auto review post only while it is still pending, and with `detail` only while its detail is that; false when another change got there first. */
  async updatePendingAutoReview(id: string, data: { postStatus?: string | null; postAt?: Date | null; postText?: string | null; postDetail?: string | null; postImages?: string | null }, detail?: string) {
    return (await this.db.autoReview.updateMany({ where: { id, postStatus: 'pending', ...(detail ? { postDetail: detail } : {}) }, data })).count > 0;
  }

  createReviewRound(data: { threadId: string; ticketKey: string; threadUrl: string; prUrls: string; messageIds: string; findings?: string; lastMessageId: string; lastMessageAt: Date }) {
    return this.db.reviewRound.create({ data });
  }

  updateReviewRound(id: string, data: {
    sessionId?: string | null; opened?: boolean; status?: string; attempts?: number; resumes?: number | null;
    valid?: number | null; invalid?: number | null; pushed?: boolean | null; detail?: string | null; reportedAt?: Date | null; mode?: string | null;
    replyStatus?: string | null; replyAt?: Date | null; replyText?: string | null; replyMessageId?: string | null; replyDetail?: string | null; replyImages?: string | null;
  }) {
    return this.db.reviewRound.update({ where: { id }, data });
  }

  /** Changes a round's reply only while it is still pending; false when another change got there first. */
  async updatePendingReviewReply(id: string, data: { replyStatus?: string | null; replyAt?: Date | null; replyText?: string | null; replyMessageId?: string | null; replyDetail?: string | null; replyImages?: string | null }) {
    return (await this.db.reviewRound.updateMany({ where: { id, replyStatus: 'pending' }, data })).count > 0;
  }

  /** The rounds of a thread with a reply scheduled or sent. */
  getThreadReplies(threadId: string) {
    return this.db.reviewRound.findMany({ where: { threadId, replyStatus: { in: ['pending', 'sending', 'sent'] } } });
  }

  getDueReviewReplies(now: Date) {
    return this.db.reviewRound.findMany({ where: { replyStatus: 'pending', replyAt: { lte: now } }, orderBy: { replyAt: 'asc' }, take: 20 });
  }

  /** Replies waiting for GitHub whose next try has come, and replies that failed on the head before the retry existed, reported since `since`. */
  getWaitingGithubReplies(now: Date, since: Date) {
    return this.db.reviewRound.findMany({
      where: {
        OR: [
          { replyStatus: WAITING_GITHUB, replyAt: { lte: now } },
          { replyStatus: 'failed', replyDetail: GITHUB_HEAD_DETAIL, reportedAt: { gte: since } },
        ],
      },
      orderBy: { reportedAt: 'asc' },
      take: 20,
    });
  }

  /** 1 for the first round of a thread, one more for each round created after it. */
  reviewRoundNumber(threadId: string, createdAt: Date) {
    return this.db.reviewRound.count({ where: { threadId, createdAt: { lte: createdAt } } });
  }

  /** Sessions owing a result: `sending` and `sent` rounds, and rounds expired in the last 24 h whose late marker may still arrive. */
  async pendingReviewSessions() {
    const day = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const rows = await this.db.reviewRound.findMany({
      where: {
        sessionId: { not: null },
        OR: [{ status: { in: ['sending', 'sent'] } }, { status: 'failed', detail: { in: [EXPIRED_DETAIL, NO_MARKER_DETAIL] }, createdAt: { gte: day } }],
      },
      select: { sessionId: true },
    });
    return rows.map((row) => row.sessionId as string);
  }

  getReviewRound(id: string) {
    return this.db.reviewRound.findUnique({ where: { id } });
  }

  /** The newest round of each thread, by its last finding message. */
  async latestRoundsByThread(threadIds: string[]) {
    const latest = new Map<string, ReviewRound>();
    if (threadIds.length === 0) return latest;
    const rows = await this.db.reviewRound.findMany({ where: { threadId: { in: threadIds } }, orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }] });
    for (const row of rows) if (!latest.has(row.threadId)) latest.set(row.threadId, row);
    return latest;
  }

  /** The newest round of each session. */
  async roundsForSessions(sessionIds: string[]) {
    const latest = new Map<string, ReviewRound>();
    if (sessionIds.length === 0) return latest;
    const rows = await this.db.reviewRound.findMany({ where: { sessionId: { in: sessionIds } }, orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }] });
    for (const row of rows) if (row.sessionId && !latest.has(row.sessionId)) latest.set(row.sessionId, row);
    return latest;
  }

  /** Every round of a ticket, newest first. */
  roundsForTicket(ticketKey: string) {
    return this.db.reviewRound.findMany({ where: { ticketKey }, orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }] });
  }

  /** The round a session still owes a result for, newest first. */
  getSentRoundForSession(sessionId: string) {
    return this.db.reviewRound.findFirst({ where: { sessionId, status: 'sent' }, orderBy: { lastMessageAt: 'desc' } });
  }

  /** The oldest round a session was sent and has not reported: the one its turns work through first. */
  getOldestSentRoundForSession(sessionId: string) {
    return this.db.reviewRound.findFirst({ where: { sessionId, status: 'sent' }, orderBy: { createdAt: 'asc' } });
  }

  /** Failed rounds with attempts left, and rounds left in `sending` with no session for over a minute (a crash between create and send). */
  getRoundsToSend(maxAttempts: number) {
    return this.db.reviewRound.findMany({
      where: { OR: [{ status: 'failed', attempts: { lt: maxAttempts } }, { status: 'sending', sessionId: null, createdAt: { lt: new Date(Date.now() - 60_000) } }] },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Marks `sending` and `sent` rounds created before the cutoff as failed with attempts at the cap, so they are not retried. */
  async expireSentRounds(before: Date, maxAttempts: number, detail: string) {
    const stale = await this.db.reviewRound.findMany({ where: { status: { in: ['sending', 'sent'] }, createdAt: { lt: before } } });
    if (stale.length === 0) return stale;
    await this.db.reviewRound.updateMany({ where: { id: { in: stale.map((row) => row.id) } }, data: { status: 'failed', attempts: maxAttempts, detail } });
    return stale;
  }

  /** Reported rounds, and failed rounds that ran out of attempts, from the last 14 days that no newer round on the same thread has replaced. */
  async openReviewRounds(maxAttempts: number) {
    const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const rows = await this.db.reviewRound.findMany({
      where: {
        AND: [
          { OR: [{ status: 'reported' }, { status: 'failed', attempts: { gte: maxAttempts } }] },
          { OR: [{ lastMessageAt: { gte: since } }, { reportedAt: { gte: since } }] },
        ],
      },
      orderBy: { lastMessageAt: 'desc' },
    });
    const latest = await this.latestRoundsByThread([...new Set(rows.map((row) => row.threadId))]);
    return rows.filter((row) => latest.get(row.threadId)?.id === row.id);
  }

  getChatSessionTitles(prefix: string) {
    return this.db.chatSession.findMany({ where: { title: { startsWith: prefix } }, select: { title: true } }).then((rows) => rows.map((row) => row.title));
  }

  getTicketClaudeSessionIds(ticketKey: string) {
    return this.db.chatSession.findMany({ where: { ticketKey, claudeSessionId: { not: null } }, select: { claudeSessionId: true }, orderBy: { startedAt: 'asc' } })
      .then((rows) => rows.flatMap((row) => (row.claudeSessionId ? [row.claudeSessionId] : [])));
  }

  getChatSessionsWithTicket(source: string, since: Date) {
    return this.db.chatSession.findMany({ where: { source, ticketKey: { not: null }, lastMessageAt: { gte: since } } });
  }

  getStaleChatSessions(before: Date) {
    return this.db.chatSession.findMany({ where: { status: 'running', lastDeltaAt: { lt: before } }, select: { id: true } });
  }

  createChatSession(data: {
    id: string; source: string; machine?: string; title: string; ticketKey: string | null; forkFrom?: string | null;
    messageCount?: number; startedAt: Date; lastMessageAt: Date; origin?: 'cron' | 'manual'; options?: string | null; account?: string | null; mode?: string;
  }) {
    return this.db.chatSession.create({ data });
  }

  updateChatSession(id: string, data: {
    title?: string;
    ticketKey?: string | null;
    claudeSessionId?: string;
    status?: string;
    statusDetail?: string | null;
    messageCount?: number;
    startedAt?: Date;
    lastMessageAt?: Date;
    lastDeltaAt?: Date;
    options?: string | null;
  }) {
    return this.db.chatSession.update({ where: { id }, data });
  }

  async deleteChatSession(id: string) {
    const [, , , sessions] = await this.db.$transaction([
      this.db.chatMessage.deleteMany({ where: { sessionId: id } }),
      this.db.chatActivity.deleteMany({ where: { sessionId: id } }),
      this.db.chatInteraction.deleteMany({ where: { sessionId: id } }),
      this.db.chatSession.deleteMany({ where: { id } }),
    ]);
    return sessions.count > 0;
  }

  deleteChatMessages(sessionId: string) {
    return this.db.chatMessage.deleteMany({ where: { sessionId } });
  }

  createChatMessage(data: { sessionId: string; role: string; text: string; state: string; at: Date; options?: string | null; cronSlot?: boolean }) {
    return this.db.chatMessage.create({ data });
  }

  deleteChatMessage(id: number) {
    return this.db.chatMessage.deleteMany({ where: { id } });
  }

  async deleteChatDraft(id: number) {
    const deleted = await this.db.chatMessage.deleteMany({ where: { id, state: 'draft' } });
    return deleted.count === 1;
  }

  /** Appends messages, drops the oldest beyond `keep` and returns how many the session has now. */
  async addChatMessages(sessionId: string, messages: Array<{ role: string; text: string; at: Date }>, keep: number) {
    if (messages.length > 0) {
      await this.db.chatMessage.createMany({ data: messages.map((message) => ({ sessionId, ...message })) });
    }
    return this.trimChatMessages(sessionId, keep);
  }

  async trimChatMessages(sessionId: string, keep: number) {
    const oldestKept = await this.db.chatMessage.findFirst({
      where: { sessionId }, orderBy: { id: 'desc' }, skip: keep - 1, select: { id: true },
    });
    if (oldestKept) {
      await this.db.chatMessage.deleteMany({ where: { sessionId, id: { lt: oldestKept.id } } });
      await this.deleteChatActivityBefore(sessionId, oldestKept.id);
    }
    return this.db.chatMessage.count({ where: { sessionId } });
  }

  countChatActivity(sessionId: string, turnId: number) {
    return this.db.chatActivity.count({ where: { sessionId, turnId } });
  }

  deleteChatActivityBefore(sessionId: string, turnId: number) {
    return this.db.chatActivity.deleteMany({ where: { sessionId, turnId: { lt: turnId } } });
  }

  upsertChatActivity(sessionId: string, turnId: number, events: ChatActivityInput[], maxRows: number, droppedId: string, at: Date) {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "ChatSession" SET "id" = "id" WHERE "id" = ${sessionId}`;
      let seq = (await tx.chatActivity.aggregate({ where: { sessionId }, _max: { seq: true } }))._max.seq ?? 0;
      const known = new Map((await tx.chatActivity.findMany({
        where: { sessionId, turnId, eventId: { in: events.map((event) => event.eventId) } },
      })).map((row) => [row.eventId, row]));
      let used = await tx.chatActivity.count({ where: { sessionId, turnId, eventId: { not: droppedId } } });
      let accepted = 0;
      let dropped = 0;
      let noSpare = false;
      for (const event of events) {
        const row = known.get(event.eventId);
        if (!row) {
          if (used >= maxRows && event.kind !== 'agent') {
            const spare = noSpare ? null : await tx.chatActivity.findFirst({
              where: {
                sessionId, turnId, status: { not: 'running' }, eventId: { not: droppedId },
                OR: [{ kind: 'hook' }, { kind: 'note', name: { notIn: ['dropped', 'subagent'] } }],
              },
              orderBy: { id: 'asc' },
              select: { id: true, eventId: true },
            });
            dropped += 1;
            if (!spare) {
              noSpare = true;
              continue;
            }
            await tx.chatActivity.delete({ where: { id: spare.id } });
            known.delete(spare.eventId);
            used -= 1;
          }
          used += 1;
          seq += 1;
          known.set(event.eventId, await tx.chatActivity.create({ data: { sessionId, turnId, ...event, seq } }));
          noSpare = false;
        } else if (row.status !== 'running' && event.status === 'running') {
          accepted += 1;
          continue;
        } else {
          const next = {
            status: event.status,
            endedAt: event.endedAt ?? row.endedAt,
            label: event.label,
            summary: event.summary,
            detail: event.detail ?? row.detail,
          };
          const changed = next.status !== row.status || next.label !== row.label || next.summary !== row.summary
            || next.detail !== row.detail || next.endedAt?.getTime() !== row.endedAt?.getTime();
          if (changed) {
            seq += 1;
            known.set(event.eventId, await tx.chatActivity.update({ where: { id: row.id }, data: { ...next, seq } }));
            noSpare = false;
          }
        }
        accepted += 1;
      }
      if (dropped > 0) {
        const before = known.get(droppedId) ?? await tx.chatActivity.findUnique({
          where: { sessionId_turnId_eventId: { sessionId, turnId, eventId: droppedId } },
        });
        const total = Number(before?.summary ?? 0) + dropped;
        const data = { label: `${total} steps not shown`, summary: String(total), status: 'ok', endedAt: at };
        seq += 1;
        if (before) await tx.chatActivity.update({ where: { id: before.id }, data: { ...data, seq } });
        else {
          await tx.chatActivity.create({
            data: { sessionId, turnId, eventId: droppedId, kind: 'note', agent: 'main', name: 'dropped', startedAt: at, ...data, seq },
          });
        }
      }
      return { accepted, dropped, seq };
    });
  }

  async getChatActivity(
    sessionId: string,
    filter: { afterSeq?: number | null; fromTurnId?: number | null; beforeTurnId?: number | null },
    take: number,
  ) {
    const turnId = {
      ...(filter.fromTurnId != null ? { gte: filter.fromTurnId } : {}),
      ...(filter.beforeTurnId != null ? { lt: filter.beforeTurnId } : {}),
    };
    const rows = await this.db.chatActivity.findMany({
      where: { sessionId, ...(filter.afterSeq != null ? { seq: { gt: filter.afterSeq } } : {}), turnId },
      select: {
        id: true, sessionId: true, turnId: true, eventId: true, parentId: true, kind: true, agent: true, name: true,
        label: true, summary: true, status: true, seq: true, startedAt: true, endedAt: true,
      },
      orderBy: [{ seq: 'asc' }, { id: 'asc' }],
      take,
    });
    const withDetail = new Set((await this.db.chatActivity.findMany({
      where: { id: { in: rows.map((row) => row.id) }, detail: { not: null } }, select: { id: true },
    })).map((row) => row.id));
    return rows.map((row) => ({ ...row, hasDetail: withDetail.has(row.id) }));
  }

  async getChatActivityDetail(sessionId: string, id: number) {
    return (await this.db.chatActivity.findFirst({ where: { id, sessionId }, select: { detail: true } }))?.detail ?? null;
  }

  closeRunningChatActivity(sessionId: string, turnId: number | null, status: string, endedAt: Date) {
    return this.db.$transaction(async (tx) => {
      const running = await tx.chatActivity.findMany({
        where: { sessionId, status: 'running', ...(turnId === null ? {} : { turnId }) }, select: { id: true },
      });
      if (running.length === 0) return 0;
      let seq = (await tx.chatActivity.aggregate({ where: { sessionId }, _max: { seq: true } }))._max.seq ?? 0;
      for (const row of running) {
        seq += 1;
        await tx.chatActivity.update({ where: { id: row.id }, data: { status, endedAt, seq } });
      }
      return running.length;
    });
  }

  async pruneChatActivity({ detailBefore, rowsBefore, maxRows }: { detailBefore: Date; rowsBefore: Date; maxRows: number }) {
    const cutDetail = await this.db.chatActivity.updateMany({
      where: { startedAt: { lt: detailBefore }, detail: { not: null } }, data: { detail: null },
    });
    const old = await this.db.chatActivity.deleteMany({ where: { startedAt: { lt: rowsBefore } } });
    let evicted = 0;
    for (;;) {
      const perMachine = await this.db.$queryRaw<Array<{ machine: string; rows: number | bigint }>>(Prisma.sql`
        SELECT COALESCE(s."machine", '') AS "machine", COUNT(*) AS "rows" FROM "ChatActivity" a
        LEFT JOIN "ChatSession" s ON s."id" = a."sessionId" GROUP BY COALESCE(s."machine", '')`);
      const counts = perMachine.map((row) => ({ machine: row.machine, rows: Number(row.rows) })).sort((a, b) => b.rows - a.rows);
      const excess = counts.reduce((sum, row) => sum + row.rows, 0) - maxRows;
      if (excess <= 0) break;
      const tied = counts.filter((row) => row.rows === counts[0].rows).length;
      const gap = counts[0].rows - (counts.find((row) => row.rows < counts[0].rows)?.rows ?? 0);
      const remove = Math.min(Math.ceil(excess / tied), gap);
      const removed = await this.db.$executeRaw(Prisma.sql`
        DELETE FROM "ChatActivity" WHERE "id" IN (
          SELECT a."id" FROM "ChatActivity" a LEFT JOIN "ChatSession" s ON s."id" = a."sessionId"
          WHERE COALESCE(s."machine", '') = ${counts[0].machine} ORDER BY a."id" ASC LIMIT ${remove})`);
      if (removed === 0) break;
      evicted += removed;
    }
    return { detailCleared: cutDetail.count, expired: old.count, evicted };
  }

  getChatMessage(id: number) {
    return this.db.chatMessage.findUnique({ where: { id } });
  }

  /** Ascending id. Without `afterId` the newest `take` (older than `beforeId` when given) are returned. */
  async getChatMessages(sessionId: string, cursor: { afterId?: number | null; beforeId?: number | null }, take: number) {
    const id = {
      ...(cursor.afterId != null ? { gt: cursor.afterId } : {}),
      ...(cursor.beforeId != null ? { lt: cursor.beforeId } : {}),
    };
    if (cursor.afterId != null) {
      return this.db.chatMessage.findMany({ where: { sessionId, id, state: { not: 'draft' } }, orderBy: { id: 'asc' }, take });
    }
    const newest = await this.db.chatMessage.findMany({ where: { sessionId, id, state: { not: 'draft' } }, orderBy: { id: 'desc' }, take });
    return newest.reverse();
  }

  countChatMessagesInState(sessionId: string, states: string[], since?: Date) {
    return this.db.chatMessage.count({ where: { sessionId, state: { in: states }, ...(since ? { at: { gte: since } } : {}) } });
  }

  async getQueuedChatMessages(machine: string, take: number) {
    const rows = await this.db.$queryRaw<Array<{ id: number | bigint; sessionId: string; text: string; options: string | null; origin: string; cronSlot: number | bigint | boolean }>>(Prisma.sql`
      SELECT m."id", m."sessionId", m."text", m."options", s."origin", m."cronSlot" FROM "ChatMessage" m
      JOIN "ChatSession" s ON s."id" = m."sessionId"
      WHERE m."state" = 'queued' AND m."role" = 'user' AND s."source" = 'dock' AND s."machine" = ${machine}
      ORDER BY m."id" ASC LIMIT ${take}`);
    return rows.map((row) => ({ id: Number(row.id), sessionId: row.sessionId, text: row.text, options: row.options, origin: row.origin, cronSlot: Boolean(Number(row.cronSlot)) }));
  }

  /**
   * Cron sessions on a machine with a running turn (busy), and those with a user message queued and no running turn (waiting).
   * Only messages that take a cron slot count: an owner reply or a review waits for Turns at once instead.
   */
  async countCronSlots(machine: string): Promise<{ busy: number; waiting: number }> {
    const [row] = await this.db.$queryRaw<Array<{ busy: number | bigint; waiting: number | bigint }>>(Prisma.sql`
      SELECT
        COUNT(DISTINCT CASE WHEN m."state" = 'taken' THEN s."id" END) AS "busy",
        COUNT(DISTINCT CASE WHEN m."state" = 'queued' AND m."role" = 'user'
          AND NOT EXISTS (SELECT 1 FROM "ChatMessage" t WHERE t."sessionId" = s."id" AND t."state" = 'taken') THEN s."id" END) AS "waiting"
      FROM "ChatSession" s JOIN "ChatMessage" m ON m."sessionId" = s."id"
      WHERE s."origin" = 'cron' AND s."source" = 'dock' AND s."machine" = ${machine} AND m."state" IN ('taken', 'queued') AND m."cronSlot" = 1`);
    return { busy: Number(row?.busy ?? 0), waiting: Number(row?.waiting ?? 0) };
  }

  /**
   * Ticket keys whose latest cron Task session, opened after `since`, ended without a reply and has nothing queued or running.
   * QA, Review and Scout sessions are opened with origin cron too, but a stopped one of those is no failed build start (30 Nov:
   * four QA sessions stopped before their first reply moved four UAT MERGED tickets back to To Do).
   */
  async getDeadCronStartKeys(since: Date): Promise<string[]> {
    const rows = await this.db.$queryRaw<Array<{ ticketKey: string }>>(Prisma.sql`
      SELECT s."ticketKey" AS "ticketKey"
      FROM "ChatSession" s
      WHERE s."origin" = 'cron' AND s."source" = 'dock' AND s."ticketKey" IS NOT NULL AND s."status" = 'idle' AND s."startedAt" >= ${since}
        AND s."title" LIKE 'Task-%'
        AND s."startedAt" = (SELECT MAX(x."startedAt") FROM "ChatSession" x WHERE x."origin" = 'cron' AND x."title" LIKE 'Task-%' AND x."ticketKey" = s."ticketKey")
        AND EXISTS (SELECT 1 FROM "ChatMessage" m WHERE m."sessionId" = s."id" AND m."role" = 'user')
        AND NOT EXISTS (SELECT 1 FROM "ChatMessage" m WHERE m."sessionId" = s."id" AND (m."role" <> 'user' OR m."state" IN ('queued', 'taken')))`);
    return rows.map((row) => row.ticketKey);
  }

  /**
   * For each of the given tickets that has a cron session: the newest one, and whether another session of the ticket
   * (a manual DOCK chat or a terminal session) is working or has spoken since that cron session last did.
   */
  async getCronSessionStates(keys: string[]): Promise<Map<string, { id: string; status: string; statusDetail: string | null; otherActive: boolean }>> {
    const rows = await this.db.chatSession.findMany({
      where: { ticketKey: { in: keys } },
      orderBy: { startedAt: 'asc' },
      select: { id: true, ticketKey: true, source: true, origin: true, status: true, statusDetail: true, lastMessageAt: true },
    });
    const states = new Map<string, { id: string; status: string; statusDetail: string | null; otherActive: boolean }>();
    for (const key of keys) {
      const mine = rows.filter((row) => row.ticketKey === key);
      const cron = mine.filter((row) => row.origin === 'cron' && row.source === 'dock').at(-1);
      if (!cron) continue;
      const otherActive = mine.some((row) => row.origin !== 'cron' && (row.status !== 'idle' || row.lastMessageAt > cron.lastMessageAt));
      states.set(key, { id: cron.id, status: cron.status, statusDetail: cron.statusDetail, otherActive });
    }
    return states;
  }

  /** The state check is part of the write, so two bridges cannot take the same message. */
  async moveChatMessage(id: number, sessionId: string, from: string, to: string, extra: { takenAt?: Date } = {}) {
    const moved = await this.db.chatMessage.updateMany({ where: { id, sessionId, state: from }, data: { state: to, ...extra } });
    return moved.count === 1;
  }

  async getChatMessageIdsInState(sessionId: string, states: string[]) {
    return (await this.db.chatMessage.findMany({ where: { sessionId, state: { in: states } }, select: { id: true }, orderBy: { id: 'asc' } }))
      .map((row) => row.id);
  }

  getSteerChatMessages(sessionId: string, afterId: number, take: number) {
    return this.db.chatMessage.findMany({
      where: { sessionId, state: 'steer', id: { gt: afterId } }, select: { id: true, text: true }, orderBy: { id: 'asc' }, take,
    });
  }

  getOpenChatMessage(sessionId: string) {
    return this.db.chatMessage.findFirst({ where: { sessionId, role: 'user', state: { in: ['queued', 'taken'] } }, orderBy: { id: 'asc' } });
  }

  getStaleChatDrafts(before: Date) {
    return this.db.chatMessage.findMany({ where: { state: 'draft', at: { lt: before } }, select: { id: true, sessionId: true } });
  }

  async getOverdueChatSessions(takenBefore: Date) {
    const rows = await this.db.chatMessage.findMany({
      where: { state: 'taken', takenAt: { lt: takenBefore } }, select: { sessionId: true }, distinct: ['sessionId'],
    });
    return rows.map((row) => ({ id: row.sessionId }));
  }

  async getQuietChatTurns(silentBefore: Date, stopBefore: Date) {
    const running = await this.db.chatSession.findMany({
      where: { status: 'running', lastDeltaAt: { lt: silentBefore } }, select: { id: true },
    });
    const silent = running.length === 0 ? [] : await this.db.chatMessage.findMany({
      where: { state: 'taken', takenAt: { not: null }, sessionId: { in: running.map((row) => row.id) } }, select: { id: true, sessionId: true },
    });
    const unstopped = await this.db.chatMessage.findMany({
      where: { state: 'taken', takenAt: { not: null }, stopRequestedAt: { lt: stopBefore } }, select: { id: true, sessionId: true },
    });
    return {
      silent: silent.map((row) => ({ sessionId: row.sessionId, turnId: row.id })),
      unstopped: unstopped.map((row) => ({ sessionId: row.sessionId, turnId: row.id })),
    };
  }

  async requestChatStop(id: number, sessionId: string, at: Date) {
    const marked = await this.db.chatMessage.updateMany({ where: { id, sessionId, state: 'taken', stopRequestedAt: null }, data: { stopRequestedAt: at } });
    return marked.count === 1;
  }

  createChatInteraction(data: ChatInteractionInput, limits: { pending: number; perTurn: number }, now: Date) {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "ChatSession" SET "id" = "id" WHERE "id" = ${data.sessionId}`;
      const known = await tx.chatInteraction.findUnique({
        where: { sessionId_turnId_requestId: { sessionId: data.sessionId, turnId: data.turnId, requestId: data.requestId } },
      });
      if (known) return { row: known, refused: null };
      await tx.chatInteraction.updateMany({
        where: { sessionId: data.sessionId, turnId: data.turnId, state: 'pending', expiresAt: { lt: now } }, data: { state: 'expired' },
      });
      const pending = await tx.chatInteraction.count({ where: { sessionId: data.sessionId, turnId: data.turnId, state: 'pending' } });
      if (pending >= limits.pending) return { row: null, refused: 'pending' as const };
      const total = await tx.chatInteraction.count({ where: { sessionId: data.sessionId, turnId: data.turnId } });
      if (total >= limits.perTurn) return { row: null, refused: 'turn' as const };
      return { row: await tx.chatInteraction.create({ data }), refused: null };
    });
  }

  getChatInteraction(id: number) {
    return this.db.chatInteraction.findUnique({ where: { id } });
  }

  async answerChatInteraction(id: number, answer: string, at: Date) {
    const answered = await this.db.chatInteraction.updateMany({
      where: { id, state: 'pending', expiresAt: { gte: at } }, data: { state: 'answered', answer, answeredAt: at },
    });
    return answered.count === 1;
  }

  expireChatInteractions(sessionId: string | null, now: Date) {
    return this.db.chatInteraction.updateMany({
      where: { ...(sessionId === null ? {} : { sessionId }), state: 'pending', expiresAt: { lt: now } }, data: { state: 'expired' },
    });
  }

  cancelChatInteractions(sessionId: string, turnId: number | null) {
    return this.db.chatInteraction.updateMany({
      where: { sessionId, state: 'pending', ...(turnId === null ? {} : { turnId }) }, data: { state: 'cancelled' },
    });
  }

  cancelChatInteractionsByRequest(sessionId: string, turnId: number, requestIds: string[]) {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "ChatSession" SET "id" = "id" WHERE "id" = ${sessionId}`;
      const cancelled = await tx.chatInteraction.updateMany({
        where: { sessionId, turnId, requestId: { in: requestIds }, state: 'pending' }, data: { state: 'cancelled' },
      });
      return cancelled.count;
    });
  }

  getPendingChatInteractions(sessionId: string, take: number, notBefore?: Date) {
    return this.db.chatInteraction.findMany({
      where: { sessionId, state: 'pending', ...(notBefore ? { expiresAt: { gte: notBefore } } : {}) }, orderBy: { id: 'asc' }, take,
    });
  }

  getSettledChatInteractions(sessionId: string, turnId: number, take: number) {
    return this.db.chatInteraction.findMany({
      where: { sessionId, turnId, state: { in: ['answered', 'expired', 'cancelled'] } }, orderBy: { id: 'desc' }, take,
    });
  }

  async hasOverdueChatInteractions(sessionId: string, now: Date) {
    const row = await this.db.chatInteraction.findFirst({ where: { sessionId, state: 'pending', expiresAt: { lt: now } }, select: { id: true } });
    return row !== null;
  }

  getUndeliveredChatInteractions(sessionId: string, turnId: number) {
    return this.db.chatInteraction.findMany({
      where: { sessionId, turnId, state: { in: ['answered', 'expired'] }, deliveredAt: null }, orderBy: { id: 'asc' },
    });
  }

  markChatInteractionsDelivered(sessionId: string, turnId: number, requestIds: string[], at: Date) {
    return this.db.chatInteraction.updateMany({
      where: { sessionId, turnId, requestId: { in: requestIds }, state: { in: ['answered', 'expired'] }, deliveredAt: null }, data: { deliveredAt: at },
    });
  }

  async getWaitingChatSessionIds(sessionIds: string[], now: Date) {
    if (sessionIds.length === 0) return new Set<string>();
    const rows = await this.db.chatInteraction.findMany({
      where: { sessionId: { in: sessionIds }, state: 'pending', expiresAt: { gte: now } }, select: { sessionId: true }, distinct: ['sessionId'],
    });
    return new Set(rows.map((row) => row.sessionId));
  }

  async pruneChatInteractions({ before, maxRows }: { before: Date; maxRows: number }) {
    const old = await this.db.chatInteraction.deleteMany({ where: { createdAt: { lt: before } } });
    const newest = await this.db.chatInteraction.findFirst({ orderBy: { id: 'desc' }, skip: maxRows - 1, select: { id: true } });
    const over = newest ? await this.db.chatInteraction.deleteMany({ where: { id: { lt: newest.id } } }) : { count: 0 };
    return { expired: old.count, evicted: over.count };
  }

  getChatMachineInfo(machine: string) {
    return this.db.chatMachineInfo.findUnique({ where: { machine } });
  }

  upsertChatMachineInfo(machine: string, data: { caps?: string; catalog?: string; catalogHash?: string }) {
    return this.db.chatMachineInfo.upsert({ where: { machine }, update: data, create: { machine, ...data } });
  }

  moveChatMessages(sessionId: string, from: string, to: string) {
    return this.db.chatMessage.updateMany({ where: { sessionId, state: from }, data: { state: to } });
  }

  getNewestChatMessage(sessionId: string, role: string, contains?: string, since?: Date) {
    return this.db.chatMessage.findFirst({ where: { sessionId, role, ...(contains ? { text: { contains } } : {}), ...(since ? { at: { gte: since } } : {}) }, orderBy: { id: 'desc' } });
  }

  /** Case-insensitive for ASCII. Prisma's `contains` leaves % and _ as wildcards on sqlite, so the pattern is escaped here. */
  async searchChatMessages(query: string, take: number, machine: string | null = null) {
    const pattern = `%${query.replace(/[!%_]/g, '!$&')}%`;
    const onMachine = machine ? Prisma.sql`AND "sessionId" IN (SELECT "id" FROM "ChatSession" WHERE "machine" = ${machine})` : Prisma.empty;
    const found = await this.db.$queryRaw<Array<{ id: number | bigint }>>(Prisma.sql`
      SELECT "id" FROM "ChatMessage" WHERE "text" LIKE ${pattern} ESCAPE '!' AND "state" <> 'draft' ${onMachine}
      ORDER BY "at" DESC, "id" DESC LIMIT ${take}`);
    const ids = found.map((row) => Number(row.id));
    const rows = await this.db.chatMessage.findMany({ where: { id: { in: ids } } });
    return rows.sort((first, second) => ids.indexOf(first.id) - ids.indexOf(second.id));
  }

  async getChatWorkerCounts(sessionIds: string[]) {
    if (sessionIds.length === 0) return new Map<string, number>();
    const rows = await this.db.chatActivity.groupBy({
      by: ['sessionId'], where: { sessionId: { in: sessionIds }, kind: 'agent' }, _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.sessionId, row._count._all]));
  }

  getChatWorkers(sessionId: string) {
    return this.db.chatActivity.findMany({
      where: { sessionId, kind: 'agent' },
      select: { eventId: true, parentId: true, turnId: true, name: true, label: true, status: true, startedAt: true, endedAt: true },
      orderBy: [{ seq: 'asc' }, { id: 'asc' }],
    });
  }

  /** One query for the whole list: the start of each session's newest user or assistant message. */
  async getChatLastTexts(sessionIds: string[], length: number) {
    if (sessionIds.length === 0) return new Map<string, string>();
    const rows = await this.db.$queryRaw<Array<{ sessionId: string; text: string }>>(Prisma.sql`
      SELECT "sessionId", substr("text", 1, ${length}) AS "text" FROM "ChatMessage"
      WHERE "id" IN (
        SELECT MAX("id") FROM "ChatMessage"
        WHERE "sessionId" IN (${Prisma.join(sessionIds)}) AND "role" IN ('user', 'assistant') AND "state" <> 'draft'
        GROUP BY "sessionId"
      )`);
    return new Map(rows.map((row) => [row.sessionId, row.text]));
  }

  getRepositories() { return this.db.monitoredRepository.findMany(); }
  createRepository(data: { owner: string; name: string; webhookSecret?: string }) {
    return this.db.monitoredRepository.create({ data });
  }
  getTicketCache(key: string) { return this.db.ticketCache.findUnique({ where: { key } }); }
  getAllTicketCache() { return this.db.ticketCache.findMany(); }
  upsertTicketCache(data: { key: string; summary: string; description?: string; status: string; assignee?: string; reporter?: string; priority?: string }) {
    return this.db.ticketCache.upsert({ where: { key: data.key }, update: data, create: data });
  }
  getPullRequestCache(repository: string, number: number) {
    return this.db.pullRequestCache.findUnique({ where: { repository_number: { repository, number } } });
  }
  getAllPullRequestCache() { return this.db.pullRequestCache.findMany(); }
  upsertPullRequestCache(data: { number: number; title: string; description?: string; state: string; url: string; author: string; repository: string; mergedAt?: Date | null }) {
    const where = { repository_number: { repository: data.repository, number: data.number } };
    return this.db.pullRequestCache.upsert({ where, update: data, create: data });
  }
}
