import type { StageEvent, ToolEvent } from './orchestrator-timeline';
import type { LedgerDecision, LedgerFailure, LedgerFinding, LedgerLgtm } from './orchestrator';
import type { QaRun } from './qa-local';

export const LOG_STAGES = ['jira', 'plan', 'code', 'decide', 'review', 'qa', 'pr'] as const;
export type LogStage = typeof LOG_STAGES[number] | 'done' | 'blocked';
export type LogSource = 'ledger' | 'stream';
export interface TicketLogEntry { at: string; stage: LogStage; text: string; source: LogSource }

export interface TicketLogInput {
  events: StageEvent[];
  tools: ToolEvent[];
  run: { decisions: LedgerDecision[]; failures: LedgerFailure[]; findings: LedgerFinding[]; lgtm: LedgerLgtm[]; verdict: string | null; verdictAt: string | null };
  reviews: Array<{ prUrl: string; round: number; status: string; startedAt: Date; finishedAt: Date | null; postStatus: string | null; postAt: Date | null }>;
  rounds: Array<{ createdAt: Date; reportedAt: Date | null; valid: number | null; invalid: number | null; pushed: boolean | null }>;
  qa: QaRun | null;
}

const LEDGER_STAGE: Record<string, LogStage> = { gate: 'plan', plan: 'plan', code: 'code', test: 'code', verify: 'review', evidence: 'pr', commit: 'pr', pr: 'pr', done: 'done', blocked: 'blocked' };
const PR_KINDS = new Set(['CONFLICT', 'APPROVED', 'APPROVE_FAILED']);
const STREAM_KINDS = /^(AGENT_|STALLED$)/;

export const logStage = (ledgerStage: string): LogStage => LEDGER_STAGE[ledgerStage] ?? 'code';

const prLabel = (url: string) => url.replace(/^https:\/\/github\.com\//, '').replace('/pull/', '#');
const sentence = (kind: string) => kind.charAt(0) + kind.slice(1).toLowerCase().replace(/_/g, ' ');
const withDetail = (text: string, detail: string | null | undefined) => (detail ? `${text}: ${detail}` : text);
const iso = (value: Date | string) => new Date(value).toISOString();
const valid = (value: string | null | undefined) => Boolean(value) && !Number.isNaN(Date.parse(String(value)));

export function ticketLogEntries(input: TicketLogInput): TicketLogEntry[] {
  const fixed: Array<Omit<TicketLogEntry, 'stage'> & { stage: LogStage | null }> = [];
  const add = (at: Date | string, stage: LogStage | null, text: string, source: LogSource) => fixed.push({ at: iso(at), stage, text, source });
  for (const event of input.events) {
    if (event.kind === 'STAGE') add(event.createdAt, logStage(event.detail ?? ''), `Stage ${event.detail ?? ''}`.trim(), 'ledger');
    else if (event.kind === 'JIRA') add(event.createdAt, 'jira', withDetail('Jira', event.detail), 'ledger');
    else if (event.kind === 'WAITING') add(event.createdAt, null, withDetail('Waiting on the owner', event.detail), 'ledger');
    else if (PR_KINDS.has(event.kind)) add(event.createdAt, 'pr', withDetail(sentence(event.kind), event.detail), 'ledger');
    else add(event.createdAt, null, withDetail(sentence(event.kind), event.detail), STREAM_KINDS.test(event.kind) ? 'stream' : 'ledger');
  }
  for (const tool of input.tools) {
    if (tool.kind === 'spawn') add(tool.at, null, withDetail(`${tool.agentType || tool.name} started`, tool.detail), 'stream');
    else if (tool.kind === 'stop') add(tool.at, null, `${tool.agentType || tool.name} finished`, 'stream');
  }
  for (const decision of input.run.decisions) if (valid(decision.at)) add(decision.at, 'decide', `D-${decision.n}: ${decision.text}`, 'ledger');
  for (const failure of input.run.failures) if (valid(failure.at)) add(failure.at, null, `Failure (${failure.type}): ${failure.what ?? failure.evidence}`, 'ledger');
  for (const finding of input.run.findings) if (valid(finding.at)) add(finding.at, 'review', `Finding (${finding.severity}): ${finding.text}`, 'ledger');
  for (const lgtm of input.run.lgtm) if (valid(lgtm.at)) add(lgtm.at, 'review', withDetail('LGTM', lgtm.text), 'ledger');
  if (input.run.verdict && valid(input.run.verdictAt)) add(input.run.verdictAt as string, 'review', `Verdict ${input.run.verdict}`, 'ledger');
  for (const review of input.reviews) {
    add(review.startedAt, 'review', `Auto review round ${review.round} started on ${prLabel(review.prUrl)}`, 'ledger');
    if (review.finishedAt) add(review.finishedAt, 'review', `Auto review ${review.status} on ${prLabel(review.prUrl)}`, 'ledger');
    if (review.postStatus === 'sent' && review.postAt) add(review.postAt, 'review', 'Review post sent to the thread', 'ledger');
  }
  for (const round of input.rounds) {
    add(round.createdAt, 'review', 'Review findings sent to the Task session', 'ledger');
    if (round.reportedAt) add(round.reportedAt, 'review', `Findings round reported: ${round.valid ?? 0} valid, ${round.invalid ?? 0} not valid${round.pushed ? ', pushed' : ''}`, 'ledger');
  }
  if (input.qa?.startedAt) add(input.qa.startedAt, 'qa', 'Local QA started', 'ledger');
  if (input.qa?.finishedAt) add(input.qa.finishedAt, 'qa', `Local QA: ${input.qa.passed} passed, ${input.qa.failed} failed, ${input.qa.blocked} blocked${input.qa.verdict ? ` · ${input.qa.verdict}` : ''}`, 'ledger');
  const sorted = fixed.sort((a, b) => a.at.localeCompare(b.at));
  let current: LogStage = 'jira';
  return sorted.map((entry) => {
    if (entry.stage && entry.stage !== 'decide') current = entry.stage;
    return { ...entry, stage: entry.stage ?? current };
  });
}
