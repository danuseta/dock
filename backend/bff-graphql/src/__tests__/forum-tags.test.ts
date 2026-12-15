import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { sendBroadcast, type BroadcastDeps } from '../integrations/broadcast';
import { DiscordService } from '../integrations/discord';
import { ForumTags, nameTag, priorityTag, reviewerCountTag, tagIds, type DiscordAnswer, type ForumTagDeps } from '../integrations/forum-tags';

const FORUM = [
  { id: 't-urgent', name: 'urgent' }, { id: 't-high', name: 'high' }, { id: 't-medium', name: 'medium' }, { id: 't-low', name: 'low' },
  { id: 't-done', name: 'done' }, { id: 't-over', name: 'OverDue' }, { id: 't-2', name: '-2' }, { id: 't-1', name: '-1' },
  { id: 't-aken', name: 'aken' }, { id: 't-yusril', name: 'yusril' },
];

function world(overrides: Partial<ForumTagDeps> = {}, answers: Record<string, DiscordAnswer> = {}) {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const logs: string[] = [];
  const threads = new Map<string, string>();
  let refused: string | null = null;
  const deps: ForumTagDeps = {
    token: async () => 'bot',
    webhookUrl: async () => 'https://discord.com/api/webhooks/1/x',
    webhookChannel: async () => 'forum-1',
    request: async (method, path, _token, body) => {
      calls.push({ method, path, body });
      const answer = answers[`${method} ${path}`];
      if (answer) return answer;
      if (method === 'GET' && path === '/channels/forum-1') return { status: 200, body: { id: 'forum-1', available_tags: FORUM } };
      if (method === 'GET' && path === '/channels/thread-9') return { status: 200, body: { id: 'thread-9', parent_id: 'forum-1', applied_tags: ['t-2', 't-high'] } };
      if (method === 'PATCH') return { status: 200, body: {} };
      return { status: 404, body: null };
    },
    settings: async () => ({}),
    ownerNames: () => ['aken', 'Aken Pratama'],
    threadOf: async (key) => threads.get(key) ?? null,
    rememberThread: async (key, threadId) => { threads.set(key, threadId); },
    refusedAt: async () => refused,
    setRefused: async (at) => { refused = at; },
    now: () => 0,
    log: (message) => { logs.push(message); },
    ...overrides,
  };
  return { deps, calls, logs, threads, refused: () => refused };
}

test('the reviewer count tag is -1 for a Bug-only post, a UAT fix or a hotfix, and -2 otherwise', () => {
  assert.strictEqual(reviewerCountTag({ tickets: [{ key: 'A-1', issueType: 'Bug' }, { key: 'A-2', issueType: 'bug' }] }), '-1');
  assert.strictEqual(reviewerCountTag({ tickets: [{ key: 'A-1', issueType: 'Bug' }, { key: 'A-2', issueType: 'Story' }] }), '-2');
  assert.strictEqual(reviewerCountTag({ tickets: [{ key: 'A-1', issueType: 'Story' }], uatFix: true }), '-1');
  assert.strictEqual(reviewerCountTag({ tickets: [{ key: 'A-1', issueType: 'Task' }], threadName: '[HOTFIX] QRD-1730 billing' }), '-1');
  assert.strictEqual(reviewerCountTag({ tickets: [{ key: 'A-1', issueType: null }] }), '-2');
});

test('the Jira priority maps to a tag, the highest of the group wins, and an unknown one gives none', () => {
  assert.deepStrictEqual(
    [priorityTag(['Highest']), priorityTag(['High']), priorityTag(['Medium']), priorityTag(['Low']), priorityTag(['Lowest']), priorityTag(['Low', 'High']), priorityTag([null]), priorityTag(['Blocker'])],
    ['urgent', 'high', 'medium', 'low', 'low', 'high', null, null],
  );
});

test('the name tag matches the owner name in any case, a word of the full name too, and never a priority tag', () => {
  assert.strictEqual(nameTag(['Aken'], FORUM)?.id, 't-aken');
  assert.strictEqual(nameTag(['M Yusril Ihza'], FORUM)?.id, 't-yusril');
  assert.strictEqual(nameTag(['danu', 'M Danu Seta W'], FORUM), null);
  assert.strictEqual(nameTag(['High'], FORUM), null);
});

test('unknown tag names are skipped and the ids are not repeated', () => {
  assert.deepStrictEqual(tagIds(FORUM, ['-2', 'HIGH', null, 'danu', '-2']), ['t-2', 't-high']);
});

