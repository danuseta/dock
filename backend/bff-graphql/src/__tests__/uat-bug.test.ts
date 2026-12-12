import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { UatBugFix, latestUatFinding, parseUatComment, parseUatFix, qaResultsOnly, readUatBugMarker, uatFixMessage, uatFixPrompt, uatFixThreadName, type UatBugDeps, type UatBugMarker, type UatComment, type UatFixPullRequest } from '../integrations/uat-bug';
import { DEFAULT_UAT_BUG_FIX, OpsRulesInputError, parseUatBugFix, readUatBugFix, type UatBugFixRule } from '../integrations/ops-rules';

const KEY = 'QRD-1584';
const TITLE = '[FE] Agent drawer: Functions summary shows each imported function with the tool it points to';
const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...lines: string[]) => ({ type: 'doc', version: 1, content: lines.map(paragraph) });

const QA_22568 = doc(
  `Hasil QA ${KEY}: REVISION. TC005 Mayor: ringkasan Functions di drawer tidak memuat bagian tools in {folder}/`,
  '[GAGAL] TEMUAN FAILED: 1 test case perlu diperbaiki developer',
  `${KEY}-TC005 [Failed] [T0] Drawer: Functions n of m imported, tiap fungsi menunjuk tool atau not imported: ringkasan tanpa folder`,
  `Langkah ${KEY}-TC005:`,
  '1. [AKSI] Buka drawer agent (OK)',
  '2. [HASIL] Daftar Functions tampil (OK)',
  "3. [HASIL] Teks ringkasan memuat bagian · tools in {folder}/ seperti AC (GAGAL) - Teks yang tampil '2 of 3 imported', seharusnya '2 of 3 imported · tools in crm/'.",
  '[DI LUAR TIKET] 1 temuan lain',
  `${KEY}-TC020 [Passed with Note] Drawer scroll: catatan kecil`,
  'Test case di Confluence: https://example.atlassian.net/wiki/spaces/QA/pages/1',
  'Video gabungan: https://drive.google.com/file/d/abc/view',
);
const PASSED = doc(`Hasil QA ${KEY}: PASSED. Semua TC lolos.`);

const pr = (n: number, status: string, headBranch: string, repo = 'ms-client-dashboard-frontend'): UatFixPullRequest => ({ url: `https://github.com/o/${repo}/pull/${n}`, status, repo, number: n, headBranch });

function setup(options: { comments?: UatComment[]; prs?: UatFixPullRequest[][]; rules?: Partial<UatBugFixRule>; post?: boolean } = {}) {
  const messages: Array<{ key: string; prompt: string }> = [];
  const posts: Array<{ name: string; content: string }> = [];
  const events: string[] = [];
  let marker: UatBugMarker | null = null;
  let prCall = 0;
  const comments = options.comments ?? [{ id: '22568', created: '2026-11-30T10:00:00.000+0700', body: QA_22568 }];
  const deps: UatBugDeps = {
    comments: async () => comments,
    message: async (key, prompt) => { messages.push({ key, prompt }); },
    pullRequests: async () => {
      const list = options.prs ?? [[pr(1300, 'merged', 'feat/QRD-1584-drawer')]];
      return list[Math.min(prCall++, list.length - 1)];
    },
    post: async (name, content) => { posts.push({ name, content }); return options.post ?? true; },
    marker: async () => marker,
    setMarker: async (_key, next) => { marker = next; },
    event: async (_key, kind) => { events.push(kind); },
    now: () => new Date('2026-12-01T00:00:00Z'),
    ...(options.rules ? { settings: async () => ({ ...DEFAULT_UAT_BUG_FIX, ...options.rules }) } : {}),
  };
  return { fix: new UatBugFix(deps), messages, posts, events, marker: () => marker };
}

const uatBug = [{ key: KEY, status: 'UAT BUG / Improvement', title: TITLE }];
const REPLY = [
  'TC005 valid: ringkasan tidak memuat folder.',
  'Temuan: ringkasan Functions tidak memuat bagian tools in {folder}/',
  'Penyebab: label ringkasan dibangun tanpa folder tool',
  'Fix: tambahkan bagian folder ke ringkasan dan test-nya',
  `UAT-FIX 22568 ${KEY}-TC005=fixed:1a2b3c4`,
].join('\n');

