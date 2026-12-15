import assert from 'node:assert';
import test from 'node:test';
import { AutoReview, DEFAULT_REVIEW_POST_TEMPLATE, ENDED_DETAIL, LIMIT_DETAIL, MAX_REVIEW_RETRIES, callName, markerVerdict, DEFAULT_REVIEW_REPLY_TEMPLATE, ON_IT_WINDOW_MS, WAITING_SKILL, fillTemplate, isMessageSetting, messageFormat, reviewTemplateValues, answeredFindings, currentReviews, reviewBody, reviewMarker, reviewPost, reviewPrompt, TEXT_DISAGREES, AUTHOR_ARGUED, ARGUMENT_ACCEPTED, FOLLOW_UP, textDisagrees, withMarker, type AutoReviewDeps, type AutoReviewRecord, type AutoReviewSettings, type PushMessage } from '../integrations/auto-review';
import { DISCORD_CLOSE, DISCORD_OPEN, type DiscordPostFiles } from '../integrations/discord-post';
import { sortThread } from '../integrations/discord-reader';
import type { ThreadRow } from '../integrations/discord-threads';
import type { Orchestration } from '../integrations/orchestrator';

const NOW = new Date('2026-10-27T03:00:00.000Z');
const PR = 'https://github.com/qonekid/ms-admin-worker-backend/pull/412';

const row = (extra: Partial<ThreadRow> = {}): ThreadRow => ({
  version: 1, id: 't1', channelId: 'c1', channel: 'pr-review', kind: 'pr', title: 'QRD-1473 size column', url: 'https://discord.com/channels/g/t1',
  state: 'FLOW_1', why: '', needsYou: false, createdBy: 'Indra', createdByAvatar: null, createdAt: NOW.toISOString(), lastActivity: NOW.toISOString(), lastMessageId: null,
  messageCount: 2, tags: [], slots: 2, tickets: ['QRD-1473'], prs: [`${PR}/files`],
  claim: { messageId: 'm2', authorId: 'me', author: 'Danu', mine: true, at: new Date(NOW.getTime() - 60_000).toISOString() },
  ownClaim: { messageId: 'm2', authorId: 'me', author: 'Danu', mine: true, at: new Date(NOW.getTime() - 60_000).toISOString() },
  onIt: ['Danu'], claimerRepliedAt: null, mentionedAt: null, repliedAt: null, messages: [], ...extra,
});

const SETTINGS: AutoReviewSettings = { enabled: true, autoLgtm: false, post: true, postDelayMinutes: 2, reReviewOnCommit: true, reReviewWaitMinutes: 10, maxRounds: 3, message: { format: 'template', skill: 'review-message', template: DEFAULT_REVIEW_POST_TEMPLATE } };

function world(options: { enabled?: boolean; autoLgtm?: boolean; rows?: ThreadRow[]; open?: boolean; headSha?: string; approve?: boolean; failOpen?: boolean } = {}) {
  const records: AutoReviewRecord[] = [];
  const opened: Array<{ key: string; prompt: string }> = [];
  const approved: string[] = [];
  const pushes: PushMessage[] = [];
  const busy = new Set<string>();
  const retriggers = new Map<string, Date>();
  let n = 0;
  const deps: AutoReviewDeps = {
    settings: async () => ({ ...SETTINGS, enabled: options.enabled ?? true, autoLgtm: options.autoLgtm ?? false }),
    rows: async () => options.rows ?? [row()],
    pull: async () => ({ open: options.open ?? true, headSha: options.headSha ?? 'abc1234' }),
    commitAt: async () => null,
    get: async (id) => records.find((record) => record.id === id) ?? null,
    duePosts: async (now) => records.filter((record) => record.postStatus === 'pending' && record.postAt && record.postAt <= now),
    latest: async (prUrl) => [...records].reverse().find((record) => record.prUrl === prUrl) ?? null,
    running: async (key) => [...records].reverse().find((record) => record.ticketKey === key && record.status === 'running') ?? null,
    staleRunning: async (before) => records.filter((record) => record.status === 'running' && record.startedAt < before),
    sessionIdle: async (sessionId) => !busy.has(sessionId),
    create: async (data) => { if (records.some((item) => item.prUrl === data.prUrl && item.headSha === data.headSha)) throw new Error('Unique constraint failed on the fields: (`prUrl`,`headSha`)'); const record: AutoReviewRecord = { id: `r${(n += 1)}`, sessionId: null, status: 'running', detail: null, finishedAt: null, postStatus: null, postAt: null, postText: null, postMessageId: null, postDetail: null, postImages: null, ...data }; records.push(record); return record; },
    update: async (id, data) => { Object.assign(records.find((record) => record.id === id) as AutoReviewRecord, data); },
    updatePending: async (id, data) => {
      const record = records.find((item) => item.id === id);
      if (record?.postStatus !== 'pending') return false;
      Object.assign(record, data);
      return true;
    },
    updateWaitingSkill: async (id, data) => {
      const record = records.find((item) => item.id === id);
      if (record?.postStatus !== 'pending' || record.postDetail !== WAITING_SKILL) return false;
      Object.assign(record, data);
      return true;
    },
    openReview: async (key, prompt) => { if (options.failOpen) throw new Error('No slot'); opened.push({ key, prompt }); return `s${opened.length}`; },
    approve: async (key) => { approved.push(key); return options.approve ?? true; },
    push: async (message) => { pushes.push(message); },
    owner: async () => ({ discordUserId: '111', webhookUrl: 'https://discord.com/api/webhooks/9/hook', name: 'Danu' }),
    postDiscord: async () => ({ id: 'msg1', skipped: [] }),
    newestReply: async () => null,
    skills: async () => ['review-message'],
    imageRoot: async (key) => `/evidence/${key}/screenshots`,
    retriggeredAt: async (threadId) => retriggers.get(threadId) ?? null,
    markRetriggered: async (threadId, at) => { retriggers.set(threadId, at); },
    now: () => NOW,
  };
  return { review: new AutoReview(deps), records, opened, approved, pushes, deps, busy, retriggers };
}

const verdict = (extra: Partial<Orchestration> = {}) => ({
  key: 'QRD-1473', kind: 'review', verdict: 'approve', findings: [], updatedAt: new Date(NOW.getTime() + 600_000).toISOString(), ...extra,
}) as unknown as Orchestration;

test('the owner\'s on it in a pr-review thread starts one Review session for the pull request; the setting off or another person does nothing', async () => {
  const on = world();
  assert.strictEqual(await on.review.tick(), 1);
  assert.deepStrictEqual(on.records.map((record) => [record.prUrl, record.headSha, record.ticketKey, record.sessionId]), [[PR, 'abc1234', 'QRD-1473', 's1']]);
  assert.strictEqual(on.opened[0].key, 'QRD-1473');
  assert.strictEqual(on.opened[0].prompt, reviewPrompt('QRD-1473', [PR], 'https://discord.com/channels/g/t1'));
  assert.match(on.opened[0].prompt, /Jangan komentar di PR, Jira, atau Discord/);
  assert.strictEqual(await on.review.tick(), 0, 'a second look, or the same on it again, starts nothing');

  for (const quiet of [
    world({ enabled: false }),
    world({ rows: [row({ claim: { messageId: 'm2', authorId: 'x', author: 'Aken', mine: false, at: NOW.toISOString() }, ownClaim: null })] }),
    world({ rows: [row({ kind: 'bug' })] }),
    world({ rows: [row({ ownClaim: { messageId: 'm2', authorId: 'me', author: 'Danu', mine: true, at: new Date(NOW.getTime() - ON_IT_WINDOW_MS - 1).toISOString() } })] }),
    world({ rows: [row({ tickets: [] })] }),
    world({ open: false }),
  ]) {
    assert.strictEqual(await quiet.review.tick(), 0);
    assert.strictEqual(quiet.opened.length, 0);
  }
});

test("a second reviewer saying on it later does not stop the review, and the 72 h window counts from the owner's on it", async () => {
  const later = { messageId: 'm3', authorId: 'x', author: 'Aken', mine: false, at: NOW.toISOString() };
  const w = world({ rows: [row({ claim: later })] });
  assert.strictEqual(await w.review.tick(), 1);
  assert.strictEqual(w.review.skipReason('t1'), null);

  const old = new Date(NOW.getTime() - ON_IT_WINDOW_MS - 1).toISOString();
  const stale = world({ rows: [row({ claim: later, ownClaim: { messageId: 'm2', authorId: 'me', author: 'Danu', mine: true, at: old } })] });
  assert.strictEqual(await stale.review.tick(), 0, "the other reviewer's fresh on it does not restart the window");
  assert.strictEqual(stale.review.skipReason('t1'), 'older than 72 h');
});

test("a thread whose messages carry no pull request link reviews the ticket's open pull requests", async () => {
  const w = world({ rows: [row({ prs: [] })] });
  w.deps.ticketPulls = async (key) => (key === 'QRD-1473' ? [PR, 'https://github.com/o/r/issues/2'] : []);
  assert.strictEqual(await w.review.tick(), 1);
  assert.deepStrictEqual(w.records.map((record) => record.prUrl), [PR]);
  const none = world({ rows: [row({ prs: [] })] });
  none.deps.ticketPulls = async () => [];
  await none.review.tick();
  assert.strictEqual(none.review.skipReason('t1'), 'no pull request link');
});

test('a skipped pull request thread records why', async () => {
  const reasonOf = async (options: Parameters<typeof world>[0], extra: Partial<ThreadRow> = {}) => {
    const w = world({ ...options, rows: [row(extra)] });
    await w.review.tick();
    return w.review.skipReason('t1');
  };
  assert.strictEqual(await reasonOf({}, { tickets: [] }), 'no ticket key');
  assert.strictEqual(await reasonOf({}, { prs: [] }), 'no pull request link');
  assert.strictEqual(await reasonOf({ open: false }), 'pull request closed');

  const same = world();
  await same.review.tick();
  same.records[0].startedAt = new Date(NOW.getTime() - 3_600_000);
  same.records[0].headSha = 'abc1234';
  same.busy.add('s1');
  same.deps.rows = async () => [row({ ownClaim: { messageId: 'm9', authorId: 'me', author: 'Danu', mine: true, at: new Date(NOW.getTime() - 60_000).toISOString() } })];
  await same.review.tick();
  assert.strictEqual(same.review.skipReason('t1'), 'same head commit, already reviewed');

  const noSlot = world({ failOpen: true });
  await noSlot.review.tick();
  assert.strictEqual(noSlot.review.skipReason('t1'), 'session did not start: No slot');

  const older = world({ rows: [row({ ownClaim: undefined as unknown as ThreadRow['ownClaim'] })] });
  assert.strictEqual(await older.review.tick(), 1, 'a row stored before ownClaim falls back to its own claim');

  const failing = world();
  failing.deps.pull = async () => { throw new Error('rate limit'); };
  await failing.review.tick();
  assert.strictEqual(failing.review.skipReason('t1'), 'GitHub fetch failed');
});

test('a new on it on a new head commit opens a new arena; a new on it on the same commit does not review it again', async () => {
  const w = world();
  await w.review.tick();
  w.records[0].startedAt = new Date(NOW.getTime() - 30 * 60_000);
  const later = world({ headSha: 'def5678' });
  later.records.push(...w.records);
  later.busy.add('s1');
  assert.strictEqual(await later.review.tick(), 1, 'the on it at 02:59 is newer than the review at 02:30, and the head moved');
  const same = world();
  same.records.push({ ...w.records[0] });
  same.busy.add('s1');
  assert.strictEqual(await same.review.tick(), 0, 'same head commit');
  const stale = world({ headSha: 'def5678' });
  stale.records.push({ ...w.records[0], startedAt: NOW });
  assert.strictEqual(await stale.review.tick(), 0, 'the head moved while the review of the earlier head is still running');
});

test('a session that cannot start is recorded as failed', async () => {
  const w = world({ failOpen: true });
  assert.strictEqual(await w.review.tick(), 0);
  assert.strictEqual(w.records[0].status, 'failed');
  assert.strictEqual(w.records[0].detail, 'No slot');
});

test('a clean verdict is LGTM\'d like the button when the owner allows it, and the owner is told; otherwise it waits for the owner', async () => {
  const auto = world({ autoLgtm: true });
  await auto.review.tick();
  await auto.review.ledger(verdict());
  assert.deepStrictEqual(auto.approved, ['QRD-1473']);
  assert.strictEqual(auto.records[0].status, 'lgtm');
  assert.strictEqual(auto.pushes[0].title, 'QRD-1473: auto LGTM');
  await auto.review.ledger(verdict());
  assert.strictEqual(auto.approved.length, 1, 'the ledger the LGTM pushes back does not approve twice');

  const manual = world();
  await manual.review.tick();
  await manual.review.ledger(verdict());
  assert.deepStrictEqual(manual.approved, []);
  assert.strictEqual(manual.records[0].status, 'clean');

  const failing = world({ autoLgtm: true, approve: false });
  await failing.review.tick();
  await failing.review.ledger(verdict());
  assert.strictEqual(failing.records[0].status, 'clean');
  assert.strictEqual(failing.pushes[0].title, 'QRD-1473: LGTM failed');
});

