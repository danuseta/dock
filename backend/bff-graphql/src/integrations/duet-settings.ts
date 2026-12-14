import { OrchestratorInputError } from './orchestrator';

/**
 * `idleMinutes`: minutes without DOCK activity after which the developer's work session ends and Duet writes the recap.
 * `handsOff`: ticket keys Duet never acts on: no op, no session, no GUESS.
 */
export interface DuetSettings { model: string; effort: string; pushNotify: boolean; discordDm: boolean; discordUserId: string | null; mergeDocsSync: boolean; autoRfpAfterProof: boolean; autoStartAnyway: boolean; retryBrake: boolean; flakyQuarantine: boolean; qaAutoHeal: boolean; duetMcp: boolean; claimCritic: boolean; delegationCheck: boolean; criticModel: string; fsm: boolean; reconcile: boolean; reconcileWeekends: boolean; reliableEvents: boolean; turnCap: number; stopOps: boolean; clearQaLabels: boolean; qaPriority: boolean; shellOps: boolean; limitResume: boolean; quotaPlanner: boolean; autoGuess: boolean; escalation: boolean; needYouQuota: number; digestHours: number; ownerOverride: boolean; schedule: boolean; riskRadar: boolean; workspaceOffAt: string; teamNudge: boolean; uatLiaison: boolean; uatLiaisonReply: boolean; roleSplit: boolean; plannerModel: string; crossCheck: string; dryRun: boolean; undo: boolean; proposeFix: boolean; retro: boolean; idleMinutes: number; handsOff: string[] }

export const DUET_SETTINGS_KEY = 'duetSettings';
export const DUET_MEMORY_KEY = 'duetMemory';
export const DEFAULT_DUET_SETTINGS: DuetSettings = { model: 'opus', effort: 'high', pushNotify: true, discordDm: true, discordUserId: null, mergeDocsSync: false, autoRfpAfterProof: true, autoStartAnyway: true, retryBrake: true, flakyQuarantine: true, qaAutoHeal: true, duetMcp: true, claimCritic: true, delegationCheck: true, criticModel: 'none', fsm: true, reconcile: true, reconcileWeekends: false, reliableEvents: true, turnCap: 150, stopOps: true, clearQaLabels: true, qaPriority: true, shellOps: false, limitResume: true, quotaPlanner: true, autoGuess: false, escalation: true, needYouQuota: 5, digestHours: 2, ownerOverride: false, schedule: true, riskRadar: true, workspaceOffAt: '23:00', teamNudge: false, uatLiaison: true, uatLiaisonReply: false, roleSplit: true, plannerModel: 'default', crossCheck: 'rules', dryRun: false, undo: true, proposeFix: true, retro: true, idleMinutes: 60, handsOff: [] };

