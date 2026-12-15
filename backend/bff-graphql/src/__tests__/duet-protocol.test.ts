import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DUET_OP_TYPES, parseDuetReply, validateOp, validateTable } from '../integrations/duet-protocol';

const block = (data: unknown) => `Thinking done.\n\n\`\`\`duet\n${JSON.stringify(data)}\n\`\`\``;
const PR = 'https://github.com/o/ms-admin-cf-backend/pull/1348';

describe('duet protocol', () => {
  it('has no settings, review, bash or exec op; shell is an op that runs only with the shellOps setting on', () => {
    for (const type of DUET_OP_TYPES) assert.doesNotMatch(type, /setting|review|bash|exec/);
    assert.ok(DUET_OP_TYPES.includes('shell'));
    for (const type of ['settings', 'set-settings', 'review', 'bash']) {
      const checked = validateOp({ type, ticketKey: 'QRD-1' });
      assert.equal(checked.ok, false);
      assert.equal(!checked.ok && checked.error, `Refused op ${type}`);
    }
  });

  it('refuses unknown ops and keeps the valid ones', () => {
    const parsed = parseDuetReply(block({ do: [{ type: 'settings', key: 'x' }, { type: 'qa', ticketKey: 'qrd-1641' }] }));
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.reply.do, [{ type: 'qa', ticketKey: 'QRD-1641', prs: [] }]);
    assert.deepEqual(parsed.reply.refused, ['Refused op settings']);
  });

  it('checks status targets, jira evidence and guess quotes', () => {
    assert.equal(validateOp({ type: 'status', ticketKey: 'QRD-1', target: 'Done' }).ok, false);
    assert.deepEqual(validateOp({ type: 'status', ticketKey: 'QRD-1', target: 'uat check' }), { ok: true, value: { type: 'status', ticketKey: 'QRD-1', target: 'UAT CHECK' } });
    assert.equal(validateOp({ type: 'jira-comment', ticketKey: 'QRD-1', text: 'Fixed' }).ok, false);
    assert.equal(validateOp({ type: 'jira-comment', ticketKey: 'QRD-1', text: 'Fixed', evidence: PR }).ok, true);
    assert.equal(validateOp({ type: 'guess', ticketKey: 'QRD-1', n: 2, answer: 'keep' }).ok, false);
    assert.equal(validateOp({ type: 'guess', ticketKey: 'QRD-1', n: 2, answer: 'keep', quote: { source: 'wiki', ref: 'x', text: 'y' } }).ok, false);
    assert.equal(validateOp({ type: 'guess', ticketKey: 'QRD-1', n: 2, answer: 'change', quote: { source: 'ac', ref: 'QRD-1', text: 'The list shows ten rows' } }).ok, false);
    assert.equal(validateOp({ type: 'guess', ticketKey: 'QRD-1', n: 2, answer: 'keep', quote: { source: 'ac', ref: 'QRD-1', text: 'The list shows ten rows' } }).ok, true);
  });

  it('needs urls for merge and an id for ping', () => {
    assert.equal(validateOp({ type: 'merge', ticketKey: 'QRD-1', prs: ['#1348'] }).ok, false);
    assert.equal(validateOp({ type: 'merge', ticketKey: 'QRD-1', prs: [PR] }).ok, true);
    assert.equal(validateOp({ type: 'ping', ticketKey: 'QRD-1', text: 'Can you merge BE?' }).ok, false);
    assert.equal(validateOp({ type: 'ping', ticketKey: 'QRD-1', text: 'Can you merge BE?', users: ['123456789'] }).ok, true);
  });

  it('fails without a block or with bad JSON, and reads the last block', () => {
    assert.equal(parseDuetReply('no block here').ok, false);
    assert.equal(parseDuetReply('```duet\n{nope\n```').ok, false);
    const parsed = parseDuetReply(`${block({ say: [{ text: 'old' }] })}\n${block({ say: [{ text: 'new', level: 'need-you' }] })}`);
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.reply.say, [{ text: 'new', level: 'need-you', actions: [] }]);
  });

  it('keeps DOCK links and safe ops on actions, refuses outside links', () => {
    const parsed = parseDuetReply(block({ say: [{ text: 'QA?', level: 'need-you', actions: [
      { id: 'remind-me', label: 'Remind me', primary: true, op: { type: 'remind', inMinutes: 30, text: 'Check CI' } },
      { id: 'run', label: 'Open run', href: '/qa-queue?key=QRD-1641' },
      { id: 'evil', label: 'Evil', href: 'https://example.com' },
      { id: 'bad', label: 'Bad', op: { type: 'shell', cmd: 'rm -rf /' } },
    ] }] }));
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.reply.say[0].actions.map((action) => action.id), ['remind-me', 'run']);
    assert.equal(parsed.reply.refused.length, 2);
  });

  it('refuses reserved action ids and merge, status, jira-comment, discord-post and ping on buttons', () => {
    const parsed = parseDuetReply(block({ say: [{ text: 'Do it?', level: 'need-you', actions: [
      { id: 'merge', label: 'Merge', primary: true, op: { type: 'qa', ticketKey: 'QRD-1647' } },
      { id: 'merge-anyway', label: 'Anyway' },
      { id: 'later', label: 'Later' },
      { id: 'choice-1', label: 'Yes' },
      { id: 'ok1', label: 'Merge it', op: { type: 'merge', ticketKey: 'QRD-1647', prs: [PR] } },
      { id: 'ok2', label: 'Move', op: { type: 'status', ticketKey: 'QRD-1647', target: 'UAT CHECK' } },
      { id: 'ok3', label: 'Comment', op: { type: 'jira-comment', ticketKey: 'QRD-1647', text: 'x', evidence: 'y' } },
      { id: 'ok4', label: 'Post', op: { type: 'discord-post', ticketKey: 'QRD-1647', text: 'x' } },
    ] }] }));
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.reply.say[0].actions, []);
  });

  it('refuses task, qa and guess on buttons: DOCK builds their confirmation', () => {
    const quote = { source: 'ac', ref: 'QRD-1647', text: 'some long quote text' };
    const ops = [
      { type: 'task', ticketKey: 'QRD-1647', prompt: 'Fix it' },
      { type: 'qa', ticketKey: 'QRD-1647' },
      { type: 'guess', ticketKey: 'QRD-1647', n: 2, answer: 'change', text: 'Ten rows', quote },
      { type: 'ping', ticketKey: 'QRD-1647', text: 'x', users: ['123456789'] },
    ];
    const parsed = parseDuetReply(block({ say: ops.map((op, index) => ({ text: `Do ${index}?`, level: 'need-you', actions: [{ id: `go${index}`, label: 'Run QA', op }] })) }));
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.reply.say.map((item) => item.actions.length), [0, 0, 0, 0]);
    assert.deepEqual(parsed.reply.refused.map((why) => /put (\S+) in "do"/.exec(why)?.[1]), ['task', 'qa', 'guess', 'ping']);
  });

  it('a reminder is at least 5 minutes ahead', () => {
    const parsed = parseDuetReply(block({ do: [{ type: 'remind', inMinutes: 1, text: 'check CI' }] }));
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.reply.do[0], { type: 'remind', at: '+5', text: 'check CI', ticketKey: null });
  });

  it('refuses unknown plan ops and kinds', () => {
    const parsed = parseDuetReply(block({ plan: [{ op: 'lock', id: 'a' }, { op: 'upsert', kind: 'Party', title: 'x' }, { op: 'upsert', kind: 'QA', title: 'QA 1641', ticketKey: 'QRD-1641' }] }));
    assert.ok(parsed.ok);
    assert.equal(parsed.reply.plan.length, 1);
    assert.equal(parsed.reply.refused.length, 2);
  });

  it('docs-merge is DOCK-confirmed: valid with pull request links, never on a button Duet builds, docs-* ids are kept for DOCK', () => {
    const docs = 'https://github.com/qonekid/ms-client-dashboard-frontend/pull/1359';
    assert.deepEqual(validateOp({ type: 'docs-merge', prs: [docs] }), { ok: true, value: { type: 'docs-merge', prs: [docs] } });
    assert.equal(validateOp({ type: 'docs-merge', prs: [] }).ok, false);
    assert.equal(validateOp({ type: 'docs-merge', prs: ['https://example.com/pull/1'] }).ok, false);
    const parsed = parseDuetReply(block({ say: [{ text: 'Docs', level: 'need-you', actions: [
      { id: 'go', label: 'Merge docs', op: { type: 'docs-merge', prs: [docs] } },
      { id: 'docs-merge-all', label: 'Merge all docs PRs' },
    ] }] }));
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    assert.deepEqual(parsed.reply.say[0].actions, []);
    assert.match(parsed.reply.refused[0], /put docs-merge in "do"/);
    assert.match(parsed.reply.refused[1], /kept for DOCK's own buttons/);
  });

  it('validates a table: 2 to 5 columns, at most 20 rows, plain text cells; a top-level table rides on the first say', () => {
    assert.deepEqual(validateTable({ columns: ['Tiket', 'Aksi'], rows: [['1683', '<b>Ulang</b> | QA\nlokal'], ['1698']] }), { ok: true, value: { columns: ['Tiket', 'Aksi'], rows: [['1683', 'Ulang QA lokal'], ['1698', '']] } });
    assert.equal(validateTable({ columns: ['Only'], rows: [] }).ok, false);
    assert.equal(validateTable({ columns: ['a', 'b', 'c', 'd', 'e', 'f'], rows: [] }).ok, false);
    assert.equal(validateTable({ columns: ['a', 'b'], rows: Array.from({ length: 21 }, () => ['x', 'y']) }).ok, false);
    assert.equal(validateTable({ columns: ['a', 'b'], rows: [['x', 'y', 'z']] }).ok, false);
    const parsed = parseDuetReply(block({ say: 'Pagi bos. Ini plan hari ini:', table: { columns: ['Tiket', 'Aksi', 'Alasan', 'Status'], rows: [['1683', 'Ulang QA lokal', 'Run semalam putus', 'running']] } }));
    assert.ok(parsed.ok);
    assert.equal(parsed.reply.say[0].text, 'Pagi bos. Ini plan hari ini:');
    assert.deepEqual(parsed.reply.say[0].table?.rows, [['1683', 'Ulang QA lokal', 'Run semalam putus', 'running']]);
    const bad = parseDuetReply(block({ say: [{ text: 'x', table: { columns: ['a'], rows: [] } }] }));
    assert.ok(bad.ok);
    assert.equal(bad.reply.say[0].table, undefined);
    assert.match(bad.reply.refused[0], /^table: table needs 2 to 5 columns/);
  });

  it('keeps undo:* for DOCK and checks the new GUESS sources', () => {
    const parsed = parseDuetReply(block({ say: [{ text: 'x', actions: [{ id: 'undo:1', label: 'Undo' }] }] }));
    assert.ok(parsed.ok);
    assert.equal(parsed.reply.say[0].actions.length, 0);
    assert.equal(validateOp({ type: 'guess', ticketKey: 'QRD-1', n: 2, answer: 'keep', quote: { source: 'code', ref: 'src/agent/hub.ts', text: 'name + (copy)' } }).ok, false);
    assert.equal(validateOp({ type: 'guess', ticketKey: 'QRD-1', n: 2, answer: 'keep', quote: { source: 'code', ref: 'src/agent/hub.ts:42', text: 'name + (copy)' } }).ok, true);
    assert.equal(validateOp({ type: 'guess', ticketKey: 'QRD-1', n: 2, answer: 'keep', quote: { source: 'epic', ref: 'QRD-100', text: 'Every agent has a name' } }).ok, true);
  });
});