test('a verdict written while the review session still runs waits for the session to end, and the last one decides (QRD-1702)', async () => {
  const w = world({ autoLgtm: true });
  await w.review.tick();
  const session = w.records[0].sessionId!;
  w.busy.add(session);
  await w.review.ledger(verdict());
  assert.deepStrictEqual(w.approved, [], 'the runner approve is not acted on while the lead still works');
  assert.strictEqual(w.records[0].status, 'running');
  await w.review.ledger(verdict({ verdict: 'request-change' } as Partial<Orchestration>));
  await w.review.tick();
  assert.strictEqual(w.records[0].status, 'running', 'still running: nothing decided');
  w.busy.delete(session);
  await w.review.tick();
  assert.deepStrictEqual(w.approved, [], 'no LGTM for a review that ended on request change');
  assert.deepStrictEqual([w.records[0].status, w.records[0].detail], ['blockers', 'Request change']);
});

test('a blocker or a request change is handed to the owner; a resolved blocker does not count; other ledgers are ignored', async () => {
  const blocked = world({ autoLgtm: true });
  await blocked.review.tick();
  await blocked.review.ledger(verdict({ findings: [
    { at: '', severity: 'blocker', text: 'No tooltip', resolvedAt: null, resolvedWhy: null },
    { at: '', severity: 'blocker', text: 'Old', resolvedAt: '2026-10-27', resolvedWhy: 'fixed' },
  ] } as Partial<Orchestration>));
  assert.deepStrictEqual(blocked.approved, []);
  assert.deepStrictEqual([blocked.records[0].status, blocked.records[0].detail, blocked.pushes[0].title], ['blockers', '1 blocker', 'QRD-1473: 1 blocker']);

  const change = world({ autoLgtm: true });
  await change.review.tick();
  await change.review.ledger(verdict({ verdict: 'request-change' } as Partial<Orchestration>));
  assert.strictEqual(change.records[0].detail, 'Request change');

  const ignored = world({ autoLgtm: true });
  await ignored.review.tick();
  await ignored.review.ledger(verdict({ kind: 'build' } as Partial<Orchestration>));
  await ignored.review.ledger(verdict({ verdict: null } as Partial<Orchestration>));
  await ignored.review.ledger(verdict({ updatedAt: new Date(NOW.getTime() - 3_600_000).toISOString() }));
  await ignored.review.ledger(verdict({ key: 'QRD-9' }));
  assert.strictEqual(ignored.records[0].status, 'running');
  assert.deepStrictEqual(ignored.approved, []);
});

test('a ledger write during a later round keeps the round running while its verdict is the one left from the round before; the new approve is LGTM\'d', async () => {
  const w = world({ autoLgtm: true });
  await w.review.tick();
  const before = new Date(NOW.getTime() - 3_600_000).toISOString();
  const blocker = { at: before, severity: 'blocker', text: 'No crumb', resolvedAt: null, resolvedWhy: null };
  await w.review.ledger(verdict({ verdict: 'request-change', verdictAt: before, findings: [blocker] } as Partial<Orchestration>));
  assert.strictEqual(w.records[0].status, 'running', 'the old verdict does not settle the new round');
  assert.deepStrictEqual(w.pushes, []);
  await w.review.ledger(verdict({ verdictAt: new Date(NOW.getTime() + 600_000).toISOString(), findings: [{ ...blocker, resolvedAt: '2026-11-24', resolvedWhy: 'fixed' }] } as Partial<Orchestration>));
  assert.deepStrictEqual(w.approved, ['QRD-1473']);
  assert.strictEqual(w.records[0].status, 'lgtm');
});

const FE = 'https://github.com/qonekid/ms-client-dashboard-frontend/pull/88';

test('a thread with a BE and an FE pull request starts one Review session for both, and its verdict settles both records', async () => {
  const w = world({ autoLgtm: true, rows: [row({ prs: [`${PR}/files`, FE, PR] })] });
  assert.strictEqual(await w.review.tick(), 1);
  assert.strictEqual(w.opened.length, 1, 'one session for the ticket');
  assert.strictEqual(w.opened[0].prompt, reviewPrompt('QRD-1473', [PR, FE], 'https://discord.com/channels/g/t1'));
  assert.deepStrictEqual(w.records.map((record) => [record.prUrl, record.sessionId]), [[PR, 's1'], [FE, 's1']]);
  await w.review.ledger(verdict());
  assert.deepStrictEqual(w.approved, ['QRD-1473'], 'one LGTM for the ticket');
  assert.deepStrictEqual(w.records.map((record) => record.status), ['lgtm', 'lgtm']);
  assert.strictEqual(w.pushes.length, 1);

  const failing = world({ failOpen: true, rows: [row({ prs: [PR, FE] })] });
  assert.strictEqual(await failing.review.tick(), 0);
  assert.deepStrictEqual(failing.records.map((record) => record.status), ['failed', 'failed']);
});

test('the Agents list drops an auto review the pull request has moved past, keeps a running one and one GitHub cannot be asked about', async () => {
  const BE = 'https://github.com/qonekid/ms-admin-worker-backend/pull/1307';
  const FE = 'https://github.com/qonekid/ms-client-dashboard-frontend/pull/1081';
  const MERGED = 'https://github.com/qonekid/ms-client-dashboard-frontend/pull/1000';
  const DOWN = 'https://github.com/qonekid/ms-admin-worker-backend/pull/9';
  const asked: string[] = [];
  const pull: AutoReviewDeps['pull'] = async (owner, repo, number) => {
    asked.push(`${repo}#${number}`);
    if (number === 9) throw new Error('GitHub token is not configured in Settings');
    if (number === 1000) return { open: false, headSha: 'm1' };
    return { open: true, headSha: number === 1307 ? 'a28502d' : 'e25f2ad' };
  };
  const rows = [
    { id: 'pushed-past', prUrl: BE, headSha: '4adfd14', status: 'blockers' },
    { id: 'same-head', prUrl: FE, headSha: 'e25f2ad', status: 'blockers' },
    { id: 'running', prUrl: BE, headSha: 'a28502d', status: 'running' },
    { id: 'merged', prUrl: MERGED, headSha: 'm1', status: 'lgtm' },
    { id: 'unknown', prUrl: DOWN, headSha: 'x', status: 'clean' },
  ];
  assert.deepStrictEqual((await currentReviews(rows, pull)).map((item) => item.id), ['same-head', 'running', 'unknown']);
  assert.deepStrictEqual(asked.sort(), ['ms-admin-worker-backend#1307', 'ms-admin-worker-backend#9', 'ms-client-dashboard-frontend#1000', 'ms-client-dashboard-frontend#1081'], 'each pull request is asked once');
});

test('an on it said while the workspace was off starts the review when DOCK comes back the next morning', async () => {
  const night = new Date(NOW.getTime() - 11 * 60 * 60 * 1000).toISOString();
  const w = world({ rows: [row({ ownClaim: { messageId: 'm2', authorId: 'me', author: 'Danu', mine: true, at: night } })] });
  assert.strictEqual(await w.review.tick(), 1);
  assert.strictEqual(w.opened[0].key, 'QRD-1473');
});

test('turning the setting on does not start reviews for on its said before it', async () => {
  let enabled = false;
  const w = world({ rows: [row({ ownClaim: { messageId: 'm2', authorId: 'me', author: 'Danu', mine: true, at: new Date(NOW.getTime() - 60_000).toISOString() } })] });
  w.deps.settings = async () => ({ ...SETTINGS, enabled });
  assert.strictEqual(await w.review.tick(), 0);
  enabled = true;
  assert.strictEqual(await w.review.tick(), 0);
  assert.strictEqual(w.review.skipReason('t1'), 'said before the setting was turned on');
  assert.strictEqual(w.opened.length, 0);
});

const THREAD = 'https://discord.com/channels/1/222';
const message = (id: string, at: Date, text: string, extra: Partial<ThreadRow['messages'][number]> = {}): ThreadRow['messages'][number] => ({
  id, authorId: 'u2', author: 'Indra', avatar: '', mine: false, at: at.toISOString(), text, mentions: [], attachments: [], ...extra,
});
const finding = (severity: string, text: string, resolvedAt: string | null = null) => ({ at: '', severity, text, resolvedAt, resolvedWhy: resolvedAt ? 'fixed' : null });

test('the review post carries the verdict, open blockers and non-blocking findings with their text, only a count of nits, and the fixed marker', () => {
  const pulls = [{ url: PR, headSha: 'abc1234def' }];
  const change = reviewPost({ key: 'QRD-1473', verdict: 'request-change', findings: [
    finding('blocker', 'Empty state still says No data yet, EmptyState.tsx:42'),
    finding('non-blocking', 'Retry button has no aria-label'),
    finding('nit', 'Trailing space'),
    finding('blocker', 'Old one', '2026-10-27'),
  ] } as unknown as Orchestration, pulls, 1, '111');
  assert.strictEqual(change, [
    'QRD-1473 · Request change · 1 blocker, 1 non-blocking',
    `<${PR}> @ abc1234`,
    '1) blocker: Empty state still says No data yet, EmptyState.tsx:42',
    '2) non-blocking: Retry button has no aria-label',
    'nit: 1, di ledger',
    'DOCK-REVIEW on it by <@111> · round 1 · @ abc1234 · Request change · 1 blocker',
  ].join('\n'));

  const comments = reviewPost({ key: 'QRD-1473', verdict: 'approve', findings: [finding('non-blocking', 'Badge is faint in light mode')] } as unknown as Orchestration, pulls, 2, '111');
  assert.match(comments, /^QRD-1473 · Approve with comments · 1 non-blocking\n/);
  assert.match(comments, /\nDOCK-REVIEW on it by <@111> · round 2 · @ abc1234 · Approve with comments · 0 blocker$/);

  const nits = reviewPost({ key: 'QRD-1473', verdict: 'approve', findings: [finding('nit', 'a'), finding('nit', 'b')] } as unknown as Orchestration, pulls, 1, '111');
  assert.strictEqual(nits, ['QRD-1473 · Approve', `<${PR}> @ abc1234`, 'nit: 2, di ledger', 'DOCK-REVIEW on it by <@111> · round 1 · @ abc1234 · Approve · 0 blocker'].join('\n'));
  assert.strictEqual(reviewMarker('111', 3, 'b71e0d4aa'), 'DOCK-REVIEW on it by <@111> · round 3 · @ b71e0d4');

  const long = reviewPost({ key: 'QRD-1473', verdict: 'request-change', findings: [finding('blocker', 'x'.repeat(3000))] } as unknown as Orchestration, pulls, 1, '111');
  assert.ok(long.length <= 2000 && long.endsWith('DOCK-REVIEW on it by <@111> · round 1 · @ abc1234 · Request change · 1 blocker'), 'a long post is cut, the marker stays');
});

test('a finding the author answered "tidak diubah karena" in a DOCK-FIX reply is not posted again', () => {
  const at = NOW.toISOString();
  const answered = answeredFindings([
    { text: 'mas danu, 1) blocker: Rename the column to size: tidak diubah karena kontrak bilang size_kb.\nDOCK-FIX round 1 · head def5678', at, webhookId: '7' },
    { text: 'Tooltip is missing on the chart: tidak diubah karena ini bukan balasan DOCK', at, webhookId: '7' },
    { text: 'Tooltip is missing on the chart: tidak diubah karena\nDOCK-FIX round 1 · head def5678', at },
    { text: 'Tooltip is missing on the chart: tidak diubah karena\nDOCK-FIX round 0 · head 0000000', at: new Date(NOW.getTime() - 3_600_000).toISOString(), webhookId: '7' },
  ], NOW.getTime() - 60_000);
  assert.deepStrictEqual(answered, ['mas danu 1 blocker rename the column to size'], 'only DOCK-FIX replies a webhook posted since the arena opened count');
  const post = reviewBody({ key: 'QRD-1473', verdict: 'request-change', findings: [finding('blocker', 'Rename the column to size'), finding('blocker', 'Tooltip is missing on the chart')] } as unknown as Orchestration, [{ url: PR, headSha: 'def5678' }], answered);
  assert.doesNotMatch(post, /Rename/);
  assert.match(post, /1\) blocker: Tooltip is missing on the chart/);

  const loose = ['the 1 blocker about the size of the column and also rename the column to size here please and more words'];
  const short = ['size'];
  const kept = (answers: string[], text: string) => reviewBody({ key: 'QRD-1473', verdict: 'request-change', findings: [finding('blocker', text)] } as unknown as Orchestration, [{ url: PR, headSha: 'def5678' }], answers);
  assert.match(kept(loose, 'Rename the column to size'), /Rename/, 'a finding under half of the answered line is not the same finding');
  assert.match(kept(short, 'size'), /size/, 'a finding under 15 characters is always posted');
});