const MODELS = ['opus', 'sonnet', 'haiku'];
const CRITIC_MODELS = ['none'];
const PLANNER_MODELS = ['default', ...MODELS];
const CROSS_CHECKS = ['off', 'rules'];
const OFF_AT = /^([01]\d|2[0-3]):[0-5]\d$/;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const USER_ID = /^\d{5,25}$/;
const MAX_RULES = 40;
const MAX_RULE_CHARS = 300;
const MIN_IDLE = 15;
const MAX_IDLE = 480;
const MIN_QUOTA = 1;
const MAX_QUOTA = 50;
const MIN_DIGEST = 1;
const MAX_DIGEST = 24;
const quotaOk = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= MIN_QUOTA && value <= MAX_QUOTA;
const digestOk = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= MIN_DIGEST && value <= MAX_DIGEST;
const MIN_TURN_CAP = 10;
const MAX_TURN_CAP = 1000;
const capOk = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= MIN_TURN_CAP && value <= MAX_TURN_CAP;
const idleOk = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= MIN_IDLE && value <= MAX_IDLE;
const TICKET_KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const MAX_HANDS_OFF = 20;
const ticketKeys = (value: unknown): string[] => (Array.isArray(value) ? value : [])
  .filter((item): item is string => typeof item === 'string')
  .map((item) => item.trim().toUpperCase())
  .filter((item, index, all) => TICKET_KEY.test(item) && all.indexOf(item) === index)
  .slice(0, MAX_HANDS_OFF);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function parse(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function readDuetSettings(raw: string | null | undefined): DuetSettings {
  const value = parse(raw);
  if (!isRecord(value)) return { ...DEFAULT_DUET_SETTINGS };
  const id = typeof value.discordUserId === 'string' && USER_ID.test(value.discordUserId.trim()) ? value.discordUserId.trim() : null;
  return {
    model: typeof value.model === 'string' && MODELS.includes(value.model) ? value.model : DEFAULT_DUET_SETTINGS.model,
    effort: typeof value.effort === 'string' && EFFORTS.includes(value.effort) ? value.effort : DEFAULT_DUET_SETTINGS.effort,
    pushNotify: typeof value.pushNotify === 'boolean' ? value.pushNotify : DEFAULT_DUET_SETTINGS.pushNotify,
    discordDm: typeof value.discordDm === 'boolean' ? value.discordDm : DEFAULT_DUET_SETTINGS.discordDm,
    discordUserId: id,
    mergeDocsSync: value.mergeDocsSync === true,
    autoRfpAfterProof: typeof value.autoRfpAfterProof === 'boolean' ? value.autoRfpAfterProof : DEFAULT_DUET_SETTINGS.autoRfpAfterProof,
    autoStartAnyway: typeof value.autoStartAnyway === 'boolean' ? value.autoStartAnyway : DEFAULT_DUET_SETTINGS.autoStartAnyway,
    retryBrake: typeof value.retryBrake === 'boolean' ? value.retryBrake : DEFAULT_DUET_SETTINGS.retryBrake,
    flakyQuarantine: typeof value.flakyQuarantine === 'boolean' ? value.flakyQuarantine : DEFAULT_DUET_SETTINGS.flakyQuarantine,
    qaAutoHeal: typeof value.qaAutoHeal === 'boolean' ? value.qaAutoHeal : DEFAULT_DUET_SETTINGS.qaAutoHeal,
    duetMcp: typeof value.duetMcp === 'boolean' ? value.duetMcp : DEFAULT_DUET_SETTINGS.duetMcp,
    claimCritic: typeof value.claimCritic === 'boolean' ? value.claimCritic : DEFAULT_DUET_SETTINGS.claimCritic,
    delegationCheck: typeof value.delegationCheck === 'boolean' ? value.delegationCheck : DEFAULT_DUET_SETTINGS.delegationCheck,
    criticModel: typeof value.criticModel === 'string' && CRITIC_MODELS.includes(value.criticModel) ? value.criticModel : DEFAULT_DUET_SETTINGS.criticModel,
    fsm: typeof value.fsm === 'boolean' ? value.fsm : DEFAULT_DUET_SETTINGS.fsm,
    reconcile: typeof value.reconcile === 'boolean' ? value.reconcile : DEFAULT_DUET_SETTINGS.reconcile,
    reconcileWeekends: value.reconcileWeekends === true,
    reliableEvents: typeof value.reliableEvents === 'boolean' ? value.reliableEvents : DEFAULT_DUET_SETTINGS.reliableEvents,
    stopOps: typeof value.stopOps === 'boolean' ? value.stopOps : DEFAULT_DUET_SETTINGS.stopOps,
    clearQaLabels: typeof value.clearQaLabels === 'boolean' ? value.clearQaLabels : DEFAULT_DUET_SETTINGS.clearQaLabels,
    qaPriority: typeof value.qaPriority === 'boolean' ? value.qaPriority : DEFAULT_DUET_SETTINGS.qaPriority,
    shellOps: typeof value.shellOps === 'boolean' ? value.shellOps : DEFAULT_DUET_SETTINGS.shellOps,
    limitResume: typeof value.limitResume === 'boolean' ? value.limitResume : DEFAULT_DUET_SETTINGS.limitResume,
    quotaPlanner: typeof value.quotaPlanner === 'boolean' ? value.quotaPlanner : DEFAULT_DUET_SETTINGS.quotaPlanner,
    autoGuess: typeof value.autoGuess === 'boolean' ? value.autoGuess : DEFAULT_DUET_SETTINGS.autoGuess,
    escalation: typeof value.escalation === 'boolean' ? value.escalation : DEFAULT_DUET_SETTINGS.escalation,
    needYouQuota: quotaOk(value.needYouQuota) ? value.needYouQuota : DEFAULT_DUET_SETTINGS.needYouQuota,
    digestHours: digestOk(value.digestHours) ? value.digestHours : DEFAULT_DUET_SETTINGS.digestHours,
    ownerOverride: value.ownerOverride === true,
    turnCap: capOk(value.turnCap) ? value.turnCap : DEFAULT_DUET_SETTINGS.turnCap,
    schedule: typeof value.schedule === 'boolean' ? value.schedule : DEFAULT_DUET_SETTINGS.schedule,
    riskRadar: typeof value.riskRadar === 'boolean' ? value.riskRadar : DEFAULT_DUET_SETTINGS.riskRadar,
    workspaceOffAt: typeof value.workspaceOffAt === 'string' && OFF_AT.test(value.workspaceOffAt.trim()) ? value.workspaceOffAt.trim() : DEFAULT_DUET_SETTINGS.workspaceOffAt,
    teamNudge: value.teamNudge === true,
    uatLiaison: typeof value.uatLiaison === 'boolean' ? value.uatLiaison : DEFAULT_DUET_SETTINGS.uatLiaison,
    uatLiaisonReply: value.uatLiaisonReply === true,
    roleSplit: typeof value.roleSplit === 'boolean' ? value.roleSplit : DEFAULT_DUET_SETTINGS.roleSplit,
    plannerModel: typeof value.plannerModel === 'string' && PLANNER_MODELS.includes(value.plannerModel) ? value.plannerModel : DEFAULT_DUET_SETTINGS.plannerModel,
    crossCheck: typeof value.crossCheck === 'string' && CROSS_CHECKS.includes(value.crossCheck) ? value.crossCheck : DEFAULT_DUET_SETTINGS.crossCheck,
    dryRun: value.dryRun === true,
    undo: typeof value.undo === 'boolean' ? value.undo : DEFAULT_DUET_SETTINGS.undo,
    proposeFix: typeof value.proposeFix === 'boolean' ? value.proposeFix : DEFAULT_DUET_SETTINGS.proposeFix,
    retro: typeof value.retro === 'boolean' ? value.retro : DEFAULT_DUET_SETTINGS.retro,
    idleMinutes: idleOk(value.idleMinutes) ? value.idleMinutes : DEFAULT_DUET_SETTINGS.idleMinutes,
    handsOff: ticketKeys(value.handsOff),
  };
}

export function validateDuetSettings(input: unknown): DuetSettings {
  if (!isRecord(input)) throw new OrchestratorInputError('Duet settings are required');
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  if (!MODELS.includes(model)) throw new OrchestratorInputError(`model must be one of ${MODELS.join(', ')}`);
  const effort = typeof input.effort === 'string' ? input.effort.trim() : '';
  if (!EFFORTS.includes(effort)) throw new OrchestratorInputError(`effort must be one of ${EFFORTS.join(', ')}`);
  if (typeof input.pushNotify !== 'boolean' || typeof input.discordDm !== 'boolean') throw new OrchestratorInputError('pushNotify and discordDm must be true or false');
  const rawId = input.discordUserId == null ? '' : String(input.discordUserId).trim();
  if (rawId && !USER_ID.test(rawId)) throw new OrchestratorInputError('discordUserId must be a Discord user id');
  if (input.mergeDocsSync != null && typeof input.mergeDocsSync !== 'boolean') throw new OrchestratorInputError('mergeDocsSync must be true or false');
  if (input.autoRfpAfterProof != null && typeof input.autoRfpAfterProof !== 'boolean') throw new OrchestratorInputError('autoRfpAfterProof must be true or false');
  if (input.autoStartAnyway != null && typeof input.autoStartAnyway !== 'boolean') throw new OrchestratorInputError('autoStartAnyway must be true or false');
  if (input.retryBrake != null && typeof input.retryBrake !== 'boolean') throw new OrchestratorInputError('retryBrake must be true or false');
  if (input.flakyQuarantine != null && typeof input.flakyQuarantine !== 'boolean') throw new OrchestratorInputError('flakyQuarantine must be true or false');
  if (input.qaAutoHeal != null && typeof input.qaAutoHeal !== 'boolean') throw new OrchestratorInputError('qaAutoHeal must be true or false');
  if (input.duetMcp != null && typeof input.duetMcp !== 'boolean') throw new OrchestratorInputError('duetMcp must be true or false');
  if (input.claimCritic != null && typeof input.claimCritic !== 'boolean') throw new OrchestratorInputError('claimCritic must be true or false');
  if (input.delegationCheck != null && typeof input.delegationCheck !== 'boolean') throw new OrchestratorInputError('delegationCheck must be true or false');
  if (input.criticModel != null && !CRITIC_MODELS.includes(String(input.criticModel))) throw new OrchestratorInputError(`criticModel must be one of ${CRITIC_MODELS.join(', ')}`);
  for (const flag of ['fsm', 'reconcile', 'reconcileWeekends', 'reliableEvents', 'stopOps', 'clearQaLabels', 'qaPriority', 'shellOps', 'limitResume', 'quotaPlanner', 'autoGuess', 'escalation', 'ownerOverride'] as const) if (input[flag] != null && typeof input[flag] !== 'boolean') throw new OrchestratorInputError(`${flag} must be true or false`);
  for (const flag of ['dryRun', 'undo', 'proposeFix', 'retro'] as const) if (input[flag] != null && typeof input[flag] !== 'boolean') throw new OrchestratorInputError(`${flag} must be true or false`);
  if (input.needYouQuota != null && !quotaOk(input.needYouQuota)) throw new OrchestratorInputError(`needYouQuota must be a whole number from ${MIN_QUOTA} to ${MAX_QUOTA}`);
  if (input.digestHours != null && !digestOk(input.digestHours)) throw new OrchestratorInputError(`digestHours must be a whole number from ${MIN_DIGEST} to ${MAX_DIGEST}`);
  for (const flag of ['schedule', 'riskRadar', 'teamNudge', 'uatLiaison', 'uatLiaisonReply'] as const) if (input[flag] != null && typeof input[flag] !== 'boolean') throw new OrchestratorInputError(`${flag} must be true or false`);
  if (input.roleSplit != null && typeof input.roleSplit !== 'boolean') throw new OrchestratorInputError('roleSplit must be true or false');
  if (input.plannerModel != null && !PLANNER_MODELS.includes(String(input.plannerModel))) throw new OrchestratorInputError(`plannerModel must be one of ${PLANNER_MODELS.join(', ')}`);
  if (input.crossCheck != null && !CROSS_CHECKS.includes(String(input.crossCheck))) throw new OrchestratorInputError(`crossCheck must be one of ${CROSS_CHECKS.join(', ')}`);
  if (input.workspaceOffAt != null && !(typeof input.workspaceOffAt === 'string' && OFF_AT.test(input.workspaceOffAt.trim()))) throw new OrchestratorInputError('workspaceOffAt must be a time like 23:00');
  if (input.turnCap != null && !capOk(input.turnCap)) throw new OrchestratorInputError(`turnCap must be a whole number from ${MIN_TURN_CAP} to ${MAX_TURN_CAP}`);
  if (input.idleMinutes != null && !idleOk(input.idleMinutes)) throw new OrchestratorInputError(`idleMinutes must be a whole number from ${MIN_IDLE} to ${MAX_IDLE}`);
  const handsOff = input.handsOff == null ? [] : Array.isArray(input.handsOff) ? input.handsOff : null;
  if (!handsOff || handsOff.some((key) => typeof key !== 'string' || !TICKET_KEY.test(key.trim().toUpperCase()))) throw new OrchestratorInputError('handsOff must be a list of ticket keys like QRD-1694');
  if (handsOff.length > MAX_HANDS_OFF) throw new OrchestratorInputError(`handsOff holds at most ${MAX_HANDS_OFF} tickets`);
  return {
    model, effort, pushNotify: input.pushNotify, discordDm: input.discordDm, discordUserId: rawId || null, mergeDocsSync: input.mergeDocsSync === true,
    autoRfpAfterProof: input.autoRfpAfterProof == null ? DEFAULT_DUET_SETTINGS.autoRfpAfterProof : input.autoRfpAfterProof === true,
    autoStartAnyway: input.autoStartAnyway == null ? DEFAULT_DUET_SETTINGS.autoStartAnyway : input.autoStartAnyway === true,
    retryBrake: input.retryBrake == null ? DEFAULT_DUET_SETTINGS.retryBrake : input.retryBrake === true,
    flakyQuarantine: input.flakyQuarantine == null ? DEFAULT_DUET_SETTINGS.flakyQuarantine : input.flakyQuarantine === true,
    qaAutoHeal: input.qaAutoHeal == null ? DEFAULT_DUET_SETTINGS.qaAutoHeal : input.qaAutoHeal === true,
    duetMcp: input.duetMcp == null ? DEFAULT_DUET_SETTINGS.duetMcp : input.duetMcp === true,
    claimCritic: input.claimCritic == null ? DEFAULT_DUET_SETTINGS.claimCritic : input.claimCritic === true,
    delegationCheck: input.delegationCheck == null ? DEFAULT_DUET_SETTINGS.delegationCheck : input.delegationCheck === true,
    criticModel: input.criticModel == null ? DEFAULT_DUET_SETTINGS.criticModel : String(input.criticModel),
    fsm: input.fsm == null ? DEFAULT_DUET_SETTINGS.fsm : input.fsm === true,
    reconcile: input.reconcile == null ? DEFAULT_DUET_SETTINGS.reconcile : input.reconcile === true,
    reconcileWeekends: input.reconcileWeekends === true,
    reliableEvents: input.reliableEvents == null ? DEFAULT_DUET_SETTINGS.reliableEvents : input.reliableEvents === true,
    stopOps: input.stopOps == null ? DEFAULT_DUET_SETTINGS.stopOps : input.stopOps === true,
    clearQaLabels: input.clearQaLabels == null ? DEFAULT_DUET_SETTINGS.clearQaLabels : input.clearQaLabels === true,
    qaPriority: input.qaPriority == null ? DEFAULT_DUET_SETTINGS.qaPriority : input.qaPriority === true,
    shellOps: input.shellOps == null ? DEFAULT_DUET_SETTINGS.shellOps : input.shellOps === true,
    limitResume: input.limitResume == null ? DEFAULT_DUET_SETTINGS.limitResume : input.limitResume === true,
    quotaPlanner: input.quotaPlanner == null ? DEFAULT_DUET_SETTINGS.quotaPlanner : input.quotaPlanner === true,
    autoGuess: input.autoGuess == null ? DEFAULT_DUET_SETTINGS.autoGuess : input.autoGuess === true,
    escalation: input.escalation == null ? DEFAULT_DUET_SETTINGS.escalation : input.escalation === true,
    needYouQuota: quotaOk(input.needYouQuota) ? input.needYouQuota : DEFAULT_DUET_SETTINGS.needYouQuota,
    digestHours: digestOk(input.digestHours) ? input.digestHours : DEFAULT_DUET_SETTINGS.digestHours,
    ownerOverride: input.ownerOverride === true,
    turnCap: capOk(input.turnCap) ? input.turnCap : DEFAULT_DUET_SETTINGS.turnCap,
    schedule: input.schedule == null ? DEFAULT_DUET_SETTINGS.schedule : input.schedule === true,
    riskRadar: input.riskRadar == null ? DEFAULT_DUET_SETTINGS.riskRadar : input.riskRadar === true,
    workspaceOffAt: input.workspaceOffAt == null ? DEFAULT_DUET_SETTINGS.workspaceOffAt : String(input.workspaceOffAt).trim(),
    teamNudge: input.teamNudge === true,
    uatLiaison: input.uatLiaison == null ? DEFAULT_DUET_SETTINGS.uatLiaison : input.uatLiaison === true,
    uatLiaisonReply: input.uatLiaisonReply === true,
    roleSplit: input.roleSplit == null ? DEFAULT_DUET_SETTINGS.roleSplit : input.roleSplit === true,
    plannerModel: input.plannerModel == null ? DEFAULT_DUET_SETTINGS.plannerModel : String(input.plannerModel),
    crossCheck: input.crossCheck == null ? DEFAULT_DUET_SETTINGS.crossCheck : String(input.crossCheck),
    dryRun: input.dryRun === true,
    undo: input.undo == null ? DEFAULT_DUET_SETTINGS.undo : input.undo === true,
    proposeFix: input.proposeFix == null ? DEFAULT_DUET_SETTINGS.proposeFix : input.proposeFix === true,
    retro: input.retro == null ? DEFAULT_DUET_SETTINGS.retro : input.retro === true,
    idleMinutes: idleOk(input.idleMinutes) ? input.idleMinutes : DEFAULT_DUET_SETTINGS.idleMinutes,
    handsOff: ticketKeys(handsOff),
  };
}

export function readMemory(raw: string | null | undefined): string[] {
  const value = parse(raw);
  const list = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value.rules) ? value.rules : [];
  return list
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, MAX_RULE_CHARS))
    .filter(Boolean)
    .slice(0, MAX_RULES);
}