test('a post gets the reviewer count, priority and name tags; the forum tags are read once and kept', async () => {
  const { deps, calls } = world();
  const tags = new ForumTags(deps);
  const post = { settings: {}, tickets: [{ key: 'QRD-1694', issueType: 'Story', priority: 'High' }] };
  assert.deepStrictEqual(await tags.postTags(post), ['t-2', 't-high', 't-aken']);
  assert.deepStrictEqual(await tags.postTags({ ...post, tickets: [{ key: 'QRD-1700', issueType: 'Bug', priority: 'Highest' }] }), ['t-1', 't-urgent', 't-aken']);
  assert.deepStrictEqual(calls.map((call) => `${call.method} ${call.path}`), ['GET /channels/forum-1']);
});

test('a missing name tag is left out, a turned-off setting or an unreadable forum gives no tags, and nothing throws', async () => {
  const post = { settings: {}, tickets: [{ key: 'QRD-1', issueType: 'Story', priority: 'Medium' }] };
  assert.deepStrictEqual(await new ForumTags(world({ ownerNames: () => ['danu'] }).deps).postTags(post), ['t-2', 't-medium']);
  const off = world();
  assert.deepStrictEqual(await new ForumTags(off.deps).postTags({ ...post, settings: { forumTagsEnabled: 'false' } }), []);
  assert.strictEqual(off.calls.length, 0);
  assert.deepStrictEqual(await new ForumTags(world({ token: async () => null }).deps).postTags(post), []);
  assert.deepStrictEqual(await new ForumTags(world({}, { 'GET /channels/forum-1': { status: 403, body: null } }).deps).postTags(post), []);
  const broken = world({ webhookChannel: async () => { throw new Error('offline'); } });
  assert.deepStrictEqual(await new ForumTags(broken.deps).postTags(post), []);
  assert.match(broken.logs[0], /offline/);
});

test('after the merge the done tag is added to the remembered thread, keeping its tags', async () => {
  const { deps, calls, threads } = world();
  const tags = new ForumTags(deps);
  await tags.posted(['QRD-1694'], 'thread-9');
  assert.strictEqual(threads.get('QRD-1694'), 'thread-9');
  assert.strictEqual(await tags.markDone('QRD-1694'), 'done');
  assert.deepStrictEqual(calls.at(-1), { method: 'PATCH', path: '/channels/thread-9', body: { applied_tags: ['t-2', 't-high', 't-done'] } });
});

test('the done tag is skipped when it is off, already there, or there is no thread or no done tag', async () => {
  const off = world({ settings: async () => ({ forumDoneTagEnabled: 'false' }) });
  assert.strictEqual(await new ForumTags(off.deps).markDone('QRD-1'), 'off');
  assert.strictEqual(off.calls.length, 0);
  assert.strictEqual(await new ForumTags(world().deps).markDone('QRD-1'), 'no-thread');
  const already = world({ threadOf: async () => 'thread-9' }, { 'GET /channels/thread-9': { status: 200, body: { parent_id: 'forum-1', applied_tags: ['t-done'] } } });
  assert.strictEqual(await new ForumTags(already.deps).markDone('QRD-1'), 'already');
  assert.ok(!already.calls.some((call) => call.method === 'PATCH'));
  const noTag = world({ threadOf: async () => 'thread-9' }, { 'GET /channels/forum-1': { status: 200, body: { available_tags: [{ id: 't-2', name: '-2' }] } } });
  assert.strictEqual(await new ForumTags(noTag.deps).markDone('QRD-1'), 'no-tag');
});

test('a 403 on the done tag is logged once, remembered for Settings, never retried, and cleared by the next success', async () => {
  let patchStatus = 403;
  const patches: string[] = [];
  const base = world();
  const { deps, logs, refused } = world({
    threadOf: async () => 'thread-9',
    request: async (method, path, token, body) => {
      if (method === 'PATCH') { patches.push(path); return { status: patchStatus, body: { code: 50013 } }; }
      return base.deps.request(method, path, token, body);
    },
    now: () => Date.UTC(2026, 11, 9),
  });
  const tags = new ForumTags(deps);
  assert.strictEqual(await tags.markDone('QRD-1'), 'refused');
  assert.strictEqual(await tags.markDone('QRD-2'), 'refused');
  assert.strictEqual(patches.length, 2, 'one attempt per merge, no retry loop');
  assert.strictEqual(logs.length, 1);
  assert.match(logs[0], /Manage Threads/);
  assert.strictEqual(refused(), '2026-12-09T00:00:00.000Z');
  assert.strictEqual((await tags.status()).doneRefusedAt, '2026-12-09T00:00:00.000Z');
  patchStatus = 200;
  assert.strictEqual(await tags.markDone('QRD-3'), 'done');
  assert.strictEqual(refused(), null);
});

