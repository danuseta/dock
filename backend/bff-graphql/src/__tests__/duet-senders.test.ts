import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DuetSenders, discordGate, maskSecrets, type DuetSendersDeps, type SenderPr } from '../integrations/duet-senders';

const green: SenderPr[] = [{ url: 'u1', number: 1346, checks: 'passing', status: 'open' }, { url: 'u2', number: 1348, checks: 'passing', status: 'open' }];

function setup(over: Partial<DuetSendersDeps> = {}) {
  const calls: string[] = [];
  const deps: DuetSendersDeps = {
    addComment: async (key, text) => { calls.push(`comment:${key}:${text}`); return '10001'; },
    pullRequests: async () => green,
    acLines: async () => [{ label: 'AC 1', covered: true }, { label: 'AC 2', covered: true }],
    thread: async () => '1200000000000000001',
    webhookUrl: async () => 'https://discord.com/api/webhooks/1/abc',
    post: async (_url, text, threadId, users) => { calls.push(`post:${threadId}:${users.join(',')}:${text}`); return '999'; },
    qaRunIds: async () => ['20261203T091000Z'],
    evidenceFile: async (_key, file) => file === 'qa/report.md',
    blockingPrs: async () => [],
    blockedByTeammate: async () => true,
    posted: async (id) => { calls.push(`posted:${id}`); },
    ...over,
  };
  return { senders: new DuetSenders(deps), calls };
}

describe('Duet senders', () => {
  it('a Jira comment without evidence is refused and nothing is sent', async () => {
    const t = setup();
    const out = await t.senders.jiraComment({ ticketKey: 'QRD-1', text: 'Fixed the empty state' });
    assert.equal(out.ok, false);
    assert.match(out.result, /needs evidence/);
    assert.deepEqual(t.calls, []);
  });

  it('a Jira comment ends with the evidence line', async () => {
    const t = setup();
    const out = await t.senders.jiraComment({ ticketKey: 'QRD-1', text: 'Fixed', evidence: '20261203T091000Z' });
    assert.equal(out.ok, true);
    assert.deepEqual(t.calls, ['comment:QRD-1:Fixed\n\nEvidence: 20261203T091000Z']);
  });

  it('Jira evidence must be a PR of the ticket, a known QA run or a blackboard or video file', async () => {
    const t = setup();
    assert.equal((await t.senders.jiraComment({ ticketKey: 'QRD-1', text: 'a', evidence: 'u1' })).ok, false);
    assert.equal((await t.senders.jiraComment({ ticketKey: 'QRD-1', text: 'a', evidence: 'https://github.com/o/r/pull/77' })).ok, false);
    assert.equal((await t.senders.jiraComment({ ticketKey: 'QRD-1', text: 'a', evidence: 'QA passed, trust me' })).ok, false);
    assert.equal((await t.senders.jiraComment({ ticketKey: 'QRD-1', text: 'a', evidence: '../../etc/passwd' })).ok, false);
    assert.equal((await t.senders.jiraComment({ ticketKey: 'QRD-1', text: 'a', evidence: 'qa/report.md' })).ok, true);
    const pr = setup({ pullRequests: async () => [{ url: 'https://github.com/o/r/pull/5', number: 5, checks: 'passing', status: 'open' }] });
    assert.equal((await pr.senders.jiraComment({ ticketKey: 'QRD-1', text: 'a', evidence: 'https://github.com/o/r/pull/5' })).ok, true);
    assert.equal(t.calls.filter((call) => call.startsWith('comment:')).length, 1);
  });

  it('a Discord post is held when an AC line has no path:line', async () => {
    const t = setup({ acLines: async () => [{ label: 'AC 1', covered: true }, { label: 'AC 3', covered: false }] });
    const out = await t.senders.discordPost({ ticketKey: 'QRD-1', text: 'Ready for review' });
    assert.deepEqual(out, { ok: false, result: 'Held: AC 3 has no path:line' });
    assert.deepEqual(t.calls, []);
  });

  it('a Discord post is held while checks are not passing', async () => {
    const t = setup({ pullRequests: async () => [green[0], { ...green[1], checks: 'pending' }] });
    assert.deepEqual(await t.senders.discordPost({ ticketKey: 'QRD-1', text: 'x' }), { ok: false, result: 'Held: CI pending on #1348' });
    assert.equal(discordGate([{ ...green[0], checks: 'failing' }], []), 'CI failing on #1346');
    assert.equal(discordGate([], []), 'no open pull request');
    assert.equal(discordGate([{ ...green[0], status: 'merged' }, { ...green[1], status: 'closed' }], [{ label: 'AC 1', covered: true }]), 'no open pull request');
    assert.equal(discordGate([{ ...green[0], status: 'draft' }, { ...green[1], status: 'merged', checks: 'failing' }], [{ label: 'AC 1', covered: true }]), null);
    assert.equal(discordGate(green, null), 'no AC trace with path:line');
  });

  it('posts to the ticket thread once the gate passes', async () => {
    const t = setup();
    const out = await t.senders.discordPost({ ticketKey: 'QRD-1', text: 'Ready', users: ['123456789', 'nope'] });
    assert.equal(out.ok, true);
    assert.deepEqual(t.calls, ['post:1200000000000000001:123456789:Ready', 'posted:999']);
  });

  it('a ping needs only an open teammate PR that blocks the ticket, not the CI and AC gate', async () => {
    const held = setup({ pullRequests: async () => [], acLines: async () => null });
    assert.deepEqual(await held.senders.discordPost({ ticketKey: 'QRD-1', text: 'ping', users: ['123456789'], ping: true }), { ok: false, result: 'Held: no open teammate PR blocks QRD-1' });
    const t = setup({ pullRequests: async () => [], acLines: async () => null, blockingPrs: async () => ['https://github.com/o/r/pull/9'] });
    assert.equal((await t.senders.discordPost({ ticketKey: 'QRD-1', text: 'ping', users: ['123456789'], ping: true })).ok, true);
  });

  it('a blocker nudge needs the board to show the ticket blocked by a teammate, not an open PR, and never pings anyone', async () => {
    const held = setup({ pullRequests: async () => [], acLines: async () => null, blockedByTeammate: async () => false });
    assert.match((await held.senders.discordPost({ ticketKey: 'QRD-1', text: 'nudge', blocker: true })).result, /not show QRD-1 blocked by a teammate/);
    const t = setup({ pullRequests: async () => [], acLines: async () => null });
    assert.equal((await t.senders.discordPost({ ticketKey: 'QRD-1', text: 'nudge', users: ['123456789'], blocker: true })).ok, true);
    assert.deepEqual(t.calls, ['post:1200000000000000001::nudge', 'posted:999']);
  });

  it('is held without a thread or a webhook', async () => {
    assert.match((await setup({ thread: async () => null }).senders.discordPost({ ticketKey: 'QRD-1', text: 'x' })).result, /no Discord thread/);
    assert.match((await setup({ webhookUrl: async () => null }).senders.discordPost({ ticketKey: 'QRD-1', text: 'x' })).result, /no Discord webhook/);
  });
});