test('a verdict schedules the post for later; the tick sends it to the thread through the webhook once it is due', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  const sent: Array<{ webhookUrl: string; content: string; options: { threadId: string; username: string } }> = [];
  w.deps.postDiscord = async (webhookUrl, content, options) => { sent.push({ webhookUrl, content, options }); return { id: 'msg42', skipped: [] }; };
  await w.review.tick();
  await w.review.ledger(verdict({ verdict: 'request-change', findings: [finding('blocker', 'No tooltip')] } as Partial<Orchestration>));
  const record = w.records[0];
  assert.strictEqual(record.postStatus, 'pending');
  assert.strictEqual(record.postAt?.getTime(), NOW.getTime() + 2 * 60_000);
  assert.match(record.postText ?? '', /DOCK-REVIEW on it by <@111> · round 1 · @ abc1234 · Request change · 1 blocker$/);
  await w.review.tick();
  assert.strictEqual(sent.length, 0, 'not before the delay');
  w.deps.now = () => new Date(NOW.getTime() + 3 * 60_000);
  await w.review.tick();
  assert.deepStrictEqual(sent.map((item) => [item.webhookUrl, item.options.threadId, item.options.username]), [['https://discord.com/api/webhooks/9/hook', '222', 'Danu (DOCK)']]);
  assert.strictEqual(sent[0].content, record.postText);
  assert.deepStrictEqual([record.postStatus, record.postMessageId], ['sent', 'msg42']);
  await w.review.tick();
  assert.strictEqual(sent.length, 1, 'sent once');

  const off = world({ rows: [row({ url: THREAD })] });
  off.deps.settings = async () => ({ ...SETTINGS, post: false });
  await off.review.tick();
  await off.review.ledger(verdict());
  assert.strictEqual(off.records[0].postStatus, null, 'the setting off schedules nothing');

  const noId = world({ rows: [row({ url: THREAD })] });
  noId.deps.owner = async () => ({ discordUserId: null, webhookUrl: 'https://discord.com/api/webhooks/9/hook', name: 'Danu' });
  await noId.review.tick();
  await noId.review.ledger(verdict());
  assert.deepStrictEqual([noId.records[0].postStatus, noId.records[0].postDetail], ['skipped', 'No Discord user id in Settings']);

  const failing = world({ rows: [row({ url: THREAD })] });
  failing.deps.postDiscord = async () => { throw new Error('Unknown Webhook'); };
  await failing.review.tick();
  await failing.review.ledger(verdict());
  failing.deps.now = () => new Date(NOW.getTime() + 3 * 60_000);
  await failing.review.tick();
  assert.deepStrictEqual([failing.records[0].postStatus, failing.records[0].postDetail], ['failed', 'Unknown Webhook']);
  assert.strictEqual(failing.pushes.at(-1)?.title, 'QRD-1473: review post failed');
});

test('a pending post can be cancelled or edited; the marker line stays as DOCK wrote it, and a sent post cannot be changed', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  let posts = 0;
  w.deps.postDiscord = async () => { posts += 1; return { id: 'msg1', skipped: [] }; };
  await w.review.tick();
  await w.review.ledger(verdict());
  const record = w.records[0];
  const marker = (record.postText ?? '').split('\n').pop();
  assert.strictEqual(await w.review.editPost(record.id, 'mas indra, gak ada blocker.\nDOCK-REVIEW on it by <@999> · round 9 · @ fake'), true);
  assert.strictEqual(record.postText, `mas indra, gak ada blocker.\n${marker}`);
  await assert.rejects(w.review.editPost(record.id, '  \n'), /empty/);
  assert.strictEqual(await w.review.cancelPost(record.id), true);
  assert.strictEqual(record.postStatus, 'cancelled');
  w.deps.now = () => new Date(NOW.getTime() + 3 * 60_000);
  await w.review.tick();
  assert.strictEqual(posts, 0, 'a cancelled post is not sent');
  await assert.rejects(w.review.cancelPost(record.id), /pending/);
  await assert.rejects(w.review.editPost(record.id, 'x'), /pending/);

  const closed = world({ rows: [row({ url: THREAD })] });
  closed.deps.postDiscord = async () => { posts += 1; return { id: 'msg1', skipped: [] }; };
  await closed.review.tick();
  await closed.review.ledger(verdict());
  closed.deps.pull = async () => ({ open: false, headSha: 'abc1234' });
  closed.deps.now = () => new Date(NOW.getTime() + 3 * 60_000);
  await closed.review.tick();
  assert.deepStrictEqual([closed.records[0].postStatus, closed.records[0].postDetail, posts], ['cancelled', 'pull request closed', 0]);
});

const ON_IT_AT = new Date(NOW.getTime() - 60 * 60_000);
const claimAt = (at: Date) => ({ messageId: 'm2', authorId: 'me', author: 'Danu', mine: true, at: at.toISOString() });

/** A thread whose arena had a round at abc1234, and a pull request now at def5678. */
function arena(options: { round?: number; status?: string; startedAt?: Date; messages?: ThreadRow['messages']; claim?: Date; commitAt?: Date | null; open?: boolean } = {}) {
  const w = world({ headSha: 'def5678', open: options.open, rows: [row({ url: THREAD, ownClaim: claimAt(options.claim ?? ON_IT_AT), messages: options.messages ?? [] })] });
  w.records.push({
    id: 'r0', prUrl: PR, headSha: 'abc1234', ticketKey: 'QRD-1473', threadUrl: THREAD, sessionId: 's0', status: options.status ?? 'blockers', detail: '1 blocker',
    startedAt: options.startedAt ?? new Date(NOW.getTime() - 50 * 60_000), finishedAt: null, round: options.round ?? 1,
    postStatus: 'sent', postAt: null, postText: null, postMessageId: 'msg1', postDetail: null, postImages: null,
  });
  w.deps.commitAt = async () => options.commitAt ?? null;
  return w;
}

test('the next round goes to the review session of the last round; a new session opens only when that one is gone', async () => {
  const fix = () => [message('m5', new Date(NOW.getTime() - 5 * 60_000), 'mas danu, fixed di def5678.\nDOCK-FIX round 1 · head def5678', { webhookId: '7' })];
  const reused = arena({ messages: fix(), commitAt: new Date(NOW.getTime() - 60_000) });
  const sent: Array<{ sessionId: string; prompt: string }> = [];
  reused.deps.continueReview = async (sessionId, prompt) => { sent.push({ sessionId, prompt }); return true; };
  assert.strictEqual(await reused.review.tick(), 1);
  assert.strictEqual(reused.opened.length, 0, 'no new review session');
  assert.deepStrictEqual(sent.map((item) => item.sessionId), ['s0']);
  assert.match(sent[0].prompt, /^Pakai skill sous\. review QRD-1473 round 2: /);
  assert.deepStrictEqual(reused.records.map((record) => [record.headSha, record.round, record.sessionId]), [['abc1234', 1, 's0'], ['def5678', 2, 's0']]);

  const gone = arena({ messages: fix(), commitAt: new Date(NOW.getTime() - 60_000) });
  gone.deps.continueReview = async () => false;
  assert.strictEqual(await gone.review.tick(), 1);
  assert.strictEqual(gone.opened.length, 1, 'the old session is gone: a new one opens');
  assert.strictEqual(gone.records[1].sessionId, 's1');
});

test('while the arena is open, a new head is reviewed again after the DOCK-FIX for it, or once the last commit is old enough', async () => {
  const fixed = arena({ messages: [message('m5', new Date(NOW.getTime() - 5 * 60_000), 'mas danu, fixed di def5678.\nDOCK-FIX round 1 · head def5678', { webhookId: '7' })], commitAt: new Date(NOW.getTime() - 60_000) });
  assert.strictEqual(await fixed.review.tick(), 1);
  assert.deepStrictEqual(fixed.records.map((record) => [record.headSha, record.round]), [['abc1234', 1], ['def5678', 2]]);

  const quiet = arena({ commitAt: new Date(NOW.getTime() - 11 * 60_000) });
  assert.strictEqual(await quiet.review.tick(), 1, 'the author fixed it by hand and stopped pushing');
  assert.strictEqual(quiet.records[1].round, 2);

  const pushing = arena({ commitAt: new Date(NOW.getTime() - 2 * 60_000), messages: [message('m5', NOW, 'DOCK-FIX round 1 · head abc1234', { webhookId: '7' })] });
  assert.strictEqual(await pushing.review.tick(), 0, 'no review in the middle of a push');
  assert.strictEqual(pushing.review.skipReason('t1'), 'waiting for DOCK-FIX, a reply from the author or 10 min after the last commit');

  const typed = arena({ commitAt: new Date(NOW.getTime() - 2 * 60_000), messages: [message('m5', NOW, 'DOCK-FIX round 1 · head def5678')] });
  assert.strictEqual(await typed.review.tick(), 0, 'a person typing DOCK-FIX does not skip the wait');
  const before = arena({ commitAt: new Date(NOW.getTime() - 2 * 60_000), messages: [message('m5', new Date(NOW.getTime() - 55 * 60_000), 'DOCK-FIX round 1 · head def5678', { webhookId: '7' })] });
  assert.strictEqual(await before.review.tick(), 0, 'a DOCK-FIX from before the last round started does not count');

  const sameHead = arena();
  sameHead.deps.pull = async () => ({ open: true, headSha: 'abc1234' });
  assert.strictEqual(await sameHead.review.tick(), 0);
  assert.strictEqual(sameHead.review.skipReason('t1'), 'same head commit, already reviewed');
});

test('a DOCK-FIX that answers the blockers on the same head starts the next round; once, and only after the round settled', async () => {
  const answer = (at: Date) => message('m5', at, 'mas danu, 1) blocker kartu: tidak diubah karena sesuai AC.\nDOCK-FIX round 1 · head abc1234', { webhookId: '7' });
  const settledAt = new Date(NOW.getTime() - 40 * 60_000);
  const answered = arena({ messages: [answer(new Date(NOW.getTime() - 5 * 60_000))] });
  answered.records[0].finishedAt = settledAt;
  answered.deps.pull = async () => ({ open: true, headSha: 'abc1234' });
  assert.strictEqual(await answered.review.tick(), 1);
  assert.deepStrictEqual(answered.records.map((record) => [record.headSha, record.round, record.status, record.postStatus]), [['abc1234', 2, 'running', null]], 'the head keeps one record, which runs the next round');
  answered.records[0].status = 'blockers';
  answered.records[0].finishedAt = new Date(NOW.getTime() - 60_000);
  assert.strictEqual(await answered.review.tick(), 0, 'the same answer is judged once');

  const old = arena({ messages: [answer(new Date(NOW.getTime() - 45 * 60_000))] });
  old.records[0].finishedAt = settledAt;
  old.deps.pull = async () => ({ open: true, headSha: 'abc1234' });
  assert.strictEqual(await old.review.tick(), 0, 'a DOCK-FIX from before the round settled does not count');

  const approved = arena({ status: 'clean', messages: [answer(new Date(NOW.getTime() - 5 * 60_000))] });
  approved.records[0].finishedAt = settledAt;
  approved.deps.pull = async () => ({ open: true, headSha: 'abc1234' });
  assert.strictEqual(await approved.review.tick(), 0, 'an approved arena stays closed');
});

test('with re-review on commit off, the default, a new head waits for a DOCK-FIX however old its last commit is', async () => {
  const quiet = arena({ commitAt: new Date(NOW.getTime() - 60 * 60_000) });
  quiet.deps.settings = async () => ({ ...SETTINGS, reReviewOnCommit: undefined });
  assert.strictEqual(await quiet.review.tick(), 0, 'a merge of develop starts no round');
  assert.strictEqual(quiet.review.skipReason('t1'), 'waiting for DOCK-FIX or a reply from the author');
  const fixed = arena({ messages: [message('m5', new Date(NOW.getTime() - 5 * 60_000), 'mas danu, fixed di def5678.\nDOCK-FIX round 1 · head def5678', { webhookId: '7' })] });
  fixed.deps.settings = async () => ({ ...SETTINGS, reReviewOnCommit: false });
  assert.strictEqual(await fixed.review.tick(), 1, 'a DOCK-FIX for the head still starts the next round');
});

