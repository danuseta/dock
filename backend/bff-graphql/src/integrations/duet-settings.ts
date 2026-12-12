import { OrchestratorInputError } from './orchestrator';

/**
 * `idleMinutes`: minutes without DOCK activity after which the developer's work session ends and Duet writes the recap.
 * `handsOff`: ticket keys Duet never acts on: no op, no session, no GUESS.
 */
export interface DuetSettings { model: string; effort: string; pushNotify: boolean; discordDm: boolean; discordUserId: string | null; mergeDocsSync: boolean; autoRfpAfterProof: boolean; retryBrake: boolean; duetMcp: boolean; idleMinutes: number; handsOff: string[] }

export const DUET_SETTINGS_KEY = 'duetSettings';
export const DUET_MEMORY_KEY = 'duetMemory';
export const DEFAULT_DUET_SETTINGS: DuetSettings = { model: 'opus', effort: 'high', pushNotify: true, discordDm: true, discordUserId: null, mergeDocsSync: false, autoRfpAfterProof: true, retryBrake: true, duetMcp: true, idleMinutes: 60, handsOff: [] };

const MODELS = ['opus', 'sonnet', 'haiku'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const USER_ID = /^\d{5,25}$/;
const MAX_RULES = 40;
const MAX_RULE_CHARS = 300;
const MIN_IDLE = 15;
const MAX_IDLE = 480;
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
    retryBrake: typeof value.retryBrake === 'boolean' ? value.retryBrake : DEFAULT_DUET_SETTINGS.retryBrake,
    duetMcp: typeof value.duetMcp === 'boolean' ? value.duetMcp : DEFAULT_DUET_SETTINGS.duetMcp,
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
  if (input.retryBrake != null && typeof input.retryBrake !== 'boolean') throw new OrchestratorInputError('retryBrake must be true or false');
  if (input.duetMcp != null && typeof input.duetMcp !== 'boolean') throw new OrchestratorInputError('duetMcp must be true or false');
  if (input.idleMinutes != null && !idleOk(input.idleMinutes)) throw new OrchestratorInputError(`idleMinutes must be a whole number from ${MIN_IDLE} to ${MAX_IDLE}`);
  const handsOff = input.handsOff == null ? [] : Array.isArray(input.handsOff) ? input.handsOff : null;
  if (!handsOff || handsOff.some((key) => typeof key !== 'string' || !TICKET_KEY.test(key.trim().toUpperCase()))) throw new OrchestratorInputError('handsOff must be a list of ticket keys like QRD-1694');
  if (handsOff.length > MAX_HANDS_OFF) throw new OrchestratorInputError(`handsOff holds at most ${MAX_HANDS_OFF} tickets`);
  return {
    model, effort, pushNotify: input.pushNotify, discordDm: input.discordDm, discordUserId: rawId || null, mergeDocsSync: input.mergeDocsSync === true,
    autoRfpAfterProof: input.autoRfpAfterProof == null ? DEFAULT_DUET_SETTINGS.autoRfpAfterProof : input.autoRfpAfterProof === true,
    retryBrake: input.retryBrake == null ? DEFAULT_DUET_SETTINGS.retryBrake : input.retryBrake === true,
    duetMcp: input.duetMcp == null ? DEFAULT_DUET_SETTINGS.duetMcp : input.duetMcp === true,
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