describe('maskSecrets', () => {
  const token = `dock_ing_${'a1B2'.repeat(8)}`;
  const github = `ghp_${'x'.repeat(30)}`;

  it('replaces ingest, GitHub, Atlassian and Slack tokens', () => {
    const text = `a ${token} b ${github} c github_pat_${'y'.repeat(25)} d ATATT${'z'.repeat(25)} e xoxb-123-abc`;
    const out = maskSecrets(text);
    assert.equal(out, 'a [secret removed] b [secret removed] c [secret removed] d [secret removed] e [secret removed]');
    assert.equal(maskSecrets('QRD-1001 passed'), 'QRD-1001 passed');
    assert.equal(maskSecrets(`_${github} https://discord.com/api/webhooks/123/abc_DEF-1 sk-ant-${'k'.repeat(24)}`), '_[secret removed] [secret removed] [secret removed]');
  });

  it('masks a Jira comment and a Discord post before they are sent', async () => {
    const t = setup();
    await t.senders.jiraComment({ ticketKey: 'QRD-1', text: `leaked ${token}`, evidence: '20261203T091000Z' });
    await t.senders.discordPost({ ticketKey: 'QRD-1', text: `leaked ${github}` });
    const sent = t.calls.join('\n');
    assert.ok(!sent.includes(token) && !sent.includes(github));
    assert.equal((sent.match(/\[secret removed\]/g) ?? []).length, 2);
  });
});
