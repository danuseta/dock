import { isDoneStatus, isTodoStatus, isUatBug, isUatCheck } from './duet-plan';

export const FSM_STATES = ['blocked', 'todo', 'build', 'review', 'uat-merged', 'qa', 'uat-check', 'uat-bug', 'rfp', 'held'] as const;
export type FsmState = (typeof FSM_STATES)[number];

export interface FsmFacts {
  status: string | null;
  labels: string[];
  waitsOn: string[];
  inReview: boolean;
  mergeReady: boolean;
  handsOff: boolean;
  qaActive: boolean;
}

export interface FsmStep { state: FsmState; previous: FsmState | null; changed: boolean }

export interface FsmRecord { state: FsmState; since: string; from: FsmState | null }

export const FSM_KIND = 'fsm';

export const FSM_TABLE: Record<FsmState, { exit: string }> = {
  blocked: { exit: 'every ticket it waits on is merged or done' },
  todo: { exit: 'a build job starts and the ticket leaves To Do' },
  build: { exit: 'an own pull request is open and waits for review' },
  review: { exit: 'the pull requests merge and the ticket reaches UAT MERGED' },
  'uat-merged': { exit: 'a local QA run starts' },
  qa: { exit: 'the local QA run ends: UAT CHECK on LOLOS, UAT BUG on failures' },
  'uat-check': { exit: 'the UAT QA passes (UAT TESTED) or fails (UAT BUG)' },
  'uat-bug': { exit: 'a fix is merged and the ticket returns to UAT MERGED' },
  rfp: { exit: 'none: Ready for Production or done' },
  held: { exit: 'the developer takes the ticket off the hands-off list' },
};

export function stateOf(facts: FsmFacts): FsmState {
  if (facts.handsOff) return 'held';
  const status = facts.status;
  if (isUatBug(status)) return 'uat-bug';
  if (isUatCheck(status)) return 'uat-check';
  if (isDoneStatus(status)) return 'rfp';
  if (/uat ?merged/i.test(status ?? '')) return facts.qaActive ? 'qa' : 'uat-merged';
  if (facts.waitsOn.length) return 'blocked';
  if (isTodoStatus(status)) return 'todo';
  return facts.inReview || facts.mergeReady ? 'review' : 'build';
}

export function step(previous: FsmState | null, facts: FsmFacts): FsmStep {
  const state = stateOf(facts);
  return { state, previous, changed: state !== previous };
}

export function readFsm(value: string): FsmRecord | null {
  try {
    const parsed = JSON.parse(value) as Partial<FsmRecord> | null;
    if (!parsed || !FSM_STATES.includes(parsed.state as FsmState) || typeof parsed.since !== 'string') return null;
    return { state: parsed.state as FsmState, since: parsed.since, from: FSM_STATES.includes(parsed.from as FsmState) ? parsed.from as FsmState : null };
  } catch {
    return null;
  }
}

export const writeFsm = (record: FsmRecord) => JSON.stringify(record);