test("the PR author's own reply after a blocker round counts as a DOCK-FIX for a new head, not for the same head, and nobody else's does", async () => {
  const handWritten = (extra: Partial<ThreadRow['messages'][number]> = {}) => [message('m5', new Date(NOW.getTime() - 5 * 60_000), 'fixed mas danu, kindly check', extra)];
  const byPoster = async (w: ReturnType<typeof arena>, createdById: string) => {
    (await w.deps.rows())[0].createdById = createdById;
    w.deps.settings = async () => ({ ...SETTINGS, reReviewOnCommit: false });
    return w;
  };
  const fixed = await byPoster(arena({ messages: handWritten() }), 'u2');
  assert.strictEqual(await fixed.review.tick(), 1);
  assert.deepStrictEqual(fixed.records.map((record) => [record.headSha, record.round]), [['abc1234', 1], ['def5678', 2]]);

  const sameHead = await byPoster(arena({ messages: handWritten() }), 'u2');
  sameHead.deps.pull = async () => ({ open: true, headSha: 'abc1234' });
  assert.strictEqual(await sameHead.review.tick(), 0);
  assert.strictEqual(sameHead.review.skipReason('t1'), 'same head commit, already reviewed');

  const argued = await byPoster(arena({ messages: [message('m5', new Date(NOW.getTime() - 5 * 60_000), 'mas @danu ada update : PO konfirmasi syntax di AC hanya contoh, implementasi boleh beda. AC1 dinilai dari hasilnya.')] }), 'u2');
  argued.records[0].finishedAt = new Date(NOW.getTime() - 40 * 60_000);
  argued.deps.pull = async () => ({ open: true, headSha: 'abc1234' });
  assert.strictEqual(await argued.review.tick(), 1, 'a written answer to the blockers on the same head starts the next round (QRD-1679)');
  assert.deepStrictEqual(argued.records.map((record) => [record.headSha, record.round]), [['abc1234', 2]]);

  const someoneElse = await byPoster(arena({ messages: handWritten({ authorId: 'u3', author: 'Aken' }) }), 'u2');
  assert.strictEqual(await someoneElse.review.tick(), 0);
  assert.strictEqual(someoneElse.review.skipReason('t1'), 'waiting for DOCK-FIX or a reply from the author');

  const beforeRound = await byPoster(arena({ messages: [message('m5', new Date(NOW.getTime() - 55 * 60_000), 'fixed mas danu, kindly check')] }), 'u2');
  assert.strictEqual(await beforeRound.review.tick(), 0, 'a reply from before the last round does not count');

  const webhookPost = [message('m1', new Date(NOW.getTime() - 2 * 3_600_000), `PR QRD-1473 ready review ${PR}`, { authorId: '55', author: 'pr-indra', webhookId: '55' })];
  const viaWebhook = await byPoster(arena({ messages: [...webhookPost, ...handWritten()] }), '55');
  assert.strictEqual(await viaWebhook.review.tick(), 1, 'a poster webhook named after the author stands for the author');
});

test("a poster webhook stands for the author's Discord account its DOCK review marker names, whatever the account is called", async () => {
  const ALVIN = '353581727135956992';
  const reviewed = row({ id: 't2', url: 'https://discord.com/channels/1/9', claim: null, ownClaim: null, messages: [
    message('a1', new Date(NOW.getTime() - 3 * 3_600_000), `mas danu, gak ada blocker.\nDOCK-REVIEW on it by <@${ALVIN}> · round 1 · @ abc · Approve · 0 blocker`, { authorId: '81', author: 'Alvin (DOCK)', webhookId: '81' }),
  ] });
  const thread = async (head: string, reply: Partial<ThreadRow['messages'][number]>, learned = true) => {
    const w = arena({ messages: [
      message('m1', new Date(NOW.getTime() - 2 * 3_600_000), `PR QRD-1473 ready review ${PR}`, { authorId: '1564939376637513800', author: 'pr-alvin', webhookId: '1564939376637513800' }),
      message('m5', new Date(NOW.getTime() - 5 * 60_000), 'feedbacknya udah difix di pr #1473 (1de48f7, d7c513b)', reply),
    ] });
    w.deps.settings = async () => ({ ...SETTINGS, reReviewOnCommit: false });
    w.deps.pull = async () => ({ open: true, headSha: head });
    const rows = await w.deps.rows();
    rows[0].createdById = '1564939376637513800';
    if (learned) rows.push(reviewed);
    return w;
  };
  const echope = { authorId: ALVIN, author: 'echope' };
  const fixed = await thread('d7c513b', echope);
  assert.strictEqual(await fixed.review.tick(), 1);
  assert.deepStrictEqual(fixed.records.map((record) => [record.headSha, record.round]), [['abc1234', 1], ['d7c513b', 2]]);

  const sameHead = await thread('abc1234', echope);
  assert.strictEqual(await sameHead.review.tick(), 0);
  assert.strictEqual(sameHead.review.skipReason('t1'), 'same head commit, already reviewed');

  const someoneElse = await thread('d7c513b', { authorId: '777', author: 'Aken' });
  assert.strictEqual(await someoneElse.review.tick(), 0);
  assert.strictEqual(someoneElse.review.skipReason('t1'), 'waiting for DOCK-FIX or a reply from the author');

  const unlearned = await thread('d7c513b', echope, false);
  assert.strictEqual(await unlearned.review.tick(), 0, 'without a DOCK marker for the id the name alone does not match');
});

test('an arena quiet for 72 h opens again when the author answers the last round in the thread, with a new head', async () => {
  const quiet = { claim: new Date(NOW.getTime() - 170 * 3_600_000), startedAt: new Date(NOW.getTime() - 168 * 3_600_000), commitAt: new Date(NOW.getTime() - 70 * 3_600_000) };
  const answered = arena({ ...quiet, messages: [message('m5', new Date(NOW.getTime() - 24 * 3_600_000), 'body pr sudah diisi explain before/after, mohon dicek lagi')] });
  (await answered.deps.rows())[0].createdById = 'u2';
  answered.deps.settings = async () => ({ ...SETTINGS, reReviewOnCommit: false });
  assert.strictEqual(await answered.review.tick(), 1);
  assert.deepStrictEqual(answered.records.map((record) => [record.headSha, record.round]), [['abc1234', 1], ['def5678', 2]]);

  const withHead = arena({ ...quiet, messages: [message('m5', new Date(NOW.getTime() - 24 * 3_600_000), 'body pr sudah diisi explain before/after. Head sekarang def5678 (merge develop), tolong dicek ulang')] });
  (await withHead.deps.rows())[0].createdById = 'u2';
  withHead.deps.settings = async () => ({ ...SETTINGS, reReviewOnCommit: false });
  assert.strictEqual(await withHead.review.tick(), 1, 'an answer that also names the new head still counts');

  const shaOnly = arena({ ...quiet, messages: [message('m5', new Date(NOW.getTime() - 24 * 3_600_000), 'pushed def5678 abc1234fe')] });
  (await shaOnly.deps.rows())[0].createdById = 'u2';
  shaOnly.deps.settings = async () => ({ ...SETTINGS, reReviewOnCommit: false });
  assert.strictEqual(await shaOnly.review.tick(), 0, 'a line that only names commits is no answer');

  const silent = arena(quiet);
  (await silent.deps.rows())[0].createdById = 'u2';
  assert.strictEqual(await silent.review.tick(), 0);
  assert.strictEqual(silent.review.skipReason('t1'), 'arena closed: 72 h without a new commit');
});

test('the arena closes on approve, on a closed pull request, after the last round, on stop dock and after 72 h without a commit', async () => {
  const fresh = new Date(NOW.getTime() - 20 * 60_000);
  const cases: Array<[Parameters<typeof arena>[0], string]> = [
    [{ status: 'clean', commitAt: fresh }, 'arena closed: approved'],
    [{ status: 'lgtm', commitAt: fresh }, 'arena closed: approved'],
    [{ open: false, commitAt: fresh }, 'pull request closed'],
    [{ round: 3, commitAt: fresh }, 'arena closed: 3 rounds'],
    [{ messages: [message('m6', new Date(NOW.getTime() - 10 * 60_000), 'stop dock ya, kita ngobrol langsung')], commitAt: fresh }, 'arena closed: stop dock'],
    [{ claim: new Date(NOW.getTime() - 100 * 3_600_000), startedAt: new Date(NOW.getTime() - 90 * 3_600_000), commitAt: new Date(NOW.getTime() - 3_600_000) }, 'arena closed: 72 h without a new commit'],
  ];
  for (const [options, reason] of cases) {
    const w = arena(options);
    assert.strictEqual(await w.review.tick(), 0, reason);
    assert.strictEqual(w.review.skipReason('t1'), reason);
    assert.strictEqual(w.opened.length, 0);
  }

  const future = arena({ commitAt: new Date(NOW.getTime() + 100 * 3_600_000) });
  assert.strictEqual(await future.review.tick(), 0);
  assert.strictEqual(future.review.skipReason('t1'), 'arena closed: 72 h without a new commit', 'the later of the commit date and the moment DOCK saw the head counts');

  let asked = 0;
  const stale = arena({ claim: new Date(NOW.getTime() - 100 * 3_600_000), startedAt: new Date(NOW.getTime() - 90 * 3_600_000) });
  stale.deps.pull = async () => { asked += 1; return { open: true, headSha: 'def5678' }; };
  stale.deps.commitAt = async () => { asked += 1; return null; };
  await stale.review.tick();
  await stale.review.tick();
  assert.strictEqual(asked, 0, 'an arena quiet for 72 h does not ask GitHub on every tick');

  const quoted = arena({ messages: [message('m6', NOW, 'kalau mau berhenti tulis stop dock\nDOCK-FIX round 1 · head def5678', { webhookId: '7' })] });
  assert.strictEqual(await quoted.review.tick(), 1, 'a DOCK post quoting stop dock is not a person asking');

  const last = world({ rows: [row({ url: THREAD })] });
  await last.review.tick();
  last.records[0].round = 3;
  await last.review.ledger(verdict({ verdict: 'request-change', findings: [finding('blocker', 'Retry count resets')] } as Partial<Orchestration>));
  assert.strictEqual(last.pushes.at(-1)?.title, 'QRD-1473: 3 rounds, still 1 blocker');
  assert.match(last.records[0].postText ?? '', /round 3 · @ abc1234 · Request change · 1 blocker$/, 'the last round is still posted');
});

test('an arena out of rounds reviews again once the author answers the last round, on the same head or a new one', async () => {
  const afterLast = new Date(NOW.getTime() - 5 * 60_000);
  const sameHead = arena({ round: 3, messages: [message('m7', afterLast, 'mas danu, blocker 1 valid tapi bukan di kode, keputusannya ada di body PR.\nDOCK-FIX round 3 · head abc1234', { webhookId: '7' })] });
  sameHead.deps.pull = async () => ({ open: true, headSha: 'abc1234' });
  assert.strictEqual(await sameHead.review.tick(), 1, 'a DOCK-FIX answer on the same head opens round 4');
  assert.deepStrictEqual(sameHead.records.map((record) => record.round), [4]);

  const newHead = arena({ round: 3, messages: [message('m7', afterLast, 'fixed di def5678.\nDOCK-FIX round 3 · head def5678', { webhookId: '7' })], commitAt: new Date(NOW.getTime() - 60_000) });
  assert.strictEqual(await newHead.review.tick(), 1, 'a DOCK-FIX for a new head opens round 4');
  assert.deepStrictEqual(newHead.records.map((record) => [record.headSha, record.round]), [['abc1234', 3], ['def5678', 4]]);

  const before = arena({ round: 3, messages: [message('m7', new Date(NOW.getTime() - 60 * 60_000), 'DOCK-FIX round 2 · head def5678', { webhookId: '7' })] });
  assert.strictEqual(await before.review.tick(), 0, 'an answer from before the last round does not reopen it');
  assert.strictEqual(before.review.skipReason('t1'), 'arena closed: 3 rounds');

  const remind = arena({ round: 3, messages: [message('m7', afterLast, 'mas danu, fix udah naik, boleh dicek lagi? makasih\nDOCK-REMIND', { webhookId: '7' })] });
  assert.strictEqual(await remind.review.tick(), 0, 'a reminder alone is not an answer');
  assert.strictEqual(remind.review.skipReason('t1'), 'arena closed: 3 rounds');
});

test('a new on it after the arena closed opens a new arena, counting rounds from 1 again', async () => {
  const w = arena({ status: 'clean', round: 2, claim: new Date(NOW.getTime() - 60_000), startedAt: new Date(NOW.getTime() - 30 * 60_000) });
  assert.strictEqual(await w.review.tick(), 1);
  assert.deepStrictEqual(w.records.map((record) => [record.headSha, record.round]), [['abc1234', 2], ['def5678', 1]]);
});

