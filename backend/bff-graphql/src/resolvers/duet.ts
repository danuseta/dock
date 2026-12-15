import { GraphQLError } from 'graphql';
import { OrchestratorInputError } from '../integrations/orchestrator';
import { wib } from '../integrations/orchestrator-cron';

export interface DuetFacade {
  status(): Promise<unknown>;
  plan(date?: string | null): Promise<unknown>;
  messages(limit?: number | null): Promise<unknown[]>;
  actions(limit?: number | null): Promise<unknown[]>;
  events(limit?: number | null): Promise<unknown[]>;
  agentInfo(): Promise<unknown>;
  progress(): Promise<unknown>;
  score(days?: number | null): Promise<unknown[]>;
  pipeline(): Promise<unknown[]>;
  capacity(): Promise<unknown>;
  risk(): Promise<unknown>;
  drafts(): Promise<unknown[]>;
  sendDraft(id: string): Promise<unknown>;
  dismissDraft(id: string): Promise<boolean>;
  policies(): Promise<unknown[]>;
  digest(): Promise<unknown[]>;
  addPolicy(input: unknown): Promise<unknown>;
  setPolicy(id: string, enabled: boolean): Promise<unknown>;
  overrideApprovals(key: string, prNumber: number, reason: string, expectedSha: string): Promise<unknown>;
  overridePreview(key: string, prNumber: number): Promise<unknown>;
  ownerOverrideOn(): Promise<boolean>;
  ownsTicket(key: string): Promise<boolean>;
  dossier(key: string): Promise<unknown>;
  claims(key?: string | null): Promise<unknown[]>;
  feed(limit?: number | null): Promise<unknown[]>;
  retro(weekStart?: string | null): Promise<unknown>;
  undoAction(id: string): Promise<unknown>;
  health(): Promise<unknown>;
  qaControl(): Promise<unknown>;
  qaStop(key: string): Promise<unknown>;
  qaPrioritize(key: string): Promise<unknown>;
  activity(kind: string): Promise<boolean>;
  start(): Promise<unknown>;
  setPaused(paused: boolean): Promise<unknown>;
  setSettings(input: unknown): Promise<unknown>;
  send(text: string, replyToId?: string | null): Promise<unknown>;
  answer(messageId: string, actionId: string): Promise<unknown>;
  markSeen(): Promise<boolean>;
  movePlanItem(id: string, toIndex: number): Promise<unknown>;
  lockPlanItem(id: string, locked: boolean): Promise<unknown>;
  addPlanItem(input: unknown): Promise<unknown>;
  removePlanItem(id: string): Promise<unknown>;
  setPlanItemState(id: string, state: string): Promise<unknown>;
  daily(): Promise<unknown>;
  persona(): Promise<unknown>;
  setPersona(input: unknown): Promise<unknown>;
  setDaily(input: unknown): Promise<unknown>;
  agenda(): Promise<unknown>;
  previewAgenda(template: string): Promise<unknown>;
  startDecision(ticketKey: string): Promise<unknown>;
  holdStart(ticketKey: string): Promise<unknown>;
  askStartAgain(ticketKey: string): Promise<unknown>;
  libraryEntry(): object;
}

export interface ConductorFacade {
  view(): Promise<unknown>;
  status(): Promise<unknown>;
  setLimits(input: unknown): Promise<unknown>;
}

export interface DuetResolverDeps {
  duet: () => DuetFacade;
  conductor: () => ConductorFacade;
  mode: () => string;
  pin?: (pin: string, context: unknown) => Promise<boolean>;
  now?: () => Date;
}

export interface PinGuardContext {
  pinRateLimiter: { retryAfterSeconds(key: string): number; recordFailure(key: string): void; reset(key: string): void };
  clientKey: string;
}

export function rateLimitedPin(hasPin: () => Promise<boolean>, verify: (pin: string) => Promise<boolean>) {
  return async (pin: string, context: unknown): Promise<boolean> => {
    if (!(await hasPin())) return false;
    const { pinRateLimiter, clientKey } = context as PinGuardContext;
    const retryAfter = pinRateLimiter.retryAfterSeconds(clientKey);
    if (retryAfter > 0) throw new GraphQLError('Too many PIN attempts. Try again later.', { extensions: { code: 'RATE_LIMITED', retryAfter } });
    pinRateLimiter.recordFailure(clientKey);
    if (!(await verify(pin))) return false;
    pinRateLimiter.reset(clientKey);
    return true;
  };
}

export const DUET_WORKSPACE_ONLY = 'Duet runs on the workspace DOCK only';

function inputError(error: unknown): never {
  if (error instanceof OrchestratorInputError) {
    throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
  }
  throw error;
}

