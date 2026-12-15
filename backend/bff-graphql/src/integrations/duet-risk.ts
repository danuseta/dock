import { isDoneStatus } from './duet-plan';

export const BLOCKER_DAYS = 2;
export const REVISION_LIMIT = 2;

export interface RiskTicket { key: string; status: string | null; revisions: number; braked: boolean; flaky: string[]; staleQa: boolean; blockerDays: number | null; blockedBy: string | null }
export interface RiskRow { key: string; level: 'high' | 'medium'; reasons: string[] }
export interface Risk { total: number; done: number; byStatus: Array<{ status: string; count: number }>; atRisk: RiskRow[] }

export function assess(tickets: RiskTicket[]): Risk {
  const counts = new Map<string, number>();
  for (const ticket of tickets) counts.set(ticket.status ?? 'Unknown', (counts.get(ticket.status ?? 'Unknown') ?? 0) + 1);
  const atRisk: RiskRow[] = [];
  for (const ticket of tickets) {
    if (isDoneStatus(ticket.status)) continue;
    const reasons: string[] = [];
    if (ticket.revisions >= REVISION_LIMIT) reasons.push(`${ticket.revisions} REVISION runs`);
    if (ticket.braked) reasons.push('Retry budget spent');
    if (ticket.flaky.length) reasons.push(`Flaky TC ${ticket.flaky.join(', ')}`);
    if (ticket.staleQa) reasons.push('QA result is stale');
    if (ticket.blockerDays !== null && ticket.blockerDays > BLOCKER_DAYS) reasons.push(`Blocked ${Math.floor(ticket.blockerDays)} days${ticket.blockedBy ? ` by ${ticket.blockedBy}` : ''}`);
    if (reasons.length) atRisk.push({ key: ticket.key, level: reasons.length >= 2 || ticket.revisions >= 3 ? 'high' : 'medium', reasons });
  }
  atRisk.sort((a, b) => Number(b.level === 'high') - Number(a.level === 'high') || a.key.localeCompare(b.key));
  return { total: tickets.length, done: tickets.filter((ticket) => isDoneStatus(ticket.status)).length, byStatus: [...counts].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count || a.status.localeCompare(b.status)), atRisk };
}
