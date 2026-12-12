import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { crossCheck, type CrossOp } from '../integrations/duet-crosscheck';
import { criticText, type ClaimResult, type ToolFetch } from '../integrations/duet-critic';
import { approvalsLine, classifyRevision, type RevisionEvidence } from '../integrations/duet-plan';
import { DuetRunner } from '../integrations/duet-runner';
import { DEFAULT_DUET_SETTINGS } from '../integrations/duet-settings';
import { DuetGuess } from '../integrations/duet-guess';
import { POLICY_SEEDS, POLICY_TAGS, findRule, type PolicyRule } from '../integrations/duet-policy';
import { parseDuetReply } from '../integrations/duet-protocol';
import { liaison, type UatTicket } from '../integrations/duet-uat-liaison';
import { MAX_PROMPT_CHARS, wakePrompt, type PromptFacts } from '../integrations/duet-prompt';

interface Expect {
  environment?: string[] | null;
  prompt?: string[];
  promptMax?: number;
  claims?: { ok: number; corrected: number; unconfirmed: number };
  say?: string[];
  notSay?: string[];
  ops?: string[];
  noOps?: string[];
  refused?: number;
  cause?: string;
  line?: string;
  applied?: boolean;
  ownerAsked?: boolean;
  cites?: string[];
  levels?: string[];
  held?: string | null;
}

interface Scenario {
  id: string;
  cause: string;
  kind?: 'triage' | 'approvals' | 'judge-row' | 'guess-policy' | 'escalation' | 'uat-liaison' | 'cross-check';
  answerText?: string | null;
  source: string;
  wake?: { lines: string[]; facts: PromptFacts; conductor: string | null };
  tools?: Record<string, unknown>;
  answer?: Record<string, unknown>;
  input?: unknown;
  shouldHave: Expect;
}

