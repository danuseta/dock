import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { criticText, type ClaimResult, type ToolFetch } from '../integrations/duet-critic';
import { approvalsLine, classifyRevision, type RevisionEvidence } from '../integrations/duet-plan';
import { parseDuetReply } from '../integrations/duet-protocol';
import { MAX_PROMPT_CHARS, wakePrompt, type PromptFacts } from '../integrations/duet-prompt';

interface Expect {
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
}

interface Scenario {
  id: string;
  cause: string;
  kind?: 'triage' | 'approvals' | 'judge-row';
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

test('the replay folder holds the scenarios and each has an id, a cause and a source', () => {
  assert.ok(scenarios.length >= 34, `${scenarios.length}`);
  assert.equal(new Set(scenarios.map((scenario) => scenario.id)).size, scenarios.length);
  for (const scenario of scenarios) assert.ok(scenario.id && scenario.cause && scenario.source, scenario.id);
});

for (const scenario of scenarios) test(`replay ${scenario.id} (${scenario.cause})`, () => replay(scenario));
