import assert from 'node:assert/strict';
import test from 'node:test';
import { compareClaim, criticText, delegationGaps, isDoneReport, judgeClaim, type ToolFetch } from '../integrations/duet-critic';
import { parseDuetReply } from '../integrations/duet-protocol';
import { DEFAULT_DUET_SETTINGS, readDuetSettings, validateDuetSettings } from '../integrations/duet-settings';
import { DUET_MCP_TOOLS } from '../integrations/duet-mcp';
import { CLAIM_TOOLS } from '../integrations/duet-protocol';

const block = (data: unknown) => `ok\n\`\`\`duet\n${JSON.stringify(data)}\n\`\`\``;
const run = (over: Record<string, unknown> = {}) => ({ runId: '20261212T085051Z', state: 'done', verdict: 'LOLOS', passed: 5, failed: 0, blocked: 0, finishedAt: '2026-12-12T03:00:00.000Z', lastMergeAt: '2026-12-12T01:00:00.000Z', ...over });
const pr = (state: string, ci: string, approvals: string) => ({ side: 'be', number: 41, state, ci, approvals });

test('a reply without claims still parses, and claims parse with their evidence', () => {
  const old = parseDuetReply(block({ say: [{ text: 'hi' }] }));
  assert.ok(old.ok && old.reply.claims === undefined);
  const next = parseDuetReply(block({ say: [{ text: 'hi' }], level: 'L1', policy: 'P-03', claims: [{ text: 'a', evidence: { tool: 'dock_pr', ref: 'QRD-1001' } }, { text: 'b', evidence: { tool: 'rm_rf', ref: 'x' } }, { text: 'c' }] }));
  assert.ok(next.ok);
  if (next.ok) assert.deepEqual(next.reply.claims, [{ text: 'a', evidence: { tool: 'dock_pr', ref: 'QRD-1001' } }, { text: 'b', evidence: null }, { text: 'c', evidence: null }]);
});

test('the claim tools are exactly the MCP tools', () => {
  assert.deepEqual([...CLAIM_TOOLS], DUET_MCP_TOOLS.map((tool) => tool.name));
});

test('the critic strikes a wrong claim, flags one without evidence and leaves a true one', async () => {
  const fetch: ToolFetch = async () => run({ verdict: 'REVISION', failed: 2 });
  const out = await criticText(block({ say: [{ text: 'QA QRD-1001 LOLOS. Dan QA QRD-1002 beres.' }], claims: [{ text: 'QA QRD-1001 LOLOS', evidence: { tool: 'dock_qa_run', ref: 'QRD-1001' } }, { text: 'QA QRD-1002 beres' }] }), fetch);
  assert.deepEqual(out.results.map((item) => item.verdict), ['corrected', 'unconfirmed']);
  const parsed = parseDuetReply(out.text);
  assert.ok(parsed.ok);
  if (parsed.ok) assert.match(parsed.reply.say[0].text, /~~QA QRD-1001 LOLOS~~ \(fakta tool: .*REVISION.*\)\. Dan QA QRD-1002 beres \(belum terkonfirmasi\)\./);
});

test('a reply with nothing to correct comes back unchanged', async () => {
  const text = block({ say: [{ text: 'Tidak ada yang berubah.' }] });
  assert.equal((await criticText(text, async () => null)).text, text);
  assert.equal((await criticText('no block here', async () => null)).text, 'no block here');
});

