import type { DuetClaim, DuetMessage, DuetPipelineTicket } from './types';

export interface PipelineColumn { id: string; label: string; states: string[] }

export const PIPELINE_COLUMNS: PipelineColumn[] = [
  { id: 'blocked', label: 'Blocked / held', states: ['blocked', 'held'] },
  { id: 'todo', label: 'To do', states: ['todo'] },
  { id: 'build', label: 'Build', states: ['build'] },
  { id: 'review', label: 'Review', states: ['review'] },
  { id: 'uat-merged', label: 'UAT merged', states: ['uat-merged'] },
  { id: 'qa', label: 'QA', states: ['qa'] },
  { id: 'uat-check', label: 'UAT check', states: ['uat-check'] },
  { id: 'uat-bug', label: 'UAT bug', states: ['uat-bug'] },
  { id: 'rfp', label: 'RFP', states: ['rfp'] },
];

export const groupPipeline = (tickets: DuetPipelineTicket[]) =>
  PIPELINE_COLUMNS.map((column) => ({ ...column, tickets: tickets.filter((ticket) => column.states.includes(ticket.state)) }));

export type ClaimChip = 'verified' | 'corrected' | 'unconfirmed';

export const claimChip = (claim: Pick<DuetClaim, 'verified' | 'critic'>): ClaimChip => {
  if (claim.critic === 'corrected') return 'corrected';
  return claim.verified || claim.critic === 'ok' ? 'verified' : 'unconfirmed';
};

const CLAIM_WINDOW_MS = 5 * 60_000;

export const claimsFor = (message: Pick<DuetMessage, 'text' | 'at'>, claims: DuetClaim[]) =>
  claims.filter((claim) => claim.text.trim() && message.text.includes(claim.text.trim()) && Math.abs(Date.parse(claim.at) - Date.parse(message.at)) <= CLAIM_WINDOW_MS);