test('the status shows the matched name tag, or none when the forum has no tag for the owner', async () => {
  assert.deepStrictEqual(await new ForumTags(world().deps).status(), { name: 'aken', nameTag: 'aken', read: true, doneRefusedAt: null });
  assert.deepStrictEqual(await new ForumTags(world({ ownerNames: () => ['danu'] }).deps).status(), { name: 'danu', nameTag: null, read: true, doneRefusedAt: null });
  assert.deepStrictEqual(await new ForumTags(world({ token: async () => null }).deps).status(), { name: 'aken', nameTag: null, read: false, doneRefusedAt: null });
});

test('the broadcast puts the tags on a new thread and remembers it, but not when it posts into an existing thread', async () => {
  const sent: any[] = [];
  const remembered: Array<{ keys: string[]; threadId: string }> = [];
  const asked: any[] = [];
  const deps: BroadcastDeps = {
    relation: async () => ({ ticketKeys: ['QRD-1694'], primaryKey: 'QRD-1694' }),
    ticket: async (key) => ({ key, title: `T ${key}`, url: `https://jira/${key}`, status: 'In Progress', issueType: 'Story', priority: 'High' }),
    pullRequests: async () => [{ url: 'https://github.com/o/be/pull/1' }],
    demoLink: async () => null,
    settings: async () => ({ discordWebhookUrl: 'https://discord.com/api/webhooks/1/x' }),
    send: async (payload) => { sent.push(payload); return { threadId: 'thread-9' }; },
    move: async () => true,
    forumTags: async (post) => { asked.push(post); return ['t-2', 't-high']; },
    forumPosted: async (keys, threadId) => { remembered.push({ keys, threadId }); },
  };
  await sendBroadcast(deps, { ticketKey: 'QRD-1694', threadName: '[QRD-1694] Reallocate' });
  assert.deepStrictEqual(sent[0].appliedTags, ['t-2', 't-high']);
  assert.strictEqual(asked[0].tickets[0].priority, 'High');
  assert.deepStrictEqual(remembered, [{ keys: ['QRD-1694'], threadId: 'thread-9' }]);
  await sendBroadcast(deps, { ticketKey: 'QRD-1694', threadId: 'thread-7' });
  assert.strictEqual(sent[1].appliedTags, undefined);
  assert.strictEqual(asked.length, 1);
  assert.strictEqual(remembered.length, 1);
  await sendBroadcast({ ...deps, forumTags: async () => { throw new Error('boom'); } }, { ticketKey: 'QRD-1694', threadName: 'x' });
  assert.strictEqual(sent[2].appliedTags, undefined, 'a failing tag lookup never stops the post');
});

test('the webhook sends applied_tags with a new thread, and posts again without them when Discord rejects them', async () => {
  const bodies: any[] = [];
  let reject = false;
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      const parsed = JSON.parse(body);
      bodies.push(parsed);
      if (reject && parsed.applied_tags) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ code: 50035, message: 'Invalid Form Body' }));
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ id: 'm1', channel_id: 'thread-42' }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const hook = `http://127.0.0.1:${(server.address() as AddressInfo).port}/webhook`;
    const service = new DiscordService();
    const ticket = { key: 'QRD-1694', title: 'Reallocate', url: 'https://jira/QRD-1694' };
    assert.strictEqual(await service.sendSummary({ ticket, prs: [] }, hook, { threadName: 'PR', appliedTags: ['t-2'] }), 'thread-42');
    assert.deepStrictEqual(bodies[0].applied_tags, ['t-2']);
    await service.sendSummary({ ticket, prs: [] }, hook, { threadId: 'thread-7', appliedTags: ['t-2'] });
    assert.strictEqual(bodies[1].applied_tags, undefined, 'tags only go with a new thread');
    reject = true;
    assert.strictEqual(await service.sendSummary({ ticket, prs: [] }, hook, { threadName: 'PR', appliedTags: ['bad'] }), 'thread-42');
    assert.deepStrictEqual([bodies[2].applied_tags, bodies[3].applied_tags], [['bad'], undefined]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