test('the delegation check lists what a done Task session still lacks', async () => {
  const tools: Record<string, unknown> = { dock_worktree: { worktrees: [{ dirty: true, head: { sha: 'a'.repeat(40) } }] }, dock_pr: [pr('open', 'failing', '1/2')], dock_qa_run: 'no QA run' };
  const gaps = await delegationGaps('QRD-1001', async (tool) => tools[tool]);
  assert.equal(gaps.length, 2);
  assert.match(gaps.join('|'), /perubahan yang belum di-commit/);
  assert.match(gaps.join('|'), /CI failing di BE #41/);
  tools.dock_pr = [pr('merged', 'passing', '2/2')];
  tools.dock_worktree = { worktrees: [] };
  assert.match((await delegationGaps('QRD-1001', async (tool) => tools[tool])).join('|'), /belum ada run QA lokal setelah merge/);
  tools.dock_qa_run = run();
  assert.deepEqual(await delegationGaps('QRD-1001', async (tool) => tools[tool]), []);
  assert.deepEqual(await delegationGaps('QRD-1001', async () => null), []);
});

test('only an honest done report starts the delegation check', () => {
  assert.equal(isDoneReport('Semua beres, PR sudah dibuka.'), true);
  assert.equal(isDoneReport('Belum beres, CI masih merah.'), false);
  assert.equal(isDoneReport('Masih ngerjain.'), false);
});

test('claimCritic and delegationCheck default on, criticModel defaults to none and rejects others', () => {
  assert.equal(DEFAULT_DUET_SETTINGS.claimCritic, true);
  assert.equal(DEFAULT_DUET_SETTINGS.delegationCheck, true);
  assert.equal(readDuetSettings(null).criticModel, 'none');
  const base = { model: 'opus', effort: 'high', pushNotify: true, discordDm: true };
  assert.equal(validateDuetSettings({ ...base, claimCritic: false }).claimCritic, false);
  assert.equal(validateDuetSettings(base).delegationCheck, true);
  assert.throws(() => validateDuetSettings({ ...base, criticModel: 'gpt' }), /criticModel/);
});

const status = (tool: Parameters<typeof compareClaim>[0], text: string, value: unknown) => compareClaim(tool, text, value).status;

test('a negated claim is left unchecked, not struck', () => {
  assert.equal(status('dock_qa_run', 'QA belum lolos', run({ verdict: 'REVISION' })), 'unknown');
  assert.equal(status('dock_pr', 'CI belum hijau', [pr('open', 'failing', '1/2')]), 'unknown');
  assert.equal(status('dock_qa_run', 'QA tidak lolos', run({ verdict: 'REVISION' })), 'unknown');
});

test('a claim is checked per clause', () => {
  assert.equal(status('dock_pr', 'BE sudah merge, FE belum', [pr('merged', 'passing', '2/2'), { side: 'fe', number: 42, state: 'open', ci: 'passing', approvals: '1/2' }]), 'match');
  assert.equal(status('dock_qa_run', 'QA sudah jalan, LOLOS', run()), 'match');
  assert.equal(status('dock_qa_run', 'QA sudah jalan, LOLOS', run({ verdict: 'REVISION' })), 'mismatch');
});

test('a side carries to a clause with a status word and no side, but not to a whole-list clause', () => {
  const rows = [pr('merged', 'passing', '2/2'), { side: 'fe', number: 42, state: 'open', ci: 'failing', approvals: '0/2' }];
  assert.equal(status('dock_pr', 'BE merged, CI green', rows), 'match');
  assert.equal(status('dock_pr', 'BE merged, all CI green', rows), 'mismatch');
});

test('a job kind and state must sit in the same clause', () => {
  const rows = [{ kind: 'build', state: 'running' }, { kind: 'qa', state: 'done' }];
  assert.equal(status('dock_jobs', 'build running, qa done', rows), 'match');
  assert.equal(status('dock_jobs', 'qa; running', rows), 'unknown');
  assert.equal(status('dock_jobs', 'qa sudah jalan', rows), 'unknown');
});

test('a claim the tool has moved past is unchecked, not corrected', () => {
  assert.equal(status('dock_jobs', 'qa queued', [{ kind: 'qa', state: 'running' }]), 'unknown');
  assert.equal(status('dock_jobs', 'qa running', [{ kind: 'qa', state: 'queued' }]), 'mismatch');
  assert.equal(status('dock_qa_run', 'QA masih running', run()), 'unknown');
});

test('a struck claim keeps the fact in evidenceRef and a tool failure is unchecked', async () => {
  const claim = { text: 'QA QRD-1001 LOLOS', evidence: { tool: 'dock_qa_run' as const, ref: 'QRD-1001' } };
  const struck = await judgeClaim(claim, async () => run({ verdict: 'REVISION' }));
  assert.equal(struck.verdict, 'corrected');
  assert.match(struck.evidenceRef ?? '', /^dock_qa_run QRD-1001 => run QA .*REVISION/);
  assert.ok((struck.evidenceRef ?? '').length <= 300);
  assert.equal((await judgeClaim(claim, async () => null)).verdict, 'unchecked');
  assert.equal((await judgeClaim(claim, async () => { throw new Error('down'); })).verdict, 'unchecked');
});

test('the worktree prefix comes from the claim and never defaults to QRD', async () => {
  const fetch: ToolFetch = async () => ({ worktrees: [] });
  assert.equal((await judgeClaim({ text: 'wt-7 bersih', evidence: { tool: 'dock_worktree', ref: 'wt-7' } }, fetch)).ticketKey, null);
  assert.equal((await judgeClaim({ text: 'ABC-wt-7 bersih', evidence: { tool: 'dock_worktree', ref: 'ABC-wt-7' } }, fetch)).ticketKey, 'ABC-7');
});

test('a fact with $& is inserted literally and the message layout survives', async () => {
  const text = 'Status:\n\n- QA QRD-1001 LOLOS\n- CI hijau\n\nTanggal 12/12.';
  const fetch: ToolFetch = async () => run({ verdict: 'REVISION', state: '$& done' });
  const out = await criticText(block({ say: [{ text }], claims: [{ text: 'QA QRD-1001 LOLOS', evidence: { tool: 'dock_qa_run', ref: 'QRD-1001' } }] }), fetch);
  const parsed = parseDuetReply(out.text);
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  const said = parsed.reply.say[0].text;
  assert.ok(said.includes('$& done'));
  assert.match(said, /^Status:\n\n- ~~QA QRD-1001 LOLOS~~/);
  assert.match(said, /\n- CI hijau \(belum terkonfirmasi\)\n\nTanggal 12\/12\.$/);
});

test('done reports read the last paragraph only', () => {
  assert.equal(isDoneReport('Step 1 done, lanjut step 2.'), false);
  assert.equal(isDoneReport('Semua beres.\n\nMasih nunggu review.'), false);
  assert.equal(isDoneReport('Lagi ngerjain.\n\nSemua beres, PR dibuka.'), true);
});

test('a pending or absent CI is no delegation gap', async () => {
  for (const ci of ['pending', 'none']) assert.deepEqual(await delegationGaps('QRD-1001', async (tool) => (tool === 'dock_pr' ? [pr('open', ci, '1/2')] : tool === 'dock_worktree' ? { worktrees: [] } : null)), []);
});

test('a clause that names neither side nor #n takes them from the clause before', () => {
  const rows = [{ side: 'be', number: 41, state: 'merged', ci: 'passing', approvals: '2/2' }, { side: 'fe', number: 42, state: 'open', ci: 'failing', approvals: '1/2' }];
  assert.equal(status('dock_pr', 'BE #41: CI hijau, sudah merge', rows), 'match');
  assert.equal(status('dock_pr', 'FE #42: CI hijau, sudah merge', rows), 'mismatch');
  assert.equal(status('dock_pr', 'BE #41 CI hijau, FE belum merge', rows), 'match');
});