test("the owner's own DOCK-REVIEW post in the thread is not an on it: it opens no arena and restarts no round count", async () => {
  const claimed = new Date(NOW.getTime() - 60 * 60_000);
  const messages = [
    message('m1', new Date(NOW.getTime() - 2 * 3_600_000), `PR QRD-1473 ready review ya ${PR}`),
    message('m2', claimed, 'on it', { authorId: 'me', author: 'Danu', mine: true }),
    message('m3', new Date(NOW.getTime() - 10 * 60_000), 'QRD-1473 · Request change · 1 blocker\nDOCK-REVIEW on it by <@me> · round 1 · @ abc1234', { authorId: '9', author: 'Danu (DOCK)', webhookId: '9' }),
    message('m4', new Date(NOW.getTime() - 5 * 60_000), 'QRD-1473 · Approve\nDOCK-REVIEW on it by <@me> · round 1 · @ abc1234', { authorId: 'me', author: 'Danu', mine: true }),
  ];
  const sorted = sortThread('pr', false, 'u2', false, messages, 'me');
  assert.strictEqual(sorted.ownClaim?.messageId, 'm2', "the owner's claim stays the real on it");
  assert.strictEqual(sorted.claim?.messageId, 'm2', 'a marker post is no claim for anyone');

  const w = arena({ claim: new Date(sorted.ownClaim?.at ?? 0), messages, commitAt: new Date(NOW.getTime() - 2 * 60_000) });
  assert.strictEqual(await w.review.tick(), 0);
  assert.strictEqual(w.review.skipReason('t1'), 'waiting for DOCK-FIX, a reply from the author or 10 min after the last commit', 'still round 1 of the same arena');
});

test('a post taken for sending cannot be cancelled or edited, goes out with the last edit, and two senders post it once', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  const sent: string[] = [];
  let during: Promise<unknown> | null = null;
  w.deps.postDiscord = async (_url, content) => {
    sent.push(content);
    during = Promise.allSettled([w.review.cancelPost('r1'), w.review.editPost('r1', 'too late')]);
    return { id: 'msg1', skipped: [] };
  };
  await w.review.tick();
  await w.review.ledger(verdict());
  await w.review.editPost('r1', 'edited before the delay ran out');
  w.deps.now = () => new Date(NOW.getTime() + 3 * 60_000);
  const other = new AutoReview(w.deps);
  await Promise.all([w.review.tick(), other.tick()]);
  assert.strictEqual(sent.length, 1, 'one post however many senders look');
  assert.match(sent[0], /^edited before the delay ran out\nDOCK-REVIEW on it by <@111>/);
  const [cancel, edit] = (await during) as unknown as PromiseSettledResult<boolean>[];
  assert.match(String((cancel as PromiseRejectedResult).reason), /Only a pending post can be changed/);
  assert.match(String((edit as PromiseRejectedResult).reason), /Only a pending post can be changed/);
  assert.strictEqual(w.records[0].postStatus, 'sent');

  const cancelled = world({ rows: [row({ url: THREAD })] });
  await cancelled.review.tick();
  await cancelled.review.ledger(verdict());
  await cancelled.review.cancelPost('r1');
  cancelled.deps.pull = async () => ({ open: false, headSha: 'abc1234' });
  cancelled.deps.now = () => new Date(NOW.getTime() + 3 * 60_000);
  cancelled.deps.duePosts = async () => [{ ...cancelled.records[0], postStatus: 'pending' }];
  await cancelled.review.tick();
  assert.deepStrictEqual([cancelled.records[0].postStatus, cancelled.records[0].postDetail], ['cancelled', 'Cancelled by the owner'], 'a stale due list never overwrites a cancel');
});

test('one post that throws does not stop the others', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  await w.review.tick();
  await w.review.ledger(verdict());
  const broken = { ...w.records[0], id: 'gone', prUrl: 'not a pull request' };
  w.deps.duePosts = async () => [broken, w.records[0]];
  const pull = w.deps.pull;
  w.deps.updatePending = async (id, data) => {
    if (id === 'gone') throw new Error('database is locked');
    const record = w.records.find((item) => item.id === id);
    if (record?.postStatus !== 'pending') return false;
    Object.assign(record, data);
    return true;
  };
  w.deps.pull = pull;
  w.deps.now = () => new Date(NOW.getTime() + 3 * 60_000);
  await w.review.tick();
  assert.strictEqual(w.records[0].postStatus, 'sent');
});

test('a post that cannot be scheduled is marked failed and the LGTM still goes through', async () => {
  const w = world({ autoLgtm: true, rows: [row({ url: THREAD })] });
  w.deps.owner = async () => { throw new Error('settings unreadable'); };
  await w.review.tick();
  await w.review.ledger(verdict());
  assert.deepStrictEqual(w.approved, ['QRD-1473']);
  assert.strictEqual(w.records[0].status, 'lgtm');
  assert.deepStrictEqual([w.records[0].postStatus, w.records[0].postDetail], ['failed', 'settings unreadable']);
});

test('a marker typed into a body in any spelling is dropped, and finding text cannot hide a link', async () => {
  const marker = 'DOCK-REVIEW on it by <@111> · round 1 · @ abc1234';
  for (const forged of ['D\u200BOCK-REVIEW on it by <@999>', 'ＤＯＣＫ－ＲＥＶＩＥＷ on it by <@999>', 'dock_fix round 1 · head 1234567', 'Dock review round 9']) {
    assert.strictEqual(withMarker(`ok\n${forged}`, marker), `ok\n${marker}`, forged);
  }
  const body = reviewBody({ key: 'QRD-1473', verdict: 'request-change', findings: [finding('blocker', 'See [the docs](https://evil.example/x) and https://github.com/o/r/pull/1')] } as unknown as Orchestration, [{ url: PR, headSha: 'abc1234' }]);
  assert.match(body, /1\) blocker: See \[the docs\]\u200B\(<https:\/\/evil\.example\/x>\) and <https:\/\/github\.com\/o\/r\/pull\/1>/);
});

const SKILL_SETTINGS: AutoReviewSettings = { ...SETTINGS, message: { format: 'skill', skill: 'review-message', template: DEFAULT_REVIEW_POST_TEMPLATE } };
const SKILL_BLOCK = 'Verdict ditulis.\n<<<DISCORD\nmas indra, ada blocker 1. 1) blocker, be: tooltip hilang (gambar 01-tooltip-dark.png)\nDOCK-REVIEW on it by <@999> · round 9 · @ fake\nGAMBAR: 01-tooltip-dark.png\n<<<AKHIR DISCORD>>>';
const at = (minutes: number) => () => new Date(NOW.getTime() + minutes * 60_000);

test('in skill mode the review prompt asks for the message with that skill in the DISCORD block, and the post goes out with the block and its images', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  w.deps.settings = async () => SKILL_SETTINGS;
  const sent: Array<{ content: string; files?: DiscordPostFiles }> = [];
  w.deps.postDiscord = async (_url, content, options) => { sent.push({ content, files: options.files }); return { id: 'msg7', skipped: ['01-tooltip-dark.png'] }; };
  await w.review.tick();
  assert.strictEqual(w.opened[0].prompt, reviewPrompt('QRD-1473', [PR], THREAD, 'review-message', null, 'Indra'));
  assert.match(w.opened[0].prompt, /Author PR ini Indra: sapa "mas indra"/);
  assert.match(w.opened[0].prompt, /tulis pesan Discord hasil review pakai skill review-message/);
  assert.match(w.opened[0].prompt, /<<<DISCORD dan <<<AKHIR DISCORD>>>\.\nLampirkan screenshot cuma untuk temuan blocker\. Di teks sebut sebagai "gambar N", nomor urut pertama kali disebut; jangan pernah tulis nama file di teks\.\n/);
  assert.match(w.opened[0].prompt, /\nDi dalam blok, satu baris GAMBAR N: <nama file> \| <keterangan pendek> per gambar, nama file saja dari folder screenshots\/ di blackboard QRD-1473, maksimal 10\.\n/);
  assert.match(w.opened[0].prompt, /jangan post sendiri/);
  await w.review.ledger(verdict({ verdict: 'request-change', findings: [finding('blocker', 'No tooltip')] } as Partial<Orchestration>));
  const record = w.records[0];
  assert.deepStrictEqual([record.postStatus, record.postDetail], ['pending', WAITING_SKILL]);
  assert.match(record.postText ?? '', /^mas Indra, ada blocker 1\. catatan:\nDOCK-REVIEW on it by <@111> · round 1 · @ abc1234 · Request change · 1 blocker$/, 'the template waits as the fallback');
  w.deps.newestReply = async (sessionId) => (sessionId === 's1' ? SKILL_BLOCK : null);
  w.deps.now = at(3);
  await w.review.tick();
  assert.strictEqual(sent.length, 0, 'a skill message waits the post delay again so the owner reads it first');
  assert.deepStrictEqual([record.postStatus, record.postDetail, record.postAt?.getTime()], ['pending', null, NOW.getTime() + 5 * 60_000]);
  assert.strictEqual(w.pushes.at(-1)?.title, 'QRD-1473: review post ready, sends in 2 min');
  w.deps.now = at(6);
  await w.review.tick();
  assert.strictEqual(sent[0].content, 'mas indra, ada blocker 1. 1) blocker, be: tooltip hilang (gambar 1)\nDOCK-REVIEW on it by <@111> · round 1 · @ abc1234 · Request change · 1 blocker', 'an old GAMBAR line still works and the file name in the text reads gambar 1');
  assert.deepStrictEqual(sent[0].files, { root: '/evidence/QRD-1473/screenshots', images: [{ n: 1, file: '01-tooltip-dark.png', caption: '' }] });
  assert.deepStrictEqual([record.postStatus, record.postMessageId, record.postDetail], ['sent', 'msg7', null]);
  assert.deepStrictEqual([w.pushes.at(-1)?.title, w.pushes.at(-1)?.body], ['QRD-1473: images left out of the review post', '01-tooltip-dark.png']);
});

test('numbered GAMBAR lines with captions are kept in number order, and images sent without a label are named in a notification', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  w.deps.settings = async () => SKILL_SETTINGS;
  const sent: Array<DiscordPostFiles | undefined> = [];
  w.deps.postDiscord = async (_url, _content, options) => { sent.push(options.files); return { id: 'msg8', skipped: [], unlabelled: ['11-file-noparent.png'] }; };
  await w.review.tick();
  await w.review.ledger(verdict({ verdict: 'request-change', findings: [finding('blocker', 'No crumb')] } as Partial<Orchestration>));
  const block = '<<<DISCORD\nmas indra, ada blocker 1. 1) blocker, fe: gambar 1 buat new agent tool, gambar 2 buat ?file=\nGAMBAR 2: 11-file-noparent.png | ?file= gak kebuka\nGAMBAR 1: 10-tool-noparent-agent.png | New › Agent tool dari Lab root\n<<<AKHIR DISCORD>>>';
  w.deps.newestReply = async () => block;
  w.deps.now = at(3);
  await w.review.tick();
  assert.deepStrictEqual(JSON.parse(w.records[0].postImages ?? '[]'), [
    { n: 1, file: '10-tool-noparent-agent.png', caption: 'New › Agent tool dari Lab root' },
    { n: 2, file: '11-file-noparent.png', caption: '?file= gak kebuka' },
  ]);
  w.deps.now = at(6);
  await w.review.tick();
  assert.deepStrictEqual(sent[0]?.images.map((image) => image.n), [1, 2]);
  assert.deepStrictEqual([w.pushes.at(-1)?.title, w.pushes.at(-1)?.body], ['QRD-1473: images sent without a label', '11-file-noparent.png']);
});

test('in skill mode with no block the post waits up to 15 min after the verdict, then the template goes out and the owner is told; an edit stops the wait', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  w.deps.settings = async () => SKILL_SETTINGS;
  let posts: string[] = [];
  w.deps.postDiscord = async (_url, content) => { posts.push(content); return { id: 'msg1', skipped: [] }; };
  await w.review.tick();
  await w.review.ledger(verdict());
  const record = w.records[0];
  w.deps.now = at(3);
  await w.review.tick();
  assert.deepStrictEqual([posts.length, record.postStatus, record.postAt?.getTime()], [0, 'pending', NOW.getTime() + 4 * 60_000]);
  w.deps.now = at(16);
  await w.review.tick();
  assert.strictEqual(posts.length, 1);
  assert.match(posts[0], /^mas Indra, gak ada blocker\. lgtm catatan:\nDOCK-REVIEW on it by <@111>/);
  assert.strictEqual(w.pushes.find((push) => /no skill message/.test(push.title))?.title, 'QRD-1473: no skill message, DOCK template posted');

  const edited = world({ rows: [row({ url: THREAD })] });
  edited.deps.settings = async () => SKILL_SETTINGS;
  posts = [];
  edited.deps.postDiscord = async (_url, content) => { posts.push(content); return { id: 'msg1', skipped: [] }; };
  await edited.review.tick();
  await edited.review.ledger(verdict());
  await edited.review.editPost('r1', 'mas indra, aman semua.');
  assert.strictEqual(edited.records[0].postDetail, null);
  edited.deps.now = at(3);
  await edited.review.tick();
  assert.match(posts[0], /^mas indra, aman semua\.\nDOCK-REVIEW on it by/);
});

