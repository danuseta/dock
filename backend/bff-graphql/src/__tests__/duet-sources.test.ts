import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DuetEventInput } from '../integrations/duet-bus';
import { DuetSources, ownMessage, type DuetSourcesDeps, type SourceQaComment, type SourceThread } from '../integrations/duet-sources';

function setup(over: Partial<DuetSourcesDeps> & { isActive?: boolean } = {}) {
  const emitted: DuetEventInput[] = [];
  const cache = new Map<string, unknown>();
  const comments: Record<string, SourceQaComment[]> = { 'QRD-1': [] };
  let threads: SourceThread[] = [];
  let clock = new Date('2026-12-03T02:00:00Z');
  const deps: DuetSourcesDeps = {
    active: async () => over.isActive ?? true,
    emit: async (input) => { emitted.push(input); return input; },
    cacheGet: async (key) => cache.get(key) ?? null,
    cacheSet: async (key, value) => { cache.set(key, JSON.parse(JSON.stringify(value))); },
    myTickets: async () => [{ key: 'QRD-1', status: 'In Progress', blockedBy: [] }],
    session: async () => ({ title: 'Task-QRD-1', ticketKey: 'QRD-1', statusDetail: null }),
    pullRequests: async () => [{ url: 'https://github.com/o/ms-admin-cf-backend/pull/5', status: 'open', number: 5, repo: 'ms-admin-cf-backend' }],
    signals: async () => ({ 'https://github.com/o/ms-admin-cf-backend/pull/5': { checks: 'passing', reviewDecision: 'none' } }),
    qaKeys: async () => ['QRD-1'],
    latestQa: () => ({ runId: '20261203T020000Z', state: 'done', verdict: 'LOLOS', passed: 3, failed: 0, smoke: false }),
    threads: async () => threads,
    postedIds: async () => new Set(['m-duet']),
    qaComments: async (key) => comments[key] ?? [],
    closedTexts: [],
    now: () => clock,
    ...over,
  };
  return {
    sources: new DuetSources(deps), emitted, cache, comments,
    setThreads: (rows: SourceThread[]) => { threads = rows; },
    setNow: (date: Date) => { clock = date; },
  };
}

const thread = (lastId: string, mine = false): SourceThread => ({
  id: 't1', kind: 'pr', title: 'QRD-1 BE', state: 'OPEN', tickets: ['QRD-1'], lastMessageId: lastId,
  messages: [{ id: lastId, author: 'Rina', mine, text: 'Looks good', mentions: [] }],
});