export function withDuetEntry<T>(list: T[], mode: string, entry: () => T): T[] {
  return mode === 'workspace' ? [entry(), ...list] : list;
}

export function createDuetResolvers(deps: DuetResolverDeps) {
  const workspace = () => deps.mode() === 'workspace';
  const requireWorkspace = () => {
    if (!workspace()) throw new GraphQLError(DUET_WORKSPACE_ONLY, { extensions: { code: 'BAD_USER_INPUT' } });
  };
  const run = async <T>(call: () => Promise<T>): Promise<T> => {
    requireWorkspace();
    return call().catch(inputError);
  };
  const today = () => wib((deps.now ?? (() => new Date()))()).date;

  return {
    Query: {
      duetStatus: async () => (workspace()
        ? deps.duet().status().catch(inputError)
        : { developer: '', state: 'unavailable', sessionId: null, paused: false, since: null, unseen: 0, needsYou: 0, promptVersion: '', actionsToday: 0 }),
      duetPlan: async (_: unknown, { date }: { date?: string | null }) => (workspace()
        ? deps.duet().plan(date ?? null).catch(inputError)
        : { date: date || today(), items: [], workable: 0, held: [], changes: [], updatedAt: null }),
      duetMessages: async (_: unknown, { limit }: { limit?: number | null }) => (workspace() ? deps.duet().messages(limit ?? null).catch(inputError) : []),
      duetActions: async (_: unknown, { limit }: { limit?: number | null }) => (workspace() ? deps.duet().actions(limit ?? null).catch(inputError) : []),
      duetEvents: async (_: unknown, { limit }: { limit?: number | null }) => (workspace() ? deps.duet().events(limit ?? null).catch(inputError) : []),
      duetAgent: async () => run(() => deps.duet().agentInfo()),
      duetProgress: async () => (workspace()
        ? deps.duet().progress().catch(inputError)
        : { date: today(), sprint: null, deadline: null, total: 0, done: 0, running: 0, todo: 0, waiting: 0, percent: 0, tickets: [] }),
      duetScore: async (_: unknown, { days }: { days?: number | null }) => (workspace() ? deps.duet().score(days ?? null).catch(inputError) : []),
      duetPipeline: async () => (workspace() ? deps.duet().pipeline().catch(inputError) : []),
      duetPolicies: async () => (workspace() ? deps.duet().policies().catch(inputError) : []),
      duetDigest: async () => (workspace() ? deps.duet().digest().catch(inputError) : []),
      duetOverridePreview: async (_: unknown, { key, prNumber }: { key: string; prNumber: number }) => run(async () => {
        if (!(await deps.duet().ownsTicket(key))) throw new OrchestratorInputError('Unknown ticket');
        return deps.duet().overridePreview(key, prNumber);
      }),
      duetCapacity: async () => (workspace() ? deps.duet().capacity().catch(inputError) : { enabled: true, offAt: '23:00', now: new Date().toISOString(), slots: [], rows: [] }),
      duetRisk: async () => (workspace() ? deps.duet().risk().catch(inputError) : { enabled: true, total: 0, done: 0, byStatus: [], atRisk: [] }),
      duetDrafts: async () => (workspace() ? deps.duet().drafts().catch(inputError) : []),
      duetDossier: async (_: unknown, { key }: { key: string }) => run(async () => {
        if (!(await deps.duet().ownsTicket(key))) throw new OrchestratorInputError('Unknown ticket');
        return deps.duet().dossier(key);
      }),
      duetClaims: async (_: unknown, { key }: { key?: string | null }) => (workspace() ? deps.duet().claims(key ?? null).catch(inputError) : []),
      duetFeed: async (_: unknown, { limit }: { limit?: number | null }) => (workspace() ? deps.duet().feed(limit ?? null).catch(inputError) : []),
      duetRetro: async (_: unknown, { weekStart }: { weekStart?: string | null }) => (workspace() ? deps.duet().retro(weekStart ?? null).catch(inputError) : null),
      duetQaControl: async () => (workspace() ? deps.duet().qaControl().catch(inputError) : { active: null, queue: [], preflight: null, heals: [], quarantined: [], flakyQuarantine: true }),
      duetHealth: async () => (workspace() ? deps.duet().health().catch(inputError) : { ok: false, problems: [DUET_WORKSPACE_ONLY] }),
      conductorStatus: async () => run(() => deps.conductor().status()),
      duetDaily: async () => run(() => deps.duet().daily()),
      duetPersona: async () => run(() => deps.duet().persona()),
      duetAgenda: async () => (workspace() ? deps.duet().agenda().catch(inputError) : null),
      previewDuetAgenda: async (_: unknown, { template }: { template: string }) => run(() => deps.duet().previewAgenda(template)),
      duetStartDecision: async (_: unknown, { ticketKey }: { ticketKey: string }) => (workspace() ? deps.duet().startDecision(ticketKey).catch(inputError) : null),
    },
    Mutation: {
      startDuet: async () => run(() => deps.duet().start()),
      setDuetPaused: async (_: unknown, { paused }: { paused: boolean }) => run(() => deps.duet().setPaused(paused)),
      setDuetSettings: async (_: unknown, { input, pin }: { input: { ownerOverride?: boolean | null }; pin?: string | null }, context: unknown) => run(async () => {
        if (input?.ownerOverride === true && !(await deps.duet().ownerOverrideOn())) {
          if (!deps.pin || !pin || !(await deps.pin(pin, context))) throw new OrchestratorInputError('The master PIN is required to enable the owner override');
        }
        return deps.duet().setSettings(input);
      }),
      sendDuetMessage: async (_: unknown, { text, replyToId }: { text: string; replyToId?: string | null }) => run(() => deps.duet().send(text, replyToId ?? null)),
      answerDuet: async (_: unknown, { messageId, actionId }: { messageId: string; actionId: string }) => run(() => deps.duet().answer(messageId, actionId)),
      markDuetSeen: async () => run(() => deps.duet().markSeen()),
      duetActivity: async (_: unknown, { kind }: { kind: string }) => run(() => deps.duet().activity(kind)),
      movePlanItem: async (_: unknown, { id, toIndex }: { id: string; toIndex: number }) => run(() => deps.duet().movePlanItem(id, toIndex)),
      lockPlanItem: async (_: unknown, { id, locked }: { id: string; locked: boolean }) => run(() => deps.duet().lockPlanItem(id, locked)),
      addPlanItem: async (_: unknown, { input }: { input: unknown }) => run(() => deps.duet().addPlanItem(input)),
      removePlanItem: async (_: unknown, { id }: { id: string }) => run(() => deps.duet().removePlanItem(id)),
      setPlanItemState: async (_: unknown, { id, state }: { id: string; state: string }) => run(() => deps.duet().setPlanItemState(id, state)),
      setConductorLimits: async (_: unknown, { input }: { input: unknown }) => run(() => deps.conductor().setLimits(input)),
      setDuetDaily: async (_: unknown, { input }: { input: unknown }) => run(() => deps.duet().setDaily(input)),
      setDuetPersona: async (_: unknown, { input }: { input: unknown }) => run(() => deps.duet().setPersona(input)),
      duetSendDraft: async (_: unknown, { id, pin }: { id: string; pin: string }, context: unknown) => run(async () => {
        if (!deps.pin || !pin || !(await deps.pin(pin, context))) throw new OrchestratorInputError('The master PIN is required');
        return deps.duet().sendDraft(id);
      }),
      duetDismissDraft: async (_: unknown, { id }: { id: string }) => run(() => deps.duet().dismissDraft(id)),
      duetUndoAction: async (_: unknown, { id }: { id: string }) => run(() => deps.duet().undoAction(id)),
      duetQaStop: async (_: unknown, { key }: { key: string }) => run(async () => {
        if (!(await deps.duet().ownsTicket(key))) throw new OrchestratorInputError('Unknown ticket');
        return deps.duet().qaStop(key);
      }),
      duetQaPrioritize: async (_: unknown, { key }: { key: string }) => run(async () => {
        if (!(await deps.duet().ownsTicket(key))) throw new OrchestratorInputError('Unknown ticket');
        return deps.duet().qaPrioritize(key);
      }),
      duetAddPolicy: async (_: unknown, { input }: { input: unknown }) => run(() => deps.duet().addPolicy(input)),
      duetSetPolicy: async (_: unknown, { id, enabled }: { id: string; enabled: boolean }) => run(() => deps.duet().setPolicy(id, enabled)),
      duetOverrideApprovals: async (_: unknown, { key, prNumber, reason, expectedSha, pin }: { key: string; prNumber: number; reason: string; expectedSha: string; pin: string }, context: unknown) => run(async () => {
        if (!deps.pin || !pin || !(await deps.pin(pin, context))) throw new OrchestratorInputError('The master PIN is required');
        if (!(await deps.duet().ownsTicket(key))) throw new OrchestratorInputError('Unknown ticket');
        return deps.duet().overrideApprovals(key, prNumber, reason, expectedSha);
      }),
      holdDuetStart: async (_: unknown, { ticketKey }: { ticketKey: string }) => run(() => deps.duet().holdStart(ticketKey)),
      askDuetStartAgain: async (_: unknown, { ticketKey }: { ticketKey: string }) => run(() => deps.duet().askStartAgain(ticketKey)),
    },
    WorkspaceResources: {
      conductor: async () => (workspace() ? deps.conductor().view().catch(() => null) : null),
    },
  };
}