test('a skill that is not installed gets no prompt lines, and the post uses the template with a notification', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  w.deps.settings = async () => ({ ...SKILL_SETTINGS, message: { ...SKILL_SETTINGS.message, skill: 'gone-skill' } });
  await w.review.tick();
  assert.strictEqual(w.opened[0].prompt, reviewPrompt('QRD-1473', [PR], THREAD));
  await w.review.ledger(verdict());
  assert.deepStrictEqual([w.records[0].postStatus, w.records[0].postDetail], ['pending', null]);
  assert.match(w.records[0].postText ?? '', /^mas Indra, gak ada blocker\. lgtm catatan:\nDOCK-REVIEW on it by <@111>/);
  assert.strictEqual(w.pushes[0].title, 'QRD-1473: skill gone-skill not installed');
});

test('a thread posted by a pr-<name> webhook greets the person: the roster match, else the name without the prefix', async () => {
  const greeting = async (people?: string[]) => {
    const w = world({ rows: [row({ url: THREAD, createdBy: 'pr-alvin' })] });
    if (people) w.deps.people = async () => people;
    w.deps.settings = async () => ({ ...SETTINGS, message: { ...SETTINGS.message, format: 'template' } });
    await w.review.tick();
    await w.review.ledger(verdict());
    return (w.records[0].postText ?? '').split(',')[0];
  };
  assert.strictEqual(await greeting(), 'mas alvin');
  assert.strictEqual(await greeting(['Indra Kusuma', 'Alvin Pratama']), 'mas Alvin Pratama');

  const ALVIN = '353581727135956992';
  const learnedFrom = row({ id: 't2', url: 'https://discord.com/channels/1/9', claim: null, ownClaim: null, messages: [
    message('a1', new Date(NOW.getTime() - 3 * 3_600_000), `lgtm
DOCK-REVIEW on it by <@${ALVIN}> · round 1 · @ abc · Approve · 0 blocker`, { authorId: '81', author: 'Alvin (DOCK)', webhookId: '81' }),
  ] });
  const w = world({ rows: [row({ url: THREAD, createdBy: 'echope', createdById: ALVIN }), learnedFrom] });
  w.deps.settings = async () => ({ ...SETTINGS, message: { ...SETTINGS.message, format: 'template' } });
  await w.review.tick();
  await w.review.ledger(verdict());
  assert.strictEqual((w.records[0].postText ?? '').split(',')[0], 'mas Alvin', 'an account a DOCK marker names greets the person');
});

test('the template fills its placeholders from the ledger: blockers, no blocker, only notes; an unknown placeholder is empty; the marker stays', () => {
  const pulls = [{ url: PR, headSha: 'abc1234def' }];
  const values = (findings: ReturnType<typeof finding>[], verdictText = 'request-change') => reviewTemplateValues({ key: 'QRD-1473', verdict: verdictText, findings } as unknown as Orchestration, pulls, 2, 'Indra');
  const blockers = values([finding('blocker', 'No tooltip on [size](https://evil.example)'), finding('non-blocking', 'Rename helper'), finding('nit', 'spacing')]);
  assert.deepStrictEqual(blockers, {
    author: 'Indra', ticket: 'QRD-1473', round: '2', sha: 'abc1234', pr: `<${PR}>`, status: 'ada blocker 1', lgtm: '',
    blockers: '1) No tooltip on [size]\u200B(<https://evil.example>)', notes: '1) Rename helper',
  });
  const clean = values([], 'approve');
  assert.strictEqual(fillTemplate(DEFAULT_REVIEW_POST_TEMPLATE, clean), 'mas Indra, gak ada blocker. lgtm catatan:');
  const notes = values([finding('non-blocking', 'Copy kurang jelas'), finding('non-blocking', 'Label inggris')], 'approve');
  assert.strictEqual(fillTemplate('{{ticket}} r{{round}} @ {{sha}}: {{status}}, {{lgtm}}. {{notes}} {{nope}}', notes), 'QRD-1473 r2 @ abc1234: gak ada blocker, lgtm. 1) Copy kurang jelas 2) Label inggris');
  assert.strictEqual(withMarker(fillTemplate('{{blockers}}\nDOCK-FIX round 1 · head x', blockers), 'M'), '1) No tooltip on [size]\u200B(<https://evil.example>)\nM');
});

test('the message format settings: formats, skill names and template length', () => {
  assert.ok(isMessageSetting('reviewPostFormat', 'skill') && isMessageSetting('reviewPostFormat', 'template') && !isMessageSetting('reviewPostFormat', 'builtin'));
  assert.ok(isMessageSetting('reviewReplyFormat', 'builtin') && !isMessageSetting('reviewReplyFormat', 'html'));
  assert.ok(isMessageSetting('reviewPostSkill', 'plugin:skill_2') && !isMessageSetting('reviewPostSkill', '-bad') && !isMessageSetting('reviewReplySkill', 'a'.repeat(62)));
  assert.ok(isMessageSetting('reviewReplyTemplate', 'x'.repeat(2000)) && !isMessageSetting('reviewReplyTemplate', 'x'.repeat(2001)) && !isMessageSetting('reviewPostTemplate', ' '));
  assert.deepStrictEqual(messageFormat('reply', new Map([['reviewReplyFormat', 'template'], ['reviewReplySkill', 'Bad Name']])), { format: 'template', skill: 'review-message', template: DEFAULT_REVIEW_REPLY_TEMPLATE });
});

test('the marker carries the ledger verdict; a skill post waits at least a minute', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  w.deps.settings = async () => ({ ...SKILL_SETTINGS, postDelayMinutes: 0 });
  const sent: string[] = [];
  w.deps.postDiscord = async (_url, content) => { sent.push(content); return { id: 'msg1', skipped: [] }; };
  await w.review.tick();
  await w.review.ledger(verdict({ verdict: 'request-change', findings: [finding('blocker', 'No tooltip'), finding('blocker', 'Old', '2026-10-27')] } as Partial<Orchestration>));
  const record = w.records[0];
  assert.strictEqual(record.postAt?.getTime(), NOW.getTime() + 60_000, 'a delay of 0 still waits a minute in skill mode');
  w.deps.newestReply = async () => '<<<DISCORD\nmas indra, ada blocker 1: tooltip hilang\n<<<AKHIR DISCORD>>>';
  w.deps.now = at(1);
  await w.review.tick();
  assert.strictEqual(w.pushes.at(-1)?.title, 'QRD-1473: review post ready, sends in 1 min');
  w.deps.now = at(2);
  await w.review.tick();
  assert.strictEqual(sent[0], 'mas indra, ada blocker 1: tooltip hilang\nDOCK-REVIEW on it by <@111> · round 1 · @ abc1234 · Request change · 1 blocker');
  assert.strictEqual(markerVerdict({ key: 'QRD-1473', verdict: 'approve', findings: [finding('non-blocking', 'x')] } as unknown as Orchestration), 'Approve with comments · 0 blocker');
});

test('the skill message is read only from the round, so a reused session never posts the text of an earlier round', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  w.deps.settings = async () => ({ ...SKILL_SETTINGS, postDelayMinutes: 0 });
  await w.review.tick();
  await w.review.ledger(verdict({ verdict: 'approve', findings: [] } as Partial<Orchestration>));
  const record = w.records[0];
  const asked: Date[] = [];
  w.deps.newestReply = async (_sessionId, since) => { asked.push(since); return null; };
  w.deps.now = at(1);
  await w.review.tick();
  assert.deepStrictEqual(asked, [record.startedAt]);
  assert.notStrictEqual(record.postDetail, 'Review text and verdict disagree');
});

test('a skill message that says no blocker over a request-change verdict, or blockers over an approve, is held with one push until the owner edits it', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  w.deps.settings = async () => ({ ...SKILL_SETTINGS, postDelayMinutes: 0 });
  const sent: string[] = [];
  w.deps.postDiscord = async (_url, content) => { sent.push(content); return { id: 'msg1', skipped: [] }; };
  await w.review.tick();
  await w.review.ledger(verdict({ verdict: 'request-change', findings: [finding('blocker', 'Login gagal di FE lokal')] } as Partial<Orchestration>));
  const record = w.records[0];
  w.deps.newestReply = async () => '<<<DISCORD\nmas indra, gak ada blocker dari sisi kode, cuma FE lokal gak bisa login\n<<<AKHIR DISCORD>>>';
  const pushes = w.pushes.length;
  for (const minutes of [1, 2, 20, 60]) {
    w.deps.now = at(minutes);
    await w.review.tick();
  }
  assert.strictEqual(sent.length, 0, 'a contradictory review never goes out, not even as the template');
  assert.deepStrictEqual([record.postStatus, record.postDetail], ['pending', TEXT_DISAGREES]);
  assert.strictEqual(record.postText, 'mas indra, gak ada blocker dari sisi kode, cuma FE lokal gak bisa login\nDOCK-REVIEW on it by <@111> · round 1 · @ abc1234 · Request change · 1 blocker', 'the session text waits for the owner');
  assert.deepStrictEqual(w.pushes.slice(pushes).map((push) => push.title), ['QRD-1473: review text and verdict disagree'], 'one push');
  assert.strictEqual(await w.review.editPost(record.id, 'mas indra, ada blocker 1: FE lokal gak bisa login'), true);
  await w.review.tick();
  assert.strictEqual(sent[0], 'mas indra, ada blocker 1: FE lokal gak bisa login\nDOCK-REVIEW on it by <@111> · round 1 · @ abc1234 · Request change · 1 blocker', 'the owner edit goes out');

  const marker = (verdictText: string) => reviewMarker('111', 1, 'abc1234', verdictText);
  assert.strictEqual(textDisagrees('mas indra, ada blocker 1: tooltip hilang', marker('Approve · 0 blocker')), true);
  assert.strictEqual(textDisagrees('Request change, tooltip hilang', marker('Approve with comments · 0 blocker')), true);
  assert.strictEqual(textDisagrees('mas indra, gak ada blocker, lgtm', marker('Approve with comments · 0 blocker')), false);
  assert.strictEqual(textDisagrees('QRD-1473 · Approve · 0 blocker', marker('Approve · 0 blocker')), false);
  assert.strictEqual(textDisagrees('mas indra, ada blocker 1', marker('Request change · 1 blocker')), false);
  assert.strictEqual(textDisagrees('mas indra, lgtm', marker('Request change · 0 blocker')), false, 'a request change with no blocker is not held');
});

test('an owner edit made after the due list was read is never overwritten by the skill message or the fallback', async () => {
  for (const reply of [SKILL_BLOCK, null]) {
    const w = world({ rows: [row({ url: THREAD })] });
    w.deps.settings = async () => SKILL_SETTINGS;
    const sent: string[] = [];
    w.deps.postDiscord = async (_url, content) => { sent.push(content); return { id: 'msg1', skipped: [] }; };
    w.deps.newestReply = async () => reply;
    await w.review.tick();
    await w.review.ledger(verdict());
    const stale = { ...w.records[0] };
    await w.review.editPost('r1', 'mas indra, owner text.');
    w.deps.duePosts = async () => [stale];
    w.deps.now = at(16);
    await w.review.tick();
    assert.match(sent[0] ?? '', /^mas indra, owner text\.\nDOCK-REVIEW on it by <@111>/, String(reply));
  }
});

test('template values cannot hide a link, and images of a ticket that is not on this blackboard are not uploaded', async () => {
  const w = world({ rows: [row({ url: THREAD, createdBy: '[Indra](https://evil.example/a)' })] });
  const sent: Array<{ content: string; files?: unknown }> = [];
  w.deps.postDiscord = async (_url, content, options) => { sent.push({ content, files: options.files }); return { id: 'msg1', skipped: [] }; };
  await w.review.tick();
  await w.review.ledger(verdict());
  assert.match(w.records[0].postText ?? '', /^mas \[Indra\]\u200B\(<https:\/\/evil\.example\/a>\), gak ada blocker/);

  w.records[0].postImages = JSON.stringify(['a.png']);
  w.deps.imageRoot = async () => null;
  w.deps.now = at(3);
  await w.review.tick();
  assert.strictEqual(sent[0].files, undefined);
  assert.deepStrictEqual([w.pushes.at(-1)?.title, w.pushes.at(-1)?.body], ['QRD-1473: images left out of the review post', 'a.png']);
});

