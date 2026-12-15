import type { DependencyState } from './orchestrator-cron';

export type StartAnswer = 'yes' | 'stacked' | 'hold';
export interface StartDecision { ticketKey: string; answer: StartAnswer; reason: string; dependsOn: string | null; by: 'duet' | 'developer'; at: string }
export interface StartCheck { waitsOn: string | null; stackedOn: string | null; how: string | null }

export const START_DECISIONS_KEY = 'start-decisions';
const ANSWERS: readonly StartAnswer[] = ['yes', 'stacked', 'hold'];
const MAX_DECISIONS = 300;

export function decideStart(ticketKey: string, found: StartCheck, at: string, boardWaits: string[] = []): StartDecision {
  const check = !found.waitsOn && !found.stackedOn && boardWaits.length ? { ...found, waitsOn: boardWaits[0], how: null } : found;
  const decision = (answer: StartAnswer, reason: string, dependsOn: string | null): StartDecision => ({ ticketKey, answer, reason, dependsOn, by: 'duet', at });
  if (check.stackedOn) return decision('stacked', `${ticketKey} butuh ${check.stackedOn} (lagi PR Review). Gw stack di branch PR ${check.stackedOn}, jadi bisa mulai sekarang.`, check.stackedOn);
  if (check.waitsOn && check.how) return decision('yes', `${ticketKey} nunggu ${check.waitsOn}, tapi tiketnya bilang bisa mulai tanpa nunggu: ${check.how}`, check.waitsOn);
  if (check.waitsOn) return decision('hold', `${ticketKey} nunggu ${check.waitsOn} beres dulu, gw tahan.`, check.waitsOn);
  return decision('yes', `${ticketKey} nggak nunggu tiket lain, bisa mulai.`, null);
}

export const holdDecision = (ticketKey: string, dependsOn: string | null, at: string): StartDecision => ({ ticketKey, answer: 'hold', reason: 'Lo tahan manual.', dependsOn, by: 'developer', at });

export const sameDecision = (a: StartDecision | undefined, b: StartDecision) => !!a && a.answer === b.answer && a.dependsOn === b.dependsOn;

export function withStartDecisions(state: DependencyState, decisions: Map<string, StartDecision>): DependencyState {
  if (!decisions.size) return state;
  const blocked = new Set(state.blocked);
  const stacked = new Map(state.stacked);
  const waitsOn = new Map(state.waitsOn);
  for (const decision of decisions.values()) {
    const key = decision.ticketKey;
    if (decision.answer === 'hold') {
      blocked.add(key);
      stacked.delete(key);
      waitsOn.set(key, decision.dependsOn ?? waitsOn.get(key) ?? 'Duet');
    } else if (decision.answer === 'stacked' && decision.dependsOn) {
      blocked.delete(key);
      waitsOn.delete(key);
      stacked.set(key, decision.dependsOn);
    } else if (decision.answer === 'yes' && !decision.dependsOn) {
      blocked.delete(key);
      waitsOn.delete(key);
      stacked.delete(key);
    }
  }
  return { blocked, stacked, waitsOn };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function readStartDecisions(value: unknown): Map<string, StartDecision> {
  const decisions = new Map<string, StartDecision>();
  for (const item of Array.isArray(value) ? value : []) {
    if (!isRecord(item) || typeof item.ticketKey !== 'string' || !ANSWERS.includes(item.answer as StartAnswer)) continue;
    decisions.set(item.ticketKey, {
      ticketKey: item.ticketKey, answer: item.answer as StartAnswer, reason: typeof item.reason === 'string' ? item.reason : '',
      dependsOn: typeof item.dependsOn === 'string' ? item.dependsOn : null, by: item.by === 'developer' ? 'developer' : 'duet', at: typeof item.at === 'string' ? item.at : '',
    });
  }
  return decisions;
}

export const storedDecisions = (decisions: Map<string, StartDecision>) => [...decisions.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_DECISIONS);