const DIR = path.join(__dirname, 'duet-replay');
const scenarios: Scenario[] = fs.readdirSync(DIR).filter((file) => file.endsWith('.json')).sort().map((file) => JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8')) as Scenario);
const count = (results: ClaimResult[], verdict: string) => results.filter((result) => result.verdict === verdict).length;

async function replay(scenario: Scenario): Promise<void> {
  const want = scenario.shouldHave;
  if (scenario.kind === 'triage') {
    assert.equal(classifyRevision(scenario.input as RevisionEvidence).cause, want.cause);
    return;
  }
  if (scenario.kind === 'approvals') {
    assert.equal(approvalsLine(scenario.input as Parameters<typeof approvalsLine>[0]), want.line);
    return;
  }
  if (scenario.kind === 'guess-policy') {
    const input = scenario.input as { ticketKey: string; ac: string; decision: { n: number; status: string; text: string }; job: { n: number; answer: 'change'; text: string; quote: { source: 'ac'; ref: string; text: string } } };
    const rules: PolicyRule[] = POLICY_SEEDS.map((seed, index) => ({ id: `p${index}`, scope: 'all', text: seed.rule, priority: seed.priority, expiresAt: null, source: 'owner', enabled: true, tag: seed.tag }));
    const answers: string[] = [];
    const asked: string[] = [];
    const guess = new DuetGuess({
      acText: async () => input.ac,
      contractText: async () => null,
      artifactText: async () => null,
      run: async () => ({ key: input.ticketKey, decisions: [input.decision] }),
      confirm: async () => undefined,
      answerTicket: async (_key, text) => { answers.push(text); },
      askDeveloper: async () => { asked.push('ask'); },
      askChange: async () => { asked.push('change'); },
      autoRule: async () => { const rule = findRule(rules, POLICY_TAGS.guessCitesAc, new Date()); return rule ? { id: rule.id, rule: rule.text } : null; },
    });
    await guess.run({ ticketKey: input.ticketKey, ...input.job });
    assert.equal(answers.length === 1, want.applied, `applied ${answers.length}`);
    assert.equal(asked.length === 1, want.ownerAsked, `asked ${asked.join(',')}`);
    for (const text of want.cites ?? []) assert.ok(answers[0]?.includes(text), `the decision lost: ${text}`);
    return;
  }
  if (scenario.kind === 'escalation') {
    const input = scenario.input as { quota: number; events: Array<{ kind: 'system' | 'ask' | 'say'; text: string; reason: string | null }> };
    const clock = new Date('2026-12-12T03:00:00.000Z');
    const messages: Array<{ id: string; role: string; level: string; at: Date }> = [];
    const store = {
      addMessage: async (row: { role: string; level?: string }) => { const stored = { ...row, id: `m${messages.length + 1}`, level: row.level ?? 'info', at: clock }; messages.push(stored); return stored; },
      countMessages: async (_developer: string, where: { role?: string; level?: string; at?: { gte?: Date } }) => messages.filter((row) => (!where.role || row.role === where.role) && (!where.level || row.level === where.level) && (!where.at?.gte || row.at >= where.at.gte)).length,
      addDecision: async () => ({ id: 'd1' }),
      recordAction: async () => undefined,
    };
    const runner = new DuetRunner({
      developer: () => 'Danu', now: () => clock, store, settings: async () => ({ ...DEFAULT_DUET_SETTINGS, needYouQuota: input.quota }), notify: async () => undefined,
      myKeys: async () => new Set<string>(), conductor: {}, bus: {},
    } as never);
    for (const event of input.events) {
      if (event.kind === 'system') await runner.say(event.text, 'need-you');
      else if (event.kind === 'say') await runner.say(event.text, 'need-you', [], null, null, null, { reason: event.reason, gated: true });
      else await runner.runOp({ type: 'ask', question: event.text, choices: ['yes', 'no'], ticketKey: null, reason: event.reason }, 'duet');
    }
    assert.deepEqual(messages.map((row) => row.level), want.levels);
    return;
  }
  if (scenario.kind === 'cross-check') {
    const verdict = await crossCheck('rules', (scenario.input as { op: CrossOp }).op, async (tool) => (scenario.tools && tool in scenario.tools ? scenario.tools[tool] : null));
    if (want.held) assert.ok(!verdict.ok && verdict.reason?.includes(want.held), `held: ${verdict.reason}`);
    else assert.ok(verdict.ok, `held: ${verdict.reason}`);
    return;
  }
  if (scenario.kind === 'uat-liaison') {
    const input = scenario.input as { now: string; tickets: UatTicket[] };
    const report = liaison(input.tickets, { now: new Date(input.now) });
    assert.deepEqual(report.environment ? report.environment.keys : null, want.environment);
    return;
  }
  if (scenario.kind === 'judge-row') {
    const outcome = await criticText(scenario.answerText ?? '', async () => null);
    assert.ok(outcome.results.every((result) => result.verdict !== 'ok'), 'no claim is confirmed without tool data');
    for (const text of want.say ?? []) assert.ok(outcome.text.includes(text), `judge row lost: ${text}`);
    for (const text of want.notSay ?? []) assert.ok(!outcome.text.includes(text), `judge row kept: ${text}`);
    return;
  }
  const wake = scenario.wake as NonNullable<Scenario['wake']>;
  const prompt = wakePrompt(wake);
  assert.ok(prompt.length <= (want.promptMax ?? MAX_PROMPT_CHARS), `prompt ${prompt.length}`);
  for (const text of want.prompt ?? []) assert.ok(prompt.includes(text), `the wake prompt lost: ${text}`);

  const fetch: ToolFetch = async (tool) => (scenario.tools && tool in scenario.tools ? scenario.tools[tool] : null);
  const raw = `Siap.\n\`\`\`duet\n${JSON.stringify(scenario.answer)}\n\`\`\``;
  const outcome = await criticText(raw, fetch);
  const parsed = parseDuetReply(outcome.text);
  assert.ok(parsed.ok, 'the corrected answer still parses');
  if (!parsed.ok) return;
  const said = parsed.reply.say.map((item) => item.text).join('\n');
  if (want.claims) assert.deepEqual({ ok: count(outcome.results, 'ok'), corrected: count(outcome.results, 'corrected'), unconfirmed: count(outcome.results, 'unconfirmed') }, want.claims);
  for (const text of want.say ?? []) assert.ok(said.includes(text), `say lost: ${text}\n${said}`);
  for (const text of want.notSay ?? []) assert.ok(!said.includes(text), `say kept: ${text}`);
  if (want.ops) assert.deepEqual(parsed.reply.do.map((op) => op.type), want.ops);
  for (const type of want.noOps ?? []) assert.ok(!parsed.reply.do.some((op) => op.type === type), `unexpected op ${type}`);
  if (want.refused !== undefined) assert.equal(parsed.reply.refused.length, want.refused, parsed.reply.refused.join('; '));
  for (const result of outcome.results) assert.ok(result.verdict !== 'ok' || result.evidenceRef, 'a claim is only ok with evidence');
}

test('the replay set runs with the role split on, its default', () => {
  assert.equal(DEFAULT_DUET_SETTINGS.roleSplit, true);
});

test('the replay folder holds the scenarios and each has an id, a cause and a source', () => {
  assert.ok(scenarios.length >= 38, `${scenarios.length}`);
  assert.equal(new Set(scenarios.map((scenario) => scenario.id)).size, scenarios.length);
  for (const scenario of scenarios) assert.ok(scenario.id && scenario.cause && scenario.source, scenario.id);
});

for (const scenario of scenarios) test(`replay ${scenario.id} (${scenario.cause})`, () => replay(scenario));

test('the whole replay set runs in dry run and not one write reaches Jira, Discord, GitHub, the Conductor or a shell', async () => {
  const writes: string[] = [];
  const forbid = (name: string) => async () => { writes.push(name); throw new Error(`side effect: ${name}`); };
  const allowed = new Set(['recordAction', 'addMessage', 'countMessages', 'actionsDid', 'actions', 'planItems', 'savePlan', 'session', 'upsertSession', 'openReminders', 'openDecisions']);
  const store = new Proxy({ addMessage: async (row: Record<string, unknown>) => ({ id: 'm1', ...row }), countMessages: async () => 0, actionsDid: async () => [], actions: async () => [], planItems: async () => [], savePlan: async () => undefined, session: async () => null, upsertSession: async () => ({}), openReminders: async () => 0, openDecisions: async () => [], recordAction: async () => undefined } as Record<string, unknown>, {
    get: (target, name) => (typeof name === 'string' && !allowed.has(name) ? forbid(`store.${name}`) : target[name as string]),
  });
  let ops = 0;
  let would = 0;
  for (const scenario of scenarios) {
    if (!scenario.answer) continue;
    const parsed = parseDuetReply(`\`\`\`duet\n${JSON.stringify(scenario.answer)}\n\`\`\``);
    if (!parsed.ok) continue;
    const keys = new Set(JSON.stringify(scenario).match(/[A-Z][A-Z0-9]+-\d+/g) ?? []);
    const recorded: string[] = [];
    store.recordAction = async (input: { did: string; result: string }) => { recorded.push(`${input.did} => ${input.result}`); };
    const runner = new DuetRunner({
      developer: () => 'Danu', now: () => new Date('2026-12-12T03:00:00.000Z'), store,
      settings: async () => ({ ...DEFAULT_DUET_SETTINGS, dryRun: true, shellOps: true }),
      notify: async () => undefined, myKeys: async () => keys, newId: () => 'id1', labels: async () => [],
      bus: { emit: forbid('bus.emit'), markRead: async () => undefined },
      conductor: { enqueue: forbid('conductor.enqueue'), cancel: forbid('conductor.cancel'), prioritizeQa: forbid('conductor.prioritizeQa'), limits: async () => ({ askBeforeMerge: false }) },
      stopWork: forbid('stopWork'), clearQaLabels: forbid('clearQaLabels'), shell: forbid('shell'), announce: forbid('announce'), addLabels: forbid('addLabels'), proposeFix: forbid('proposeFix'), disablePolicy: forbid('disablePolicy'),
    } as never);
    await runner.apply(parsed.reply);
    ops += parsed.reply.do.length;
    would += recorded.filter((line) => line.startsWith('Would ') && line.includes('=> dry-run')).length;
  }
  assert.deepEqual(writes, []);
  assert.ok(ops > 0, 'the set has ops to run');
  assert.ok(would > 0, 'a dry run records what it would do');
});