test('a running review whose session went idle without a verdict for 15 min fails with a push, and the same head is reviewed again in the same round, twice at most', async () => {
  const MIN = 60_000;
  const w = world();
  assert.strictEqual(await w.review.tick(), 1);
  const record = w.records[0];
  let now = NOW.getTime() + 14 * MIN;
  w.deps.now = () => new Date(now);
  assert.strictEqual(await w.review.tick(), 0);
  assert.strictEqual(record.status, 'running', 'under 15 min it waits');
  now += 2 * MIN;
  w.busy.add('s1');
  assert.strictEqual(await w.review.tick(), 0);
  assert.strictEqual(record.status, 'running', 'a session still at work keeps it running');
  w.busy.clear();

  assert.strictEqual(await w.review.tick(), 1);
  assert.deepStrictEqual([w.records.length, record.status, record.detail, record.round, record.retries, record.sessionId, record.startedAt.getTime()], [1, 'running', null, 1, 1, 's2', now]);
  assert.deepStrictEqual(w.pushes, [{ title: `QRD-1473: ${ENDED_DETAIL}`, body: 'DOCK starts the review again on the next look.', url: '/agents', tag: `auto-review-${record.id}` }]);

  now += 16 * MIN;
  assert.strictEqual(await w.review.tick(), 1);
  assert.deepStrictEqual([record.status, record.round, record.retries, record.sessionId, w.opened.length], ['running', 1, 2, 's3', 3]);

  now += 16 * MIN;
  assert.strictEqual(await w.review.tick(), 0);
  assert.deepStrictEqual([record.status, record.detail, w.opened.length], ['failed', ENDED_DETAIL, 3]);
  assert.strictEqual(w.pushes.length, 3);
  assert.strictEqual(w.pushes[2].body, `DOCK already started it again ${MAX_REVIEW_RETRIES} times; review it by hand on Agents.`);
  assert.strictEqual(w.review.skipReason('t1'), 'same head commit, review failed 3 times');
  now += MIN;
  assert.strictEqual(await w.review.tick(), 0);
  assert.deepStrictEqual([w.opened.length, w.pushes.length], [3, 3], 'left failed, pushed once');
});

test('a failed review on the same head is started again with its own round number, also the last round; other statuses stay already reviewed', async () => {
  const w = world();
  await w.review.tick();
  Object.assign(w.records[0], { status: 'failed', detail: 'No slot', round: 3 });
  assert.strictEqual(await w.review.tick(), 1, 'a failed last round does not close the arena');
  assert.deepStrictEqual([w.records.length, w.records[0].status, w.records[0].round, w.records[0].retries, w.records[0].sessionId], [1, 'running', 3, 1, 's2']);

  const moved = world({ headSha: 'def5678' });
  moved.records.push({ ...w.records[0], status: 'failed', headSha: 'abc1234', round: 3 });
  assert.strictEqual(await moved.review.tick(), 0);
  assert.strictEqual(moved.review.skipReason('t1'), 'arena closed: 3 rounds', 'a new head after a failed last round does not open a fourth');

  for (const status of ['blockers', 'clean', 'lgtm']) {
    const settled = world();
    await settled.review.tick();
    Object.assign(settled.records[0], { status, round: 1 });
    assert.strictEqual(await settled.review.tick(), 0, status);
    assert.strictEqual(settled.review.skipReason('t1'), status === 'blockers' ? 'same head commit, already reviewed' : 'arena closed: approved');
  }
});

test('a review session that cannot start is tried twice more on the same head, then left failed with one push', async () => {
  const w = world({ failOpen: true });
  for (let i = 0; i < 3; i += 1) assert.strictEqual(await w.review.tick(), 0);
  assert.deepStrictEqual([w.records.length, w.records[0].status, w.records[0].detail, w.records[0].retries], [1, 'failed', 'No slot', 2]);
  assert.deepStrictEqual(w.pushes, [{ title: 'QRD-1473: review did not start', body: 'No slot. DOCK tried 3 times on this head commit; review it by hand on Agents.', url: '/agents', tag: `auto-review-${w.records[0].id}` }]);
  assert.strictEqual(await w.review.tick(), 0);
  assert.deepStrictEqual([w.review.skipReason('t1'), w.pushes.length], ['same head commit, review failed 3 times', 1]);
});

test('the skill review prompt names the PR author as the person behind a webhook post', async () => {
  const w = world({ rows: [row({ url: THREAD, createdBy: 'pr-danu', messages: [{ id: 'h1', author: 'danu', authorId: '290342257654104075', avatar: '', mine: false, at: NOW.toISOString(), text: 'on it mas', mentions: [], attachments: [] }] } as Partial<ThreadRow>)] });
  w.deps.settings = async () => SKILL_SETTINGS;
  await w.review.tick();
  assert.match(w.opened[0]?.prompt ?? '', /Author PR ini danu: sapa "mas danu" di pesan itu, bukan nama pemilik DOCK ini/);
});

const HOUR = 3_600_000;
const claimedAgo = (hours: number) => ({ messageId: 'm2', authorId: 'me', author: 'Danu', mine: true, at: new Date(NOW.getTime() - hours * HOUR).toISOString() });
const RETRIGGER_PUSH = 'QRD-1473: on it 24 h without a review, DOCK started one';

function retriggerWorld(extra: Partial<ThreadRow> = {}, options: Parameters<typeof world>[0] = {}) {
  const w = world({ enabled: false, ...options, rows: [row({ claim: claimedAgo(25), ownClaim: claimedAgo(25), ...extra })] });
  w.deps.settings = async () => ({ ...SETTINGS, enabled: options.enabled ?? false, onItRetrigger: true, onItRetriggerHours: 24 });
  return w;
}

test('an on it without a result is left alone while the setting is off', async () => {
  const w = world({ enabled: false, rows: [row({ claim: claimedAgo(25), ownClaim: claimedAgo(25) })] });
  assert.strictEqual(await w.review.tick(), 0);
  assert.deepStrictEqual([w.opened.length, w.pushes.length, w.records.length], [0, 0, 0]);
});

test('an on it with no result after 24 h starts one review round and one push, and no second one within 24 h', async () => {
  const w = retriggerWorld();
  assert.strictEqual(await w.review.tick(), 1);
  assert.deepStrictEqual(w.records.map((record) => [record.prUrl, record.headSha, record.round, record.sessionId]), [[PR, 'abc1234', 1, 's1']]);
  assert.deepStrictEqual(w.pushes.map((push) => push.title), [RETRIGGER_PUSH]);
  Object.assign(w.records[0], { status: 'blockers', finishedAt: new Date(NOW.getTime() + HOUR) });
  w.deps.now = () => new Date(NOW.getTime() + 2 * HOUR);
  assert.strictEqual(await w.review.tick(), 0, 'the next look within 24 h starts nothing');
  assert.deepStrictEqual([w.opened.length, w.pushes.length], [1, 1]);
  assert.ok(w.retriggers.get('t1'), 'the trigger time is kept in the store');

  w.deps.now = () => new Date(NOW.getTime() + 25 * HOUR);
  assert.strictEqual(await w.review.tick(), 1, 'a day later with still no result it starts again');
  assert.deepStrictEqual(w.records.map((record) => [record.headSha, record.round, record.status]), [['abc1234', 2, 'running']], 'the same head reuses its record');
});

test('an old on it past 72 h is still reviewed by this path, with auto review on or off', async () => {
  for (const enabled of [false, true]) {
    const w = retriggerWorld({ claim: claimedAgo(100), ownClaim: claimedAgo(100) }, { enabled });
    assert.strictEqual(await w.review.tick(), 1, String(enabled));
    assert.deepStrictEqual([w.records.length, w.pushes.map((push) => push.title)], [1, [RETRIGGER_PUSH]]);
  }
});

test("the owner's verdict or the owner's DOCK review post after the on it is a result; a thanks or a DOCK-FIX from the owner's webhook is not", async () => {
  const after = new Date(NOW.getTime() - 20 * HOUR);
  const own = { authorId: 'me', author: 'Danu', mine: true };
  const hook = { authorId: '9', author: 'Danu (DOCK)', webhookId: '9' };
  for (const [text, extra] of [
    ['lgtm mas', own],
    ['mas indra, gak ada blocker', own],
    ['ada blocker 1, cek lagi', own],
    ['catatan: rename the column', own],
    ['mas indra, gak ada blocker.\nDOCK-REVIEW on it by <@111> · round 1 · @ abc1234 · Approve · 0 blocker', hook],
  ] as const) {
    const w = retriggerWorld({ messages: [message('r1', after, text, extra)] });
    assert.strictEqual(await w.review.tick(), 0, text);
    assert.strictEqual(w.opened.length, 0, text);
  }
  for (const [text, extra] of [
    ['makasih mas Indra 🙏', hook],
    ['DOCK-FIX round 1 · head abc1234\n1) fixed', hook],
    ['DOCK-REVIEW on it by <@222> · round 1 · @ abc1234 · Approve · 0 blocker', { authorId: '7', author: 'Aken (DOCK)', webhookId: '7' }],
    ['ok nanti aku cek', own],
  ] as const) {
    const w = retriggerWorld({ messages: [message('r1', after, text, extra)] });
    assert.strictEqual(await w.review.tick(), 1, text);
  }
  const before = retriggerWorld({ messages: [message('r1', new Date(NOW.getTime() - 30 * HOUR), 'lgtm mas', own)] });
  assert.strictEqual(await before.review.tick(), 1, 'a verdict from before the on it is not its result');
});

test('a head that already has a record is reviewed again on that record, without a second one', async () => {
  const w = retriggerWorld();
  w.records.push({ id: 'old', prUrl: PR, headSha: 'abc1234', ticketKey: 'QRD-1473', threadUrl: 'https://discord.com/channels/g/t1', sessionId: 's0', status: 'blockers', detail: '1 blocker', startedAt: new Date(NOW.getTime() - 50 * HOUR), finishedAt: new Date(NOW.getTime() - 49 * HOUR), round: 1, postStatus: null, postAt: null, postText: null, postMessageId: null, postDetail: null, postImages: null });
  assert.strictEqual(await w.review.tick(), 1);
  assert.deepStrictEqual(w.records.map((record) => [record.id, record.status, record.sessionId, record.round]), [['old', 'running', 's1', 1]]);
});

test('a closed pull request, a review running now, two approvals or the last round spent start nothing', async () => {
  const closed = retriggerWorld({}, { open: false });
  assert.strictEqual(await closed.review.tick(), 0);
  assert.deepStrictEqual([closed.opened.length, closed.pushes.length], [0, 0]);

  const running = retriggerWorld();
  running.records.push({ id: 'run', prUrl: PR, headSha: 'abc1234', ticketKey: 'QRD-1473', threadUrl: 'https://discord.com/channels/g/t1', sessionId: 's0', status: 'running', detail: null, startedAt: new Date(NOW.getTime() - 26 * HOUR), finishedAt: null, round: 1, postStatus: null, postAt: null, postText: null, postMessageId: null, postDetail: null, postImages: null });
  running.busy.add('s0');
  assert.strictEqual(await running.review.tick(), 0);

  const approved = retriggerWorld({ onIt: ['Danu', 'Aken', 'Rizal'], messages: [message('a1', new Date(NOW.getTime() - 3 * HOUR), 'lgtm', { authorId: 'u3', author: 'Aken' }), message('a2', new Date(NOW.getTime() - 2 * HOUR), 'lgtm mas', { authorId: 'u4', author: 'Rizal' })] });
  assert.strictEqual(await approved.review.tick(), 0);

  const spent = retriggerWorld();
  spent.records.push({ id: 'last', prUrl: PR, headSha: 'abc1234', ticketKey: 'QRD-1473', threadUrl: 'https://discord.com/channels/g/t1', sessionId: 's0', status: 'blockers', detail: '1 blocker', startedAt: new Date(NOW.getTime() - 20 * HOUR), finishedAt: new Date(NOW.getTime() - 19 * HOUR), round: 3, postStatus: null, postAt: null, postText: null, postMessageId: null, postDetail: null, postImages: null });
  assert.strictEqual(await spent.review.tick(), 0);
  assert.strictEqual(spent.pushes.length, 0);
});

test('the auto review prompt downloads the thread and opens every image before judging', () => {
  const prompt = reviewPrompt('QRD-1582', ['https://github.com/o/fe/pull/1281'], 'https://discord.com/channels/g/1575436424176468061');
  assert.match(prompt, /node \$K\/discord-files\.cjs https:\/\/discord\.com\/channels\/g\/1575436424176468061 "<evidence>\/<MMDD>\/QRD-1582-discord"/);
  assert.match(prompt, /Buka setiap gambar dan PDF yang disimpan pakai Read sebelum menilai/);
  assert.match(prompt, /Teruskan path gambar itu ke subagent yang menilai \(sous-pr-reviewer, sous-arbiter\)/);
  assert.match(prompt, /sebut gambar mana yang dicek dan apa isinya terhadap AC/);
});