describe('parseUatComment', () => {
  it('reads TC005 only from comment 22568, with its failed step and the links', () => {
    const finding = parseUatComment(KEY, { id: '22568', body: QA_22568 });
    assert.ok(finding);
    assert.deepEqual(finding.tcs.map((tc) => tc.id), [`${KEY}-TC005`]);
    assert.equal(finding.tcs[0].severity, 'Mayor');
    assert.match(finding.tcs[0].title, /^\[T0\] Drawer: Functions n of m imported/);
    assert.equal(finding.tcs[0].steps.length, 1);
    assert.match(finding.tcs[0].steps[0], /^3\. \[HASIL\].*\(GAGAL\).*seharusnya/);
    assert.equal(finding.confluence, 'https://example.atlassian.net/wiki/spaces/QA/pages/1');
    assert.equal(finding.video, 'https://drive.google.com/file/d/abc/view');
  });

  it('reads the same comment written as one line of text', () => {
    const flat = QA_22568.content.map((block) => block.content[0].text).join(' ');
    assert.deepEqual(parseUatComment(KEY, { id: '22568', body: flat })?.tcs.map((tc) => tc.id), [`${KEY}-TC005`]);
  });

  it('ignores a comment that is not a REVISION, or a REVISION with no failed TC', () => {
    assert.equal(parseUatComment(KEY, { id: '1', body: PASSED }), null);
    assert.equal(parseUatComment(KEY, { id: '2', body: doc(`Hasil QA ${KEY}: REVISION.`, `${KEY}-TC020 [Passed with Note] x`) }), null);
    assert.equal(parseUatComment(KEY, { id: '3', body: doc(`Hasil QA QRD-9: REVISION.`, `QRD-9-TC001 [Failed] x`) }), null);
  });

  it('takes the newest REVISION comment', () => {
    const older = { id: '100', created: '', body: QA_22568 };
    const newer = { id: '200', created: '', body: QA_22568 };
    assert.equal(latestUatFinding(KEY, [older, newer, { id: '300', created: '', body: PASSED }])?.commentId, '200');
  });
});

describe('parseUatFix', () => {
  it('reads the last UAT-FIX line with | between entries', () => {
    assert.deepEqual(parseUatFix(`x\nUAT-FIX 22568 ${KEY}-TC005=fixed:1a2b3c4 | TC006=not-a-bug | TC007=out-of-scope | TC008=flaky`), {
      commentId: '22568',
      items: [
        { tc: `${KEY}-TC005`, result: 'fixed', sha: '1a2b3c4' },
        { tc: 'TC006', result: 'not-a-bug', sha: null },
        { tc: 'TC007', result: 'out-of-scope', sha: null },
        { tc: 'TC008', result: 'flaky', sha: null },
      ],
    });
  });

  it('is null without the line, a comment id or an entry', () => {
    assert.equal(parseUatFix('done'), null);
    assert.equal(parseUatFix('UAT-FIX abc TC005=fixed'), null);
    assert.equal(parseUatFix('UAT-FIX 22568 nothing'), null);
    assert.equal(parseUatFix('QA-FIX 20261130T010203Z TC005=fixed'), null);
  });
});

describe('uatFixPrompt', () => {
  it('names the comment, the failed TC, the rules and the last line', () => {
    const prompt = uatFixPrompt(KEY, parseUatComment(KEY, { id: '22568', body: QA_22568 })!, '/x/.evidence/lessons/QRD-1584.md');
    assert.match(prompt, /komentar QA 22568/);
    assert.match(prompt, /QRD-1584-TC005 \(Mayor\)/);
    assert.match(prompt, /QRD-1584\.md/);
    assert.match(prompt, /fix\/QRD-1584-<slug> dari develop/);
    assert.match(prompt, /rules\/ticket-contract\.md/);
    assert.match(prompt, /Jangan merge/);
    assert.match(prompt, /UAT-FIX 22568 QRD-1584-TC005=fixed:1a2b3c4/);
    assert.doesNotMatch(prompt, /TC020/);
  });
});

