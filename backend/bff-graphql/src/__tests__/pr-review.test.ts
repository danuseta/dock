import assert from 'node:assert';
import test from 'node:test';
import type { ThreadMessage, ThreadRow } from '../integrations/discord-threads';
import { ago, buildPrReview, requiredApprovals, samePerson, standingVotes, type PrReviewInput, type PullReviewState } from '../integrations/pr-review';

const NOW = new Date('2026-12-09T12:00:00.000Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3600_000).toISOString();
const ME = 'me-id';

const message = (author: string, text: string, hours: number, extra: Partial<ThreadMessage> = {}): ThreadMessage => ({
  id: `${author}-${hours}`, authorId: `${author}-id`, author, avatar: '', mine: author === 'Danu', at: hoursAgo(hours), text, mentions: [], attachments: [], ...extra,
});

const row = (id: string, extra: Partial<ThreadRow> = {}): ThreadRow => ({
  version: 10, id, channelId: 'c', channel: 'pull-request', kind: 'pr', title: `QRD-${id} Some change`, url: `https://discord.com/channels/g/${id}`,
  state: 'NOT_YOURS', why: '', needsYou: false, createdBy: 'Aken Setiawan', createdById: 'aken-id', createdByAvatar: null, createdAt: hoursAgo(30),
  lastActivity: hoursAgo(1), lastMessageId: null, messageCount: 1, tags: [], slots: 2, tickets: [`QRD-${id}`], prs: [`https://github.com/o/r/pull/${id}`],
  posterPrs: [`https://github.com/o/r/pull/${id}`], claim: null, ownClaim: null, onIt: [], claimerRepliedAt: null, mentionedAt: null, repliedAt: null, messages: [], ...extra,
});

const pull = (id: string, extra: Partial<PullReviewState> = {}): PullReviewState => ({
  url: `https://github.com/o/r/pull/${id}`, state: 'open', draft: false, mergeable: true, headSha: 'head', updatedAt: hoursAgo(1), author: 'aken', checks: 'passing', reviews: [], ...extra,
});

const input = (rows: ThreadRow[], pulls: PullReviewState[], extra: Partial<PrReviewInput> = {}): PrReviewInput => ({
  rows, me: { discordId: ME, webhookId: 'hook', githubLogin: 'danuseta' }, pulls: Object.fromEntries(pulls.map((item) => [item.url, item])),
  tickets: new Map(), autoReviews: new Map(), isSettled: (status) => status === 'Done', now: NOW, ...extra,
});

test('ago reads minutes, hours and days', () => {
  assert.strictEqual(ago(hoursAgo(0), NOW), 'just now');
  assert.strictEqual(ago(new Date(NOW.getTime() - 40 * 60_000).toISOString(), NOW), '40m ago');
  assert.strictEqual(ago(hoursAgo(18), NOW), '18h ago');
  assert.strictEqual(ago(hoursAgo(30), NOW), 'a day ago');
  assert.strictEqual(ago(hoursAgo(50), NOW), '2 days ago');
});

test('required approvals follow the ask, then the type', () => {
  const base = { slots: 2, title: 'QRD-1 Thing', messages: [], tags: [] };
  assert.strictEqual(requiredApprovals({ ...base, slots: 1 }, []), 1);
  assert.strictEqual(requiredApprovals({ ...base, title: '[UAT Fix] QRD-1 Copy' }, []), 1);
  assert.strictEqual(requiredApprovals({ ...base, title: '[HOTFIX] QRD-1 Copy' }, []), 1);
  assert.strictEqual(requiredApprovals(base, ['Bug']), 1);
  assert.strictEqual(requiredApprovals(base, ['Story']), 2);
  assert.strictEqual(requiredApprovals(base, [null]), 2, 'an unknown type asks for two');
  assert.strictEqual(requiredApprovals({ ...base, messages: [message('Aken', '@ITteam -2 thanks', 2)] }, ['Bug']), 2, 'an explicit -2 wins over the type');
});

test('standing votes keep the latest vote and drop dismissed ones', () => {
  const votes = standingVotes([
    { login: 'Alvin', state: 'CHANGES_REQUESTED', at: hoursAgo(5), commitId: 'a' },
    { login: 'alvin', state: 'APPROVED', at: hoursAgo(2), commitId: 'b' },
    { login: 'yusril', state: 'APPROVED', at: hoursAgo(3), commitId: 'b' },
    { login: 'yusril', state: 'DISMISSED', at: hoursAgo(1), commitId: 'b' },
    { login: 'indra', state: 'COMMENTED', at: hoursAgo(1), commitId: 'b' },
  ]);
  assert.deepStrictEqual([...votes.keys()], ['alvin']);
  assert.strictEqual(votes.get('alvin')?.state, 'APPROVED');
});

test('a GitHub login matches the Discord name it contains', () => {
  assert.ok(samePerson('alvintheo', 'Alvin'));
  assert.ok(samePerson('yusril-izza', 'Yusril Izza'));
  assert.ok(!samePerson('aken', 'Alvin'));
});

test('waiting on you: asked or said on it, without my approval, longest wait first', () => {
  const claimed = row('1', { ownClaim: { messageId: 'm', authorId: ME, author: 'Danu', mine: true, at: hoursAgo(1) }, state: 'YOURS_IN_PROGRESS' });
  const asked = row('2', { state: 'REVIEW_ASKED', why: 'Aken asked you', mentionedAt: hoursAgo(5) });
  const approved = row('3', { state: 'REVIEW_ASKED', why: 'Aken asked you', mentionedAt: hoursAgo(5) });
  const notMine = row('4', { state: 'NOT_YOURS' });
  const result = buildPrReview(input([claimed, asked, approved, notMine], [
    pull('1'), pull('2'), pull('3', { reviews: [{ login: 'danuseta', state: 'APPROVED', at: hoursAgo(2), commitId: 'head' }] }), pull('4'),
  ]));
  assert.deepStrictEqual(result.waitingOnYou.map((item) => item.id), ['2', '1']);
  assert.strictEqual(result.waitingOnYou[1].sentence, 'You said on it 1h ago and have not reviewed yet. 0 of 2 approved.');
  assert.strictEqual(result.waitingOnYou[0].sentence, 'Aken asked you 5h ago. 0 of 2 approved.');
  assert.strictEqual(result.waitingOnYou[0].linkLabel, 'Open PR');
  assert.strictEqual(result.waitingOnYou[0].link, 'https://github.com/o/r/pull/2');
  assert.strictEqual(result.waitingOnYou[0].title, 'Some change');
  assert.strictEqual(result.waitingOnYou[0].initials, 'AS');
});

test('waiting on you names my requested changes after a push, the DOCK verdict and an LGTM without approval', () => {
  const pushed = row('5', { state: 'REVIEW_ASKED', why: 'Aken asked you', mentionedAt: hoursAgo(48), messages: [message('Alvin', 'lgtm', 3)] });
  const waiting = row('6', { state: 'REVIEW_ASKED', why: 'Aken asked you', mentionedAt: hoursAgo(2) });
  const result = buildPrReview(input([pushed, waiting], [
    pull('5', { headSha: 'new', mergeable: false, reviews: [{ login: 'danuseta', state: 'CHANGES_REQUESTED', at: hoursAgo(26), commitId: 'old' }] }),
    pull('6', { reviews: [{ login: 'danuseta', state: 'CHANGES_REQUESTED', at: hoursAgo(1), commitId: 'head' }] }),
  ], { autoReviews: new Map([['https://github.com/o/r/pull/5', { status: 'blockers', round: 3 }]]) }));
  assert.deepStrictEqual(result.waitingOnYou.map((item) => item.id), ['5'], 'changes I asked on the current head wait on the author');
  assert.strictEqual(result.waitingOnYou[0].sentence, 'You asked for changes a day ago and Aken Setiawan pushed again since. DOCK found blockers in round 3. Has a merge conflict. Alvin wrote LGTM in Discord without a GitHub approval. 0 of 2 approved.');
  assert.ok(result.waitingOnYou[0].overdue);
});

test('yours waiting on others says who approved and who said on it', () => {
  const mine = row('7', {
    createdBy: 'M Danu Seta W', createdById: 'hook', createdAt: hoursAgo(20), state: 'WAITING_ON_REPORTER', onIt: ['Alvin', 'Yusril'],
    messages: [message('Alvin', 'on it', 19), message('Yusril', 'on it', 20)],
  });
  const result = buildPrReview(input([mine], [pull('7', { author: 'danuseta', reviews: [{ login: 'alvintheo', state: 'APPROVED', at: hoursAgo(18), commitId: 'head' }] })]));
  assert.strictEqual(result.yoursWaiting.length, 1);
  const item = result.yoursWaiting[0];
  assert.strictEqual(item.sentence, 'Alvin approved 18h ago. Yusril said on it 20h ago and has not reviewed. 1 of 2.');
  assert.strictEqual(item.approvals, 1);
  assert.strictEqual(item.required, 2);
  assert.strictEqual(item.linkLabel, 'Thread');
  assert.strictEqual(item.link, mine.url);
});

test('yours with enough approvals leaves the page; a settled ticket or merged pull leaves too', () => {
  const done = row('8', { createdById: ME, title: '[UAT Fix] QRD-8 Copy' });
  const settled = row('9', { createdById: ME });
  const merged = row('10', { createdById: ME });
  const result = buildPrReview(input([done, settled, merged], [
    pull('8', { author: 'danuseta', reviews: [{ login: 'indra', state: 'APPROVED', at: hoursAgo(3), commitId: 'head' }] }),
    pull('9', { author: 'danuseta' }),
    pull('10', { author: 'danuseta', state: 'merged' }),
  ], { tickets: new Map([['QRD-9', { status: 'Done', issueType: 'Story' }]]) }));
  assert.deepStrictEqual(result, { waitingOnYou: [], yoursWaiting: [], yoursComments: [] });
});

test('yours with comments: changes requested, comments on the head and a conflict', () => {
  const changes = row('11', { createdById: ME, createdAt: hoursAgo(10) });
  const conflict = row('12', { createdById: ME, createdAt: hoursAgo(40) });
  const result = buildPrReview(input([changes, conflict], [
    pull('11', { author: 'danuseta', reviews: [
      { login: 'yusril', state: 'COMMENTED', at: hoursAgo(5), commitId: 'head' },
      { login: 'yusril', state: 'COMMENTED', at: hoursAgo(4), commitId: 'head' },
      { login: 'alvin', state: 'COMMENTED', at: hoursAgo(9), commitId: 'old' },
    ] }),
    pull('12', { author: 'danuseta', mergeable: false, checks: 'failing', reviews: [{ login: 'indra', state: 'CHANGES_REQUESTED', at: hoursAgo(6), commitId: 'head' }] }),
  ]));
  assert.deepStrictEqual(result.yoursComments.map((item) => item.id), ['12', '11']);
  assert.strictEqual(result.yoursComments[0].sentence, 'indra asked for changes 6h ago. Has a merge conflict. CI is failing. 0 of 2 approved.');
  assert.strictEqual(result.yoursComments[1].sentence, 'yusril left 2 comments 4h ago. 0 of 2 approved.');
  assert.strictEqual(result.yoursComments[1].waitingSince, hoursAgo(5));
  assert.strictEqual(result.yoursWaiting.length, 0);
});

test('yours with comments and yours waiting carry the DOCK verdict', () => {
  const comments = row('13', { createdById: ME, createdAt: hoursAgo(10) });
  const waiting = row('14', { createdById: ME, createdAt: hoursAgo(10) });
  const result = buildPrReview(input([comments, waiting], [
    pull('13', { author: 'danuseta', mergeable: false }),
    pull('14', { author: 'danuseta' }),
  ], { autoReviews: new Map([
    ['https://github.com/o/r/pull/13', { status: 'blockers', round: 2 }],
    ['https://github.com/o/r/pull/14', { status: 'lgtm', round: 4 }],
  ]) }));
  assert.strictEqual(result.yoursComments[0].sentence, 'DOCK found blockers in round 2. Has a merge conflict. 0 of 2 approved.');
  assert.strictEqual(result.yoursWaiting[0].sentence, 'Nobody said on it yet. DOCK approved round 4. 0 of 2.');
});

test('every card carries the combined checks of its open pulls', () => {
  const states = ['passing', 'pending', 'failing', 'none'] as const;
  const rows = states.map((_, index) => row(`2${index}`, { state: 'REVIEW_ASKED', why: 'Aken asked you', mentionedAt: hoursAgo(5) }));
  const result = buildPrReview(input(rows, states.map((checks, index) => pull(`2${index}`, { checks }))));
  assert.deepStrictEqual(result.waitingOnYou.map((item) => [item.id, item.checks]), states.map((checks, index) => [`2${index}`, checks]));
  const noPull = buildPrReview(input([row('30', { state: 'REVIEW_ASKED', why: 'Aken asked you', mentionedAt: hoursAgo(5) })], []));
  assert.strictEqual(noPull.waitingOnYou[0].checks, 'none');
  const mixed = row('31', { createdById: ME, posterPrs: ['https://github.com/o/r/pull/31', 'https://github.com/o/r/pull/32'] });
  const both = buildPrReview(input([mixed], [pull('31', { author: 'danuseta', checks: 'passing' }), pull('32', { author: 'danuseta', checks: 'pending' })]));
  assert.strictEqual(both.yoursWaiting[0].checks, 'pending');
});

test('every card links the thread and the pull request', () => {
  const asked = row('40', { state: 'REVIEW_ASKED', why: 'Aken asked you', mentionedAt: hoursAgo(5) });
  const comments = row('41', { createdById: ME, createdAt: hoursAgo(10) });
  const waiting = row('42', { createdById: ME, createdAt: hoursAgo(10) });
  const result = buildPrReview(input([asked, comments, waiting], [
    pull('40'), pull('41', { author: 'danuseta', mergeable: false }), pull('42', { author: 'danuseta' }),
  ]));
  for (const [section, id] of [[result.waitingOnYou, '40'], [result.yoursComments, '41'], [result.yoursWaiting, '42']] as const) {
    assert.strictEqual(section[0].threadUrl, `https://discord.com/channels/g/${id}`);
    assert.strictEqual(section[0].prUrl, `https://github.com/o/r/pull/${id}`);
  }
  assert.strictEqual(result.yoursWaiting[0].link, waiting.url);
  const noPr = buildPrReview(input([row('43', { state: 'REVIEW_ASKED', why: 'Aken asked you', mentionedAt: hoursAgo(5), prs: [], posterPrs: [] })], []));
  assert.strictEqual(noPr.waitingOnYou[0].prUrl, null);
  assert.strictEqual(noPr.waitingOnYou[0].threadUrl, 'https://discord.com/channels/g/43');
});

test('GitHub reviews come from one cache entry, refreshed at most every five minutes, and an unchanged pull costs one request', async () => {
  const { GitHubClient, GitHubService } = await import('../integrations/github');
  const cache = new Map<string, unknown>();
  const storage = { getCache: async (_: string, key: string) => cache.get(key) ?? null, upsertCache: async (_: string, key: string, value: unknown) => { cache.set(key, value); } };
  let clock = 1_000_000;
  const calls = { status: 0, reviews: 0, checks: 0 };
  const saved = { status: GitHubClient.prototype.getPRStatus, reviews: GitHubClient.prototype.getReviews, checks: GitHubClient.prototype.getChecks };
  GitHubClient.prototype.getPRStatus = (async (_o: string, _r: string, number: number) => { calls.status += 1; return { state: number === 2 ? 'closed' : 'open', merged: number === 2, mergeable: true, head: { sha: 'h' }, updated_at: 'u', user: { login: 'aken' } }; }) as never;
  GitHubClient.prototype.getReviews = (async () => { calls.reviews += 1; return [{ user: { login: 'alvin' }, state: 'APPROVED', submitted_at: hoursAgo(1), commit_id: 'h' }]; }) as never;
  GitHubClient.prototype.getChecks = (async () => { calls.checks += 1; return 'passing'; }) as never;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  try {
    const service = new GitHubService(storage as never, { now: () => clock });
    const prs = [1, 2].map((number) => ({ url: `https://github.com/o/r/pull/${number}`, owner: 'o', repo: 'r', number }));
    assert.deepStrictEqual(await service.getPullReviews('pat', prs), { at: null, pulls: {} });
    await settle();
    assert.deepStrictEqual(calls, { status: 2, reviews: 1, checks: 1 }, 'a closed pull is not asked for reviews');
    const first = await service.getPullReviews('pat', prs);
    assert.deepStrictEqual(first.pulls['https://github.com/o/r/pull/1'].reviews, [{ login: 'alvin', state: 'APPROVED', at: hoursAgo(1), commitId: 'h' }]);
    for (let open = 0; open < 5; open += 1) await service.getPullReviews('pat', prs);
    await settle();
    assert.deepStrictEqual(calls, { status: 2, reviews: 1, checks: 1 }, 'opening the page again asks GitHub nothing');
    clock += 6 * 60_000;
    await service.getPullReviews('pat', prs);
    await settle();
    assert.deepStrictEqual(calls, { status: 3, reviews: 1, checks: 1 }, 'after five minutes the unchanged open pull costs one request and the closed one none');
  } finally {
    GitHubClient.prototype.getPRStatus = saved.status;
    GitHubClient.prototype.getReviews = saved.reviews;
    GitHubClient.prototype.getChecks = saved.checks;
  }
});