test('a review that stopped on the Claude usage limit costs no retry, waits 30 min and starts again; with rotation off the push says to turn it on', async () => {
  const MIN = 60_000;
  const w = world();
  const errors = new Map<string, string>();
  w.deps.sessionError = async (id) => errors.get(id) ?? null;
  w.deps.rotationOn = async () => false;
  await w.review.tick();
  const record = w.records[0];
  let now = NOW.getTime() + 16 * MIN;
  w.deps.now = () => new Date(now);
  errors.set('s1', "You've hit your weekly limit · resets Nov 28, 8pm (UTC)");
  assert.strictEqual(await w.review.tick(), 0);
  assert.deepStrictEqual([record.status, record.detail, record.retries ?? 0], ['failed', LIMIT_DETAIL, 0]);
  assert.match(w.pushes[0].body, /Turn on auto rotate in Settings › Claude accounts/);
  assert.strictEqual(w.review.skipReason('t1'), 'waiting for the Claude usage limit');
  now += 31 * MIN;
  assert.strictEqual(await w.review.tick(), 1);
  assert.deepStrictEqual([record.status, record.retries ?? 0, record.sessionId], ['running', 0, 's2'], 'started again without spending a retry');
});

test('a review recorded as ended before DOCK told limits apart, with its retries spent, starts again when its session hit the limit', async () => {
  const w = world();
  w.deps.sessionError = async (id) => (id === 's9' ? "You've hit your weekly limit" : null);
  await w.review.tick();
  Object.assign(w.records[0], { status: 'failed', detail: ENDED_DETAIL, retries: MAX_REVIEW_RETRIES, sessionId: 's9', finishedAt: new Date(NOW.getTime() - 60 * 60_000) });
  assert.strictEqual(await w.review.tick(), 1);
  assert.deepStrictEqual([w.records[0].status, w.records[0].retries], ['running', MAX_REVIEW_RETRIES]);
  Object.assign(w.records[0], { status: 'failed', detail: ENDED_DETAIL, sessionId: 's8' });
  assert.strictEqual(await w.review.tick(), 0, 'a real failure with its retries spent stays failed');
});

test('a teammate is called by the first word of the name longer than one letter', () => {
  assert.strictEqual(callName('M Danu Seta W'), 'danu');
  assert.strictEqual(callName('Dwi Indra'), 'dwi');
  assert.strictEqual(callName('Aken Setiawan'), 'aken');
  assert.match(reviewPrompt('QRD-1684', ['https://github.com/o/r/pull/1'], 'https://discord.com/t', 'review-message', null, 'M Danu Seta W'), /sapa "mas danu"/);
});

test('an approve whose text says there is no blocker is not held for disagreeing', () => {
  const approve = 'DOCK-REVIEW on it by <@1> · round 2 · @ 3ce74e1 · Approve with comments · 0 blocker';
  assert.strictEqual(textDisagrees('mas danu, gak ada blocker. dua blocker kemarin udah beres di 3ce74e1: getOutput sekarang kirim 1.3.0', approve), false);
  assert.strictEqual(textDisagrees('mas indra, ada blocker 1, belum bisa approve.', approve), true);
});

test('in personality mode the review prompt asks for the message with review-message in that voice, and the post waits for the skill message', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  w.deps.settings = async () => ({ ...SETTINGS, message: { format: 'personality', skill: 'my-own-skill', template: DEFAULT_REVIEW_POST_TEMPLATE, style: 'One line per finding, no greeting.' } });
  await w.review.tick();
  assert.strictEqual(w.opened[0].prompt, reviewPrompt('QRD-1473', [PR], THREAD, 'review-message', null, 'Indra', 'One line per finding, no greeting.'));
  assert.match(w.opened[0].prompt, /pakai skill review-message sebagai bagian akhir balasanmu\.\nTulis pesan itu dengan gaya ini: One line per finding, no greeting\.\n/);
});

test('a blocker the author already argued in the thread holds the post until the owner keeps the blocker or accepts the argument', async () => {
  const argued = () => [
    message('m0', new Date(NOW.getTime() - 120 * 60_000), `QRD-1473 please review ${PR}`),
    message('m4', new Date(NOW.getTime() - 30 * 60_000), 'AC 5 dipindah ke QRD-1725, salinan groupInfo masih dibaca FE jadi write-nya belum boleh dihapus sekarang.'),
  ];
  const w = world({ rows: [row({ url: THREAD, createdById: 'u2', messages: argued() })] });
  let posts = 0;
  w.deps.postDiscord = async () => { posts += 1; return { id: 'msg1', skipped: [] }; };
  await w.review.tick();
  await w.review.ledger(verdict({ verdict: 'request-change', findings: [finding('blocker', 'AC 5 bahamuth writes remain')] } as Partial<Orchestration>));
  const record = w.records[0];
  w.deps.now = () => new Date(NOW.getTime() + 3 * 60_000);
  await w.review.tick();
  assert.deepStrictEqual([posts, record.postStatus, record.postDetail], [0, 'pending', AUTHOR_ARGUED]);
  assert.strictEqual(w.pushes.at(-1)?.title, 'QRD-1473: blocker the author already argued');
  await w.review.tick();
  assert.strictEqual(posts, 0, 'held until the owner chooses');
  await assert.rejects(w.review.acceptArgument(record.id), /session is gone/, 'no session to tell');
  assert.strictEqual(await w.review.keepBlocker(record.id), true);
  await w.review.tick();
  assert.deepStrictEqual([posts, record.postStatus], [1, 'sent']);
  await assert.rejects(w.review.keepBlocker(record.id), /argued blocker/);

  const quiet = world({ rows: [row({ url: THREAD, createdById: 'u2', messages: [message('m0', new Date(NOW.getTime() - 120 * 60_000), `QRD-1473 please review ${PR}`), message('m4', new Date(NOW.getTime() - 30 * 60_000), 'ok mas')] })] });
  await quiet.review.tick();
  await quiet.review.ledger(verdict({ verdict: 'request-change', findings: [finding('blocker', 'AC 5 bahamuth writes remain')] } as Partial<Orchestration>));
  quiet.deps.now = () => new Date(NOW.getTime() + 3 * 60_000);
  await quiet.review.tick();
  assert.strictEqual(quiet.records[0].postStatus, 'sent', 'a short reply is not an argument');

  const clean = world({ rows: [row({ url: THREAD, createdById: 'u2', messages: argued() })] });
  await clean.review.tick();
  await clean.review.ledger(verdict());
  clean.deps.now = () => new Date(NOW.getTime() + 3 * 60_000);
  await clean.review.tick();
  assert.strictEqual(clean.records[0].postStatus, 'sent', 'an approve is never held');
});

test('accepting the argument tells the review session, and its new message goes out as a follow-up on the same thread', async () => {
  const w = world({ rows: [row({ url: THREAD, createdById: 'u2', messages: [
    message('m0', new Date(NOW.getTime() - 120 * 60_000), `QRD-1473 please review ${PR}`),
    message('m4', new Date(NOW.getTime() - 30 * 60_000), 'AC 5 dipindah ke QRD-1725, salinan groupInfo masih dibaca FE jadi write-nya belum boleh dihapus sekarang.'),
  ] })] });
  const prompts: Array<{ sessionId: string; prompt: string }> = [];
  const sent: string[] = [];
  let ledger = verdict({ verdict: 'request-change', findings: [finding('blocker', 'AC 5 bahamuth writes remain')] } as Partial<Orchestration>);
  let reply: string | null = null;
  w.deps.continueReview = async (sessionId, prompt) => { prompts.push({ sessionId, prompt }); return true; };
  w.deps.withSessionSince = async () => [...w.records].reverse();
  w.deps.review = async () => ledger;
  w.deps.newestReply = async (_, since) => (reply && since.getTime() <= NOW.getTime() + 4 * 60_000 ? reply : null);
  w.deps.postDiscord = async (_, content) => { sent.push(content); return { id: `msg${sent.length}`, skipped: [] }; };
  await w.review.tick();
  await w.review.ledger(ledger);
  const record = w.records[0];
  w.deps.now = () => new Date(NOW.getTime() + 3 * 60_000);
  await w.review.tick();
  assert.strictEqual(record.postDetail, AUTHOR_ARGUED);
  assert.strictEqual(await w.review.acceptArgument(record.id), true);
  assert.deepStrictEqual([record.postStatus, record.postDetail, prompts[0].sessionId], ['superseded', ARGUMENT_ACCEPTED, 's1']);
  assert.match(prompts[0].prompt, /menerima argumen author/);
  await w.review.tick();
  assert.strictEqual(sent.length, 0, 'nothing before the session writes');

  ledger = verdict({ verdict: 'approve', verdictAt: new Date(NOW.getTime() + 4 * 60_000).toISOString(), findings: [finding('blocker', 'AC 5 bahamuth writes remain', 'x')] } as Partial<Orchestration>);
  reply = `ok.\n${DISCORD_OPEN}\nmas indra, gak ada blocker. ac 5 dipindah ke qrd-1725.\n${DISCORD_CLOSE}`;
  w.deps.now = () => new Date(NOW.getTime() + 5 * 60_000);
  await w.review.tick();
  assert.deepStrictEqual([record.postStatus, record.postDetail, record.status], ['pending', FOLLOW_UP, 'clean']);
  assert.match(record.postText ?? '', /^mas indra, gak ada blocker[\s\S]*· Approve · 0 blocker$/);
  w.deps.now = () => new Date(NOW.getTime() + 7 * 60_000);
  await w.review.tick();
  assert.deepStrictEqual([sent.length, record.postStatus], [1, 'sent'], 'the follow-up is not held again');
  w.deps.now = () => new Date(NOW.getTime() + 9 * 60_000);
  await w.review.tick();
  assert.strictEqual(sent.length, 1, 'the same message is not posted twice');
});

test('a review session that changes its message after the post sends a follow-up; a busy or unchanged session does not', async () => {
  const w = world({ rows: [row({ url: THREAD })] });
  const sent: string[] = [];
  let reply: string | null = null;
  let ledger = verdict({ verdict: 'request-change', findings: [finding('blocker', 'No tooltip')] } as Partial<Orchestration>);
  w.deps.withSessionSince = async () => [...w.records].reverse();
  w.deps.review = async () => ledger;
  w.deps.newestReply = async () => reply;
  w.deps.postDiscord = async (_, content) => { sent.push(content); return { id: `msg${sent.length}`, skipped: [] }; };
  await w.review.tick();
  await w.review.ledger(ledger);
  w.deps.now = () => new Date(NOW.getTime() + 3 * 60_000);
  await w.review.tick();
  assert.strictEqual(sent.length, 1);
  await w.review.tick();
  assert.strictEqual(sent.length, 1, 'no change, no follow-up');

  ledger = verdict({ verdict: 'approve', verdictAt: new Date(NOW.getTime() + 4 * 60_000).toISOString(), findings: [finding('blocker', 'No tooltip', 'x')] } as Partial<Orchestration>);
  reply = `${DISCORD_OPEN}\nmas indra, gak ada blocker.\n${DISCORD_CLOSE}`;
  w.busy.add('s1');
  w.deps.now = () => new Date(NOW.getTime() + 5 * 60_000);
  await w.review.tick();
  assert.strictEqual(w.records[0].postStatus, 'sent', 'waits while the session runs');
  w.busy.delete('s1');
  await w.review.tick();
  assert.deepStrictEqual([w.records[0].postStatus, w.records[0].postDetail], ['pending', FOLLOW_UP]);
  assert.strictEqual(w.pushes.at(-1)?.title, 'QRD-1473: follow-up post sends in 2 min');

  const restarted = world({ rows: [row({ url: THREAD })] });
  restarted.records.push({ ...w.records[0], id: 'old', postStatus: 'sent', postAt: new Date(NOW.getTime() - 10 * 60_000), postText: 'mas indra, ada blocker 1.\nDOCK-REVIEW on it by <@111> · round 1 · @ abc1234 · Request change · 1 blocker', status: 'blockers' });
  restarted.deps.withSessionSince = async () => [...restarted.records];
  restarted.deps.review = async () => verdict({ verdict: 'approve', verdictAt: new Date(NOW.getTime() - 5 * 60_000).toISOString() } as Partial<Orchestration>);
  restarted.deps.newestReply = async (_, since) => (since.getTime() <= NOW.getTime() - 5 * 60_000 ? `${DISCORD_OPEN}\nmas indra, gak ada blocker.\n${DISCORD_CLOSE}` : null);
  await restarted.review.tick();
  assert.strictEqual(restarted.records[0].postStatus, 'sent', 'a message written before this DOCK started is not posted again');

});

test('reviewNow starts the next round of the thread that links the pull request, and says why when none does', async () => {
  const w = world({ enabled: true, rows: [row({ claim: claimedAgo(100), ownClaim: claimedAgo(100) })] });
  assert.strictEqual(await w.review.reviewNow('https://github.com/o/r/pull/999'), 'no Discord review thread links this pull request');
  assert.strictEqual(await w.review.reviewNow(PR), null);
  assert.deepStrictEqual(w.records.map((record) => [record.prUrl, record.round]), [[PR, 1]]);
  assert.strictEqual(await w.review.reviewNow('not a url'), 'not a pull request url');
  const unclaimed = world({ enabled: true, rows: [row({ claim: null, ownClaim: null })] });
  assert.strictEqual(await unclaimed.review.reviewNow(PR), 'the owner has not said on it in the review thread');
});