describe('the [UAT Fix] post', () => {
  it('has a title of at most 100 characters and a -1 line', () => {
    const name = uatFixThreadName(KEY, `${TITLE} ${'x'.repeat(200)}`);
    assert.ok(name.length <= 100);
    assert.ok(name.startsWith('[UAT Fix] [QRD-1584]'));
    const message = uatFixMessage(KEY, TITLE, [pr(1328, 'open', 'fix/QRD-1584-folder')], ['- Temuan: x']);
    assert.ok(message.split('\n').includes('-1'));
    assert.match(message, /^Minta tolong buat review {2}:/);
    assert.match(message, /Catatan :\n- Temuan: x/);
    assert.match(message, /Terima kasih$/);
  });

  it('keeps under Discord\'s 2000 characters', () => {
    const notes = Array.from({ length: 30 }, (_, index) => `- Fix ${index}: ${'y'.repeat(200)}`);
    assert.ok(uatFixMessage(KEY, TITLE, [pr(1, 'open', 'fix/QRD-1584-a')], notes).length <= 2000);
  });
});

describe('UatBugFix', () => {
  it('sends a REVISION comment to the Task session once per comment id', async () => {
    const t = setup();
    assert.deepEqual(await t.fix.tick(uatBug), [KEY]);
    assert.deepEqual(await t.fix.tick(uatBug), []);
    assert.equal(t.messages.length, 1);
    assert.equal(t.messages[0].key, KEY);
    assert.equal(t.marker()?.commentId, '22568');
    assert.deepEqual(t.marker()?.prsBefore, ['https://github.com/o/ms-client-dashboard-frontend/pull/1300']);
  });

  it('sends again for a newer REVISION comment', async () => {
    const comments: UatComment[] = [{ id: '22568', created: '', body: QA_22568 }];
    const t = setup({ comments });
    await t.fix.tick(uatBug);
    comments.push({ id: '22600', created: '', body: QA_22568 });
    assert.deepEqual(await t.fix.tick(uatBug), [KEY]);
    assert.equal(t.messages.length, 2);
  });

  it('ignores a comment that is not a REVISION', async () => {
    const t = setup({ comments: [{ id: '1', created: '', body: PASSED }] });
    assert.deepEqual(await t.fix.tick(uatBug), []);
    assert.equal(t.messages.length, 0);
  });

  it('ignores tickets in other statuses', async () => {
    const t = setup();
    assert.deepEqual(await t.fix.tick([{ key: KEY, status: 'UAT MERGED' }, { key: KEY, status: 'PR Review' }]), []);
    assert.equal(t.messages.length, 0);
  });

  it('does nothing with the setting off', async () => {
    const t = setup({ rules: { enabled: false } });
    assert.deepEqual(await t.fix.tick(uatBug), []);
    assert.equal(t.messages.length, 0);
  });

  it('does nothing on the laptop DOCK', async () => {
    const t = setup();
    assert.deepEqual(await t.fix.tick(uatBug, 'laptop'), []);
    assert.equal(t.messages.length, 0);
  });

  it('posts only the new fix pull request once the session fixed a TC, once per pull request', async () => {
    const old = pr(1300, 'merged', 'feat/QRD-1584-drawer');
    const unrelated = pr(1290, 'open', 'feat/QRD-1584-other');
    const fixPr = pr(1328, 'open', 'fix/QRD-1584-folder');
    const t = setup({ prs: [[old, unrelated], [old, unrelated, fixPr]] });
    await t.fix.tick(uatBug);
    assert.equal(await t.fix.fixReported(KEY, REPLY), true);
    assert.equal(t.posts.length, 1);
    assert.ok(t.posts[0].name.startsWith('[UAT Fix] [QRD-1584]'));
    assert.ok(t.posts[0].name.length <= 100);
    assert.ok(t.posts[0].content.split('\n').includes('-1'));
    assert.match(t.posts[0].content, /pull\/1328/);
    assert.doesNotMatch(t.posts[0].content, /pull\/1300|pull\/1290/);
    assert.match(t.posts[0].content, /- Penyebab: label ringkasan/);
    assert.deepEqual(t.marker()?.posted, [fixPr.url]);
    await t.fix.fixReported(KEY, REPLY);
    assert.equal(t.posts.length, 1);
  });

  it('falls back to the fixed TC titles when the reply has no notes', async () => {
    const t = setup({ prs: [[], [pr(1328, 'draft', 'fix/QRD-1584-folder')]] });
    await t.fix.tick(uatBug);
    await t.fix.fixReported(KEY, `UAT-FIX 22568 ${KEY}-TC005=fixed:1a2b3c4`);
    assert.match(t.posts[0].content, /Catatan :\n- QRD-1584-TC005: \[T0\] Drawer/);
  });

  it('posts nothing when no TC was fixed, the line answers another comment, or Discord posting is off', async () => {
    const none = setup({ prs: [[], [pr(1328, 'open', 'fix/QRD-1584-folder')]] });
    await none.fix.tick(uatBug);
    assert.equal(await none.fix.fixReported(KEY, `UAT-FIX 22568 ${KEY}-TC005=not-a-bug`), true);
    assert.equal(await none.fix.fixReported(KEY, `UAT-FIX 11111 ${KEY}-TC005=fixed:1a2b3c4`), false);
    assert.equal(none.posts.length, 0);
    assert.deepEqual(none.marker()?.result, [{ tc: `${KEY}-TC005`, result: 'not-a-bug', sha: null }]);

    const off = setup({ prs: [[], [pr(1328, 'open', 'fix/QRD-1584-folder')]], rules: { postDiscord: false } });
    await off.fix.tick(uatBug);
    await off.fix.fixReported(KEY, REPLY);
    assert.equal(off.posts.length, 0);
  });

  it('tries again on the next report when Discord did not take the post', async () => {
    const t = setup({ prs: [[], [pr(1328, 'open', 'fix/QRD-1584-folder')]], post: false });
    await t.fix.tick(uatBug);
    await t.fix.fixReported(KEY, REPLY);
    assert.deepEqual(t.marker()?.posted, []);
    assert.ok(t.events.includes('UAT_FIX_FAILED'));
  });
});

