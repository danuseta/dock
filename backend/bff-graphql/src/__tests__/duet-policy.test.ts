import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { POLICY_SEEDS, POLICY_TAGS, findRule, matchPolicies, policyActive, policyFacts, ruleFromAnswer, visiblePolicies, type PolicyRule } from '../integrations/duet-policy';

const NOW = new Date('2026-12-12T03:00:00Z');
const seeded = (): PolicyRule[] => POLICY_SEEDS.map((seed, index) => ({ id: `p${index}`, scope: 'all', text: seed.rule, priority: seed.priority, expiresAt: null, source: 'owner', enabled: true, tag: seed.tag }));

describe('Duet policy', () => {
  it('seeds the five owner rules with no ticket key in them', () => {
    assert.equal(POLICY_SEEDS.length, 5);
    assert.equal(new Set(POLICY_SEEDS.map((seed) => seed.tag)).size, 5);
    for (const seed of POLICY_SEEDS) assert.doesNotMatch(seed.rule, /[A-Z]+-\d+/);
  });

  it('matches a decision about a hands-off ticket and quotes the rule', () => {
    const hits = matchPolicies(seeded(), { text: 'Start work on the hands-off ticket' }, NOW);
    assert.equal(hits[0].rule.tag, POLICY_TAGS.handsOff);
    assert.equal(hits[0].quote, POLICY_SEEDS[0].rule);
  });

  it('matches a QA-label decision and orders the hits by priority', () => {
    const hits = matchPolicies(seeded(), { text: 'Moved to UAT CHECK: should the QA-LOCAL label stay? a teammate also asked about the pin' }, NOW);
    assert.deepEqual(hits.map((hit) => hit.rule.tag), [POLICY_TAGS.teammates, POLICY_TAGS.uatLabels]);
  });

  it('a disabled or expired rule never matches', () => {
    const rules = seeded().map((rule) => (rule.tag === POLICY_TAGS.guessCitesAc ? { ...rule, enabled: false } : rule.tag === POLICY_TAGS.handsOff ? { ...rule, expiresAt: new Date('2026-12-01T00:00:00Z') } : rule));
    assert.equal(findRule(rules, POLICY_TAGS.guessCitesAc, NOW), null);
    assert.equal(matchPolicies(rules, { text: 'a hands-off ticket' }, NOW).length, 0);
    assert.equal(policyActive({ enabled: true, expiresAt: new Date('2026-12-20T00:00:00Z') }, NOW), true);
  });

  it('an owner rule matches by its own words and a ticket-scoped rule only on its ticket', () => {
    const rules: PolicyRule[] = [
      { id: 'a', scope: 'all', text: 'Never rename the export column headers', priority: 10, expiresAt: null, source: 'owner', enabled: true, tag: '' },
      { id: 'b', scope: 'QRD-1001', text: 'Ask before touching the invoice flow', priority: 20, expiresAt: null, source: 'owner', enabled: true, tag: '' },
    ];
    assert.deepEqual(matchPolicies(rules, { text: 'rename the export column headers?', ticketKey: 'QRD-1002' }, NOW).map((hit) => hit.rule.id), ['a']);
    assert.deepEqual(matchPolicies(rules, { text: 'anything', ticketKey: 'QRD-1001' }, NOW).map((hit) => hit.rule.id), ['b']);
  });

  it('turns an owner answer into a rule and refuses a bad scope, priority or past expiry', () => {
    assert.deepEqual(ruleFromAnswer({ text: ' Keep the QA account shared ', scope: 'qrd-1001', priority: 30, expiresAt: '2026-12-30T00:00:00Z' }, NOW), { text: 'Keep the QA account shared', scope: 'QRD-1001', priority: 30, expiresAt: new Date('2026-12-30T00:00:00Z') });
    assert.equal(ruleFromAnswer({ text: 'x', scope: 'all' }, NOW).scope, 'all');
    assert.throws(() => ruleFromAnswer({ text: '' }, NOW), /needs a text/);
    assert.throws(() => ruleFromAnswer({ text: 'x', scope: 'the team' }, NOW), /scope/);
    assert.throws(() => ruleFromAnswer({ text: 'x', priority: 500 }, NOW), /priority/);
    assert.throws(() => ruleFromAnswer({ text: 'x', expiresAt: '2026-12-01T00:00:00Z' }, NOW), /future/);
  });
});

describe('Duet policy facts and the tool view', () => {
  const rule = (over: Partial<PolicyRule>): PolicyRule => ({ id: 'x', scope: 'all', text: 'rule', priority: 0, expiresAt: null, source: 'owner', enabled: true, tag: '', ...over });

  it('the tool view drops disabled and expired rules, sorts by priority and shows priority and expiry', () => {
    const rules = [
      rule({ id: 'low', priority: 10 }),
      rule({ id: 'high', priority: 90, expiresAt: new Date('2026-12-20T00:00:00Z') }),
      rule({ id: 'gone', priority: 99, expiresAt: new Date('2026-12-01T00:00:00Z') }),
      rule({ id: 'off', priority: 80, enabled: false }),
      rule({ id: 'mine', scope: 'QRD-1001', priority: 50 }),
      rule({ id: 'theirs', scope: 'QRD-2002', priority: 60 }),
    ];
    const view = visiblePolicies(rules, null, new Set(['QRD-1001']), NOW);
    assert.deepEqual(view.map((row) => row.id), ['high', 'mine', 'low']);
    assert.equal(view[0].priority, 90);
    assert.equal(view[0].expiresAt, '2026-12-20T00:00:00.000Z');
    assert.deepEqual(visiblePolicies(rules, 'QRD-2002', new Set(), NOW).map((row) => row.id), ['high', 'theirs', 'low']);
  });

  it('the wake facts hold at most three short rules, strongest first, each once', () => {
    const hit = (id: string, priority: number, text = `rule ${id} ${'z'.repeat(200)}`) => ({ rule: rule({ id, priority, text }), quote: text });
    const lines = policyFacts([hit('a', 10), hit('b', 90), hit('b', 90), hit('c', 50), hit('d', 70)]);
    assert.equal(lines.length, 3);
    assert.ok(lines[0].startsWith('rule b'));
    assert.ok(lines.every((line) => line.length <= 140));
  });
});
