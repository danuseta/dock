export const TIERS = ['L0', 'L1', 'L2', 'L3'] as const;
export type Tier = (typeof TIERS)[number];
export type MessageLevel = 'info' | 'important' | 'need-you';

export const tierOf = (level: MessageLevel): Tier => (level === 'need-you' ? 'L3' : level === 'important' ? 'L2' : 'L1');
export const levelOf = (tier: Tier): MessageLevel | null => (tier === 'L3' ? 'need-you' : tier === 'L2' ? 'important' : tier === 'L1' ? 'info' : null);

export interface EscalationInput { tier: Tier; used: number; quota: number; reason?: string | null; gated?: boolean }
export interface Escalation { tier: Tier; downgraded: boolean }

export function escalate(input: EscalationInput): Escalation {
  if (input.tier === 'L3' && input.gated && (input.used >= input.quota * 2 || (input.used >= input.quota && !input.reason?.trim()))) return { tier: 'L2', downgraded: true };
  return { tier: input.tier, downgraded: false };
}

export function digestPushDue(input: { last: Date | null; now: Date; hours: number; pending: number }): boolean {
  return input.pending > 0 && (!input.last || input.now.getTime() - input.last.getTime() >= Math.max(1, input.hours) * HOUR);
}

export interface DigestItem { id: string; at: string; text: string; ticketKey: string | null }
export interface DigestBucket { from: string; to: string; items: DigestItem[] }

const TICKET = /\b[A-Z][A-Z0-9]+-\d+\b/;
const HOUR = 3600_000;

export const ticketOf = (text: string): string | null => TICKET.exec(text)?.[0] ?? null;

export function digestBuckets(rows: Array<{ id: string; at: Date; text: string }>, hours: number, origin: Date): DigestBucket[] {
  const width = Math.max(1, hours) * HOUR;
  const buckets = new Map<number, DigestItem[]>();
  for (const row of [...rows].sort((a, b) => b.at.getTime() - a.at.getTime())) {
    const slot = Math.floor((row.at.getTime() - origin.getTime()) / width);
    const items = buckets.get(slot) ?? [];
    items.push({ id: row.id, at: row.at.toISOString(), text: row.text, ticketKey: ticketOf(row.text) });
    buckets.set(slot, items);
  }
  return [...buckets.entries()].map(([slot, items]) => ({ from: new Date(origin.getTime() + slot * width).toISOString(), to: new Date(origin.getTime() + (slot + 1) * width).toISOString(), items }));
}