describe('DuetSources', () => {
  it('does nothing and emits nothing while Duet is not active', async () => {
    const t = setup({ isActive: false });
    t.cache.set('jira-status', { 'QRD-1': 'To Do' });
    await t.sources.jiraTick([{ key: 'QRD-1', status: 'UAT BUG / Improvement' }]);
    await t.sources.githubTick();
    await t.sources.qaTick();
    await t.sources.discordTick();
    await t.sources.turnEnded({ sessionId: 's', ticketKey: 'QRD-1', failed: false });
    await t.sources.ledger({ key: 'QRD-1', prBe: 'x', prFe: null, decisions: [{ n: 1, status: 'GUESS', text: 'x' }] });
    await t.sources.orchestratorEvent('QRD-1', 'JIRA', 'moved');
    assert.deepEqual(t.emitted, []);
    assert.deepEqual([...t.cache.keys()], ['jira-status']);
  });

  it('marks a finished turn with asks from the last assistant text', async () => {
    for (const [text, asks] of [['All done.', false], ['Can you confirm the scope?', true], ['I am blocked on the key', true], [null, true]] as const) {
      const t = setup({ lastAssistantText: async () => text });
      await t.sources.turnEnded({ sessionId: 's', ticketKey: 'QRD-1', failed: false });
      assert.equal((t.emitted[0].payload as { asks: boolean }).asks, asks, String(text));
    }
  });

  it('labels PRs BE/FE through the Conductor\'s prSide', async () => {
    const t = setup({ signals: async () => ({ 'https://github.com/o/ms-admin-cf-backend/pull/5': { checks: 'failing', reviewDecision: 'none' } }) });
    t.cache.set('github', { 'https://github.com/o/ms-admin-cf-backend/pull/5': { status: 'open', checks: 'passing', review: null } });
    await t.sources.githubTick();
    assert.equal(t.emitted[0]?.summary, 'CI red on BE #5');
  });

  it('the approved event carries the approval count', async () => {
    const url = 'https://github.com/o/ms-admin-cf-backend/pull/5';
    const t = setup({ signals: async () => ({ [url]: { checks: 'passing', reviewDecision: 'approved', approvals: ['ann'], needed: 2 } }) });
    t.cache.set('github', { [url]: { status: 'open', checks: 'passing', review: 'none' } });
    await t.sources.githubTick();
    assert.equal(t.emitted.find((event) => event.kind === 'github.approved')?.summary, 'BE #5 of QRD-1 approved (1/2 approvals)');
  });

  it('skips Discord messages Duet posted itself', async () => {
    const t = setup();
    t.setThreads([thread('m0')]);
    await t.sources.discordTick();
    t.setThreads([thread('m-duet')]);
    await t.sources.discordTick();
    assert.equal(t.emitted.length, 0);
    t.setThreads([thread('m2')]);
    await t.sources.discordTick();
    assert.equal(t.emitted.length, 1);
    assert.equal(t.emitted[0].kind, 'discord.message');
  });

  it('a new QA REVISION comment emits qa-comment:<id> and feeds the bug signal; the first read only notes where it stands', async () => {
    const t = setup();
    t.comments['QRD-1'] = [{ id: '100', created: '2026-12-01' }];
    await t.sources.jiraTick([{ key: 'QRD-1', status: 'In Progress' }]);
    assert.equal(t.emitted.length, 0);
    t.comments['QRD-1'] = [{ id: '100', created: '2026-12-01' }, { id: '101', created: '2026-12-03' }];
    await t.sources.jiraTick([{ key: 'QRD-1', status: 'In Progress' }]);
    assert.deepEqual(t.emitted.map((event) => [event.kind, event.dedupKey]), [['jira.qa-comment', 'qa-comment:101']]);
    assert.deepEqual(await t.sources.qaCommentSignals(), [{ key: 'QRD-1', id: '101' }]);
    t.setNow(new Date('2026-12-06T02:00:00Z'));
    assert.deepEqual(await t.sources.qaCommentSignals(), []);
  });

  it('turn ends of Review- and Judge- sessions are quiet: on the timeline, no Duet wake', async () => {
    for (const [title, quiet] of [['Review-QRD-1', true], ['Judge-2026-12-03', true], ['Task-QRD-1', false]] as const) {
      const t = setup({ session: async () => ({ title, ticketKey: 'QRD-1', statusDetail: 'boom' }) });
      await t.sources.turnEnded({ sessionId: 's', ticketKey: 'QRD-1', failed: false });
      await t.sources.turnEnded({ sessionId: 's', ticketKey: 'QRD-1', failed: true });
      assert.equal(t.emitted.length, 2);
      for (const event of t.emitted) assert.equal((event.payload as { quiet?: boolean }).quiet === true, quiet, title);
    }
  });
});

describe('ownMessage', () => {
  it('a follow-up posted by the own broadcast webhook belongs to the developer, not news', () => {
    assert.equal(ownMessage({ mine: false, webhookId: 'w1' }, 'w1'), true);
    assert.equal(ownMessage({ mine: false, webhookId: 'w2' }, 'w1'), false);
    assert.equal(ownMessage({ mine: false }, null), false);
    assert.equal(ownMessage({ mine: true }, null), true);
  });
});