describe('duet protocol override', () => {
  it('refuses any op or reply field that carries an override', () => {
    for (const field of ['override', 'overrideBy', 'overrideReason', 'approvedBy', 'approvedAt', 'overrideSha', 'expectedSha']) {
      const op = validateOp({ type: 'merge', ticketKey: 'QRD-1001', prs: [PR], [field]: 'approvals' });
      assert.equal(op.ok, false, field);
    }
    assert.equal(validateOp({ type: 'merge', ticketKey: 'QRD-1001', prs: [PR] }).ok, true);
    const parsed = parseDuetReply(block({ say: [], do: [{ type: 'merge', ticketKey: 'QRD-1001', prs: [PR], override: 'approvals' }], override: 'approvals' }));
    assert.ok(parsed.ok);
    if (parsed.ok) {
      assert.deepEqual(parsed.reply.do, []);
      assert.ok(parsed.reply.refused.some((line) => /override/.test(line)));
    }
  });

  it('keeps a say reason and drops an empty one', () => {
    const parsed = parseDuetReply(block({ say: [{ text: 'a', level: 'need-you', reason: 'blocks the merge' }, { text: 'b', level: 'need-you' }] }));
    assert.ok(parsed.ok);
    if (parsed.ok) assert.deepEqual(parsed.reply.say.map((item) => item.reason), ['blocks the merge', undefined]);
  });
});
