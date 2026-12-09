import assert from 'node:assert';
import test from 'node:test';
import { logStage, ticketLogEntries, type TicketLogInput } from '../integrations/ticket-log';

const at = (hhmm: string) => new Date(`2026-12-09T${hhmm}:00.000Z`);
const event = (id: string, kind: string, detail: string | null, time: string) => ({ id, kind, detail, createdAt: at(time) });
const empty: TicketLogInput = { events: [], tools: [], run: { decisions: [], failures: [], findings: [], lgtm: [], verdict: null, verdictAt: null }, reviews: [], rounds: [], qa: null };

test('the ledger stages map to the Logs stages', () => {
  assert.deepStrictEqual(['gate', 'plan', 'code', 'test', 'verify', 'evidence', 'pr', 'done'].map(logStage), ['plan', 'plan', 'code', 'code', 'review', 'pr', 'pr', 'done']);
});

test('the timeline is built from the ledger and the stream, oldest first, each line with its stage and source', () => {
  const entries = ticketLogEntries({
    ...empty,
    events: [
      event('3', 'STAGE', 'code', '08:14'),
      event('1', 'JIRA', 'In Progress', '08:02'),
      event('2', 'STAGE', 'plan', '08:10'),
      event('4', 'AGENT_ACTIVE', 'Edit', '08:20'),
      event('5', 'CONFLICT', 'https://github.com/o/r/pull/1', '09:12'),
    ],
    tools: [{ kind: 'spawn', agentId: 'main', agentType: 'sous-ticket-worker', name: 'Agent', detail: 'T1 BE export', at: at('08:15') }, { kind: 'tool', agentId: 'main', agentType: null, name: 'Read', detail: null, at: at('08:16') }],
    run: { ...empty.run, decisions: [{ n: 3, at: at('08:52').toISOString(), text: 'CSV header follows Figma' } as never], verdict: 'approve', verdictAt: at('09:05').toISOString() },
    qa: { startedAt: at('09:30').toISOString(), finishedAt: at('10:30').toISOString(), passed: 7, failed: 0, blocked: 0, verdict: 'PASS' } as never,
  });
  assert.deepStrictEqual(entries.map((entry) => [entry.at.slice(11, 16), entry.stage, entry.source]), [
    ['08:02', 'jira', 'ledger'],
    ['08:10', 'plan', 'ledger'],
    ['08:14', 'code', 'ledger'],
    ['08:15', 'code', 'stream'],
    ['08:20', 'code', 'stream'],
    ['08:52', 'decide', 'ledger'],
    ['09:05', 'review', 'ledger'],
    ['09:12', 'pr', 'ledger'],
    ['09:30', 'qa', 'ledger'],
    ['10:30', 'qa', 'ledger'],
  ]);
  assert.strictEqual(entries[3].text, 'sous-ticket-worker started: T1 BE export');
  assert.strictEqual(entries[5].text, 'D-3: CSV header follows Figma');
  assert.strictEqual(entries[9].text, 'Local QA: 7 passed, 0 failed, 0 blocked · PASS');
  assert.ok(!entries.some((entry) => entry.text.includes('Read')), 'single tool calls are left out');
});

test('auto reviews and findings rounds are review lines; a decision keeps the stage running', () => {
  const entries = ticketLogEntries({
    ...empty,
    events: [event('1', 'STAGE', 'code', '08:00')],
    reviews: [{ prUrl: 'https://github.com/o/r/pull/9', round: 1, status: 'clean', startedAt: at('09:00'), finishedAt: at('09:20'), postStatus: 'sent', postAt: at('09:22') }],
    rounds: [{ createdAt: at('10:00'), reportedAt: at('10:40'), valid: 2, invalid: 1, pushed: true }],
  });
  assert.deepStrictEqual(entries.map((entry) => entry.text), [
    'Stage code', 'Auto review round 1 started on o/r#9', 'Auto review clean on o/r#9', 'Review post sent to the thread',
    'Review findings sent to the Task session', 'Findings round reported: 2 valid, 1 not valid, pushed',
  ]);
  assert.ok(entries.slice(1).every((entry) => entry.stage === 'review'));
});