describe('the uatBugFix rule', () => {
  it('defaults on, keeps a saved value and refuses a wrong one', () => {
    assert.deepEqual(parseUatBugFix(null), { enabled: true, postDiscord: true });
    assert.deepEqual(parseUatBugFix('{"postDiscord":false}'), { enabled: true, postDiscord: false });
    assert.throws(() => parseUatBugFix('{"enabled":"yes"}'), OpsRulesInputError);
    assert.throws(() => parseUatBugFix('[]'), OpsRulesInputError);
    assert.deepEqual(readUatBugFix('not json'), DEFAULT_UAT_BUG_FIX);
  });

  it('reads a stored marker back and drops what is not one', () => {
    assert.equal(readUatBugMarker(null), null);
    assert.equal(readUatBugMarker({ at: 'x' }), null);
    assert.deepEqual(readUatBugMarker({ commentId: '1', at: 'a', title: 't', tcs: [{ id: 'TC1', title: 'x' }, 5], prsBefore: ['u', 2], posted: [] }),
      { commentId: '1', at: 'a', title: 't', tcs: [{ id: 'TC1', title: 'x' }], prsBefore: ['u'], posted: [] });
  });
});

describe('qaResultsOnly', () => {
  it('drops the token owner\'s own comments and comments that are not QA results', () => {
    const own = { id: '1', created: 'a', body: doc('Hasil QA QRD-1020: REVISION, quoted by me'), authorId: 'me' };
    const qa = { id: '2', created: 'b', body: QA_22568, authorId: 'qa-bot' };
    const chat = { id: '3', created: 'c', body: doc('Re: Hasil QA QRD-1020: REVISION kata QA kemarin'), authorId: 'qa-bot' };
    assert.deepEqual(qaResultsOnly([own, qa, chat], 'me').map((comment) => comment.id), ['2']);
    assert.deepEqual(qaResultsOnly([own, qa, chat], null).map((comment) => comment.id), ['1', '2']);
  });
});
