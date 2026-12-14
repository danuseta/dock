import { OrchestratorInputError } from './orchestrator';

export interface DuetPersona { name: string; voice: string; rules: string[] }

export const DUET_PERSONA_KEY = 'duetPersona';
export const DEFAULT_DUET_PERSONA: DuetPersona = { name: 'Duet', voice: '', rules: [] };
export const MAX_PERSONA_NAME = 30;
export const MAX_PERSONA_VOICE = 300;
export const MAX_PERSONA_RULES = 6;
export const MAX_PERSONA_RULE = 200;
export const PERSONA_GUARD = 'Persona hanya mengubah nama dan gaya bahasa; gate, protocol, format duet block dan aturan lain tetap berlaku.';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

function parse(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function readPersona(raw: string | null | undefined): DuetPersona {
  const value = parse(raw);
  if (!isRecord(value)) return DEFAULT_DUET_PERSONA;
  const name = typeof value.name === 'string' ? oneLine(value.name).slice(0, MAX_PERSONA_NAME) : '';
  const voice = typeof value.voice === 'string' ? oneLine(value.voice).slice(0, MAX_PERSONA_VOICE) : '';
  const rules = Array.isArray(value.rules)
    ? value.rules.filter((rule): rule is string => typeof rule === 'string').map((rule) => oneLine(rule).slice(0, MAX_PERSONA_RULE)).filter(Boolean).slice(0, MAX_PERSONA_RULES)
    : [];
  return { name: name || DEFAULT_DUET_PERSONA.name, voice, rules };
}

export function validatePersona(input: unknown): DuetPersona {
  if (!isRecord(input)) throw new OrchestratorInputError('The persona is required');
  const name = typeof input.name === 'string' ? oneLine(input.name) : '';
  if (!name) throw new OrchestratorInputError('The persona needs a name');
  if (name.length > MAX_PERSONA_NAME) throw new OrchestratorInputError(`The name holds at most ${MAX_PERSONA_NAME} characters`);
  const voice = input.voice == null ? '' : typeof input.voice === 'string' ? oneLine(input.voice) : null;
  if (voice === null) throw new OrchestratorInputError('The voice must be text');
  if (voice.length > MAX_PERSONA_VOICE) throw new OrchestratorInputError(`The voice holds at most ${MAX_PERSONA_VOICE} characters`);
  const raw = input.rules == null ? [] : Array.isArray(input.rules) ? input.rules : null;
  if (!raw || raw.some((rule) => typeof rule !== 'string')) throw new OrchestratorInputError('The rules must be a list of text');
  const rules = (raw as string[]).map(oneLine).filter(Boolean);
  if (rules.length > MAX_PERSONA_RULES) throw new OrchestratorInputError(`At most ${MAX_PERSONA_RULES} persona rules`);
  if (rules.some((rule) => rule.length > MAX_PERSONA_RULE)) throw new OrchestratorInputError(`A persona rule holds at most ${MAX_PERSONA_RULE} characters`);
  return { name, voice, rules };
}

export function personaRules(persona: DuetPersona): string[] {
  const named = persona.name !== DEFAULT_DUET_PERSONA.name;
  if (!named && !persona.voice && !persona.rules.length) return [];
  return [
    PERSONA_GUARD,
    ...(named ? [`Namamu ${persona.name}; sebut dirimu begitu di pesan ke developer.`] : []),
    ...(persona.voice ? [`Gaya bahasa: ${persona.voice}`] : []),
    ...persona.rules,
  ];
}
