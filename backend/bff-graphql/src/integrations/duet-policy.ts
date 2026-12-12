import { OrchestratorInputError } from './orchestrator';

export interface PolicyRule { id: string; scope: string; text: string; priority: number; expiresAt: Date | null; source: string; enabled: boolean; tag: string }
export interface PolicyHit { rule: PolicyRule; quote: string }
export interface PolicySeed { tag: string; rule: string; priority: number; keywords: string[] }

export const POLICY_TAGS = { handsOff: 'hands-off', uatLabels: 'uat-labels', guessCitesAc: 'guess-cites-ac', qaSlot: 'qa-slot', teammates: 'teammates' } as const;

export const POLICY_SEEDS: PolicySeed[] = [
  { tag: POLICY_TAGS.handsOff, rule: 'A hands-off ticket is never touched: no op, no session, no GUESS.', priority: 100, keywords: ['hands-off', 'hands off'] },
  { tag: POLICY_TAGS.uatLabels, rule: 'Moving a ticket to UAT CHECK removes its QA-* labels.', priority: 50, keywords: ['uat check', 'qa-'] },
  { tag: POLICY_TAGS.guessCitesAc, rule: 'A GUESS answer cites the AC: a decision about tests or test data may be confirmed from an AC quote, a product decision goes to the owner.', priority: 80, keywords: ['guess'] },
  { tag: POLICY_TAGS.qaSlot, rule: 'The QA slot is single: one local QA run at a time.', priority: 60, keywords: ['qa slot', 'qa run', 'qa queue'] },
  { tag: POLICY_TAGS.teammates, rule: 'A teammate\'s PIN and tickets are never touched; a teammate ticket is named only as a blocker.', priority: 100, keywords: ['teammate', 'colleague'] },
];

const WORD = /[a-z0-9][a-z0-9*-]{3,}/g;
const STOP = new Set(['that', 'this', 'with', 'from', 'when', 'then', 'only', 'never', 'must', 'such', 'than', 'into', 'were', 'have', 'will', 'goes', 'each', 'more']);

export const policyActive = (rule: Pick<PolicyRule, 'enabled' | 'expiresAt'>, now: Date): boolean => rule.enabled && (!rule.expiresAt || rule.expiresAt.getTime() > now.getTime());

const words = (text: string): string[] => [...new Set((text.toLowerCase().match(WORD) ?? []).filter((word) => !STOP.has(word)))];

export function matchPolicies(rules: PolicyRule[], input: { text: string; ticketKey?: string | null }, now: Date): PolicyHit[] {
  const haystack = input.text.toLowerCase();
  const key = input.ticketKey?.toUpperCase() ?? null;
  const hits: PolicyHit[] = [];
  for (const rule of rules) {
    if (!policyActive(rule, now)) continue;
    const seeded = POLICY_SEEDS.find((seed) => seed.tag === rule.tag);
    const scoped = rule.scope !== 'all';
    if (scoped && rule.scope.toUpperCase() !== key) continue;
    const terms = seeded ? seeded.keywords : words(rule.text);
    const found = terms.filter((term) => haystack.includes(term));
    if (scoped || found.length >= (seeded ? 1 : Math.min(2, terms.length))) hits.push({ rule, quote: rule.text });
  }
  return hits.sort((a, b) => b.rule.priority - a.rule.priority);
}

const TICKET_SCOPE = /^[A-Z][A-Z0-9_]*-\d+$/;

export function visiblePolicies(rules: PolicyRule[], key: string | null, own: Set<string>, now: Date) {
  return rules
    .filter((rule) => policyActive(rule, now) && (key ? rule.scope === key || !TICKET_SCOPE.test(rule.scope) : !TICKET_SCOPE.test(rule.scope) || own.has(rule.scope)))
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 40)
    .map((rule) => ({ id: rule.id, rule: rule.text.slice(0, 300), scope: rule.scope, enabled: rule.enabled, source: rule.source, priority: rule.priority, expiresAt: rule.expiresAt?.toISOString() ?? null }));
}

export function policyFacts(hits: PolicyHit[], max = 3, chars = 120): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const hit of [...hits].sort((a, b) => b.rule.priority - a.rule.priority)) {
    if (seen.has(hit.rule.id)) continue;
    seen.add(hit.rule.id);
    lines.push(`${hit.rule.scope === 'all' ? '' : `${hit.rule.scope}: `}${hit.rule.text.slice(0, chars)}${hit.rule.expiresAt ? ` (until ${hit.rule.expiresAt.toISOString().slice(0, 10)})` : ''}`);
    if (lines.length >= max) break;
  }
  return lines;
}

export const findRule = (rules: PolicyRule[], tag: string, now: Date): PolicyRule | null => rules.find((rule) => rule.tag === tag && policyActive(rule, now)) ?? null;

export function ruleFromAnswer(input: { text: string; scope?: string | null; priority?: number | null; expiresAt?: string | null }, now: Date): { text: string; scope: string; priority: number; expiresAt: Date | null } {
  const text = input.text.trim();
  if (!text) throw new OrchestratorInputError('A policy needs a text');
  if (text.length > 1000) throw new OrchestratorInputError('A policy text holds at most 1000 characters');
  const scope = (input.scope ?? '').trim().toUpperCase();
  if (scope && scope !== 'ALL' && !/^[A-Z][A-Z0-9]+-\d+$/.test(scope)) throw new OrchestratorInputError('The scope is "all" or a ticket key');
  const priority = input.priority ?? 0;
  if (!Number.isInteger(priority) || priority < 0 || priority > 100) throw new OrchestratorInputError('The priority is a whole number from 0 to 100');
  let expiresAt: Date | null = null;
  if (input.expiresAt) {
    expiresAt = new Date(input.expiresAt);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) throw new OrchestratorInputError('The expiry must be a date in the future');
  }
  return { text, scope: !scope || scope === 'ALL' ? 'all' : scope, priority, expiresAt };
}
