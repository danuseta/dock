import assert from 'node:assert';
import test from 'node:test';
import { ConductorGates, pastUatMerged, prSide, qaResultLabels, wibStamp, type ConductorGatesDeps, type DocsPull, type ImpactResult, type PullLive, type TicketPull } from '../integrations/conductor-gates';
import { GitHubClient } from '../integrations/github';
import { isDocsPath } from '../integrations/merge-state';
import type { PullRequestSignal } from '../integrations/pr-signals';
import type { QaRun } from '../integrations/qa-local';

const BE = 'https://github.com/qonekid/ms-admin-worker-backend/pull/1552';
const FE = 'https://github.com/qonekid/ms-client-dashboard-frontend/pull/1348';
const OTHER_BE = 'https://github.com/qonekid/ms-admin-worker-backend/pull/1568';

const ticketPull = (url: string, status: string): TicketPull => {
  const [, owner, repo, number] = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(url)!;
  return { url, status, owner, repo, number: Number(number) };
};

const run = (over: Partial<QaRun> = {}): QaRun => ({
  key: 'QRD-1', runId: '20261202T040000Z', state: 'done', step: 'judge', steps: [], tcs: [], verdict: 'LOLOS', rule: null, followsFe: null, smoke: false,
  passed: 5, failed: 0, blocked: 0, error: null, startedAt: '2026-12-02T04:00:00.000Z', updatedAt: null, finishedAt: null, ...over,
});

function world(over: { owners?: string[]; pulls?: Record<string, TicketPull[]>; live?: Record<string, Partial<PullLive>>; signal?: Record<string, PullRequestSignal>; conflict?: string[]; blockers?: string[]; impact?: ImpactResult; latest?: QaRun | null; deployed?: boolean; complete?: boolean; tested?: { be: string | null; fe: string | null }; lacks?: string[]; compares?: string[]; docs?: Record<string, Partial<DocsPull>>; files?: Record<string, string[] | null>; me?: string; labels?: string[] | null; status?: string | null; needed?: number; partial?: number } = {}) {
  const pulls = over.pulls ?? { 'QRD-1': [ticketPull(BE, 'open'), ticketPull(FE, 'open')] };
  const deps: ConductorGatesDeps = {
    ticketPulls: async (key) => ({ prs: pulls[key] ?? [], complete: over.complete ?? true }),
    owners: async () => over.owners ?? ['qonekid'],
    pull: async (owner, repo, number) => {
      const url = `https://github.com/${owner}/${repo}/pull/${number}`;
      const listed = Object.values(pulls).flat().find((pr) => pr.url === url);
      return { state: listed?.status === 'merged' ? 'merged' : 'open', draft: false, headSha: `sha-${number}`, mergedAt: listed?.status === 'merged' ? '2026-12-02T03:14:00.000Z' : null, mergeSha: listed?.status === 'merged' ? `merge-${number}` : null, ...over.live?.[url] };
    },
    conflict: async (owner, repo, number) => (over.conflict ?? []).includes(`https://github.com/${owner}/${repo}/pull/${number}`),
    signal: async (owner, repo, number) => over.signal?.[`https://github.com/${owner}/${repo}/pull/${number}`] ?? { checks: 'passing', reviewDecision: 'approved' },
    blockers: async () => over.blockers ?? [],
    impact: async () => over.impact ?? { status: 'pass', hits: [] },
    latestRun: () => (over.latest === undefined ? run() : over.latest),
    testedHeads: () => over.tested ?? { be: 'ee76c9678', fe: '7a115eb51' },
    contains: async (owner, repo, base, head) => {
      over.compares?.push(`${repo}:${base}...${head}`);
      return !(over.lacks ?? []).includes(base);
    },
    deployed: async () => ({ ready: over.deployed ?? true, summary: over.deployed === false ? 'ms-admin-worker-backend#1552 deploying' : 'deployed' }),
    ignoreDocsSync: async () => true,
    isDocsSync: (pull) => /docs-sync/.test(pull.headBranch ?? ''),
    docsPull: async (owner, repo, number) => ({
      state: 'open', draft: false, headSha: `sha-${number}`, mergedAt: null, author: 'github-actions[bot]', title: 'docs: sync for #1342 (QRD-1701)',
      reviewers: ['danuseta'], mergeable: true, ...over.docs?.[`https://github.com/${owner}/${repo}/pull/${number}`],
    }),
    files: async (owner, repo, number) => {
      const url = `https://github.com/${owner}/${repo}/pull/${number}`;
      return over.files && url in over.files ? over.files[url] : ['docs/features/audit-log/activity-display-source.md'];
    },
    isDocsPath: (file) => isDocsPath(file),
    me: async () => over.me ?? 'DanuSeta',
    ...(over.labels !== undefined ? { labels: async () => { if (!over.labels) throw new Error('Jira down'); return over.labels; } } : {}),
    ...(over.status !== undefined ? { statusNow: async () => { if (!over.status) throw new Error('Jira down'); return over.status; } } : {}),
    ...(over.partial !== undefined ? { partialRun: () => over.partial! } : {}),
    ...(over.needed !== undefined ? { approvalsNeeded: async () => over.needed! } : {}),
  };
  return new ConductorGates(deps);
}

test('PRs go up for review only once the latest local QA passed on their head; a widget PR is not compared', async () => {
  const tested = { be: 'sha-1552', fe: 'sha-1348' };
  assert.strictEqual(await world({ tested }).readyHold('QRD-1', [BE, FE, 'https://github.com/qonekid/qonflo-chat-widget/pull/64']), null);
  assert.strictEqual(await world({ latest: null }).readyHold('QRD-1', [BE]), 'no local QA run yet');
  assert.match(String(await world({ latest: run({ state: 'running' }) }).readyHold('QRD-1', [BE])), /still running/);
  assert.match(String(await world({ latest: run({ verdict: 'REVISION', failed: 1 }), tested }).readyHold('QRD-1', [BE])), /is REVISION/);
  assert.match(String(await world({ tested: { be: 'old123456', fe: 'sha-1348' } }).readyHold('QRD-1', [BE, FE])), /tested BE old123456, the PR head is sha-1552/);
});

test('BE or FE from the repository name; an unknown repository has no side', () => {
  assert.strictEqual(prSide(BE), 'be');
  assert.strictEqual(prSide(FE), 'fe');
  assert.strictEqual(prSide('https://github.com/qonekid/qonflo-chat-widget/pull/1'), 'fe');
  assert.strictEqual(prSide('https://github.com/qonekid/ms-admin-cf-backend/pull/1'), 'be');
  assert.strictEqual(prSide('https://github.com/qonekid/wastaging/pull/1'), null);
  assert.strictEqual(prSide('not a link'), null);
  assert.strictEqual(prSide('ms-admin-worker-backend'), 'be', 'a bare repository name');
  assert.strictEqual(prSide('qonekid/ms-client-dashboard-frontend'), 'fe');
  assert.strictEqual(prSide('https://github.com/qonekid/../ms-admin-worker-backend/pull/1'), null);
});

test('merge gate: a link outside the ticket, outside the Settings owners, or with odd characters is refused', async () => {
  assert.deepStrictEqual(await world().mergeGate('QRD-1', [OTHER_BE]), { ok: false, reason: 'ms-admin-worker-backend #1568 is not a pull request of QRD-1' });
  const evil = 'https://github.com/evil/ms-admin-worker-backend/pull/1552';
  assert.strictEqual((await world({ pulls: { 'QRD-1': [ticketPull(evil, 'open')] } }).mergeGate('QRD-1', [evil])).reason, 'evil/ms-admin-worker-backend is outside the GitHub owners set in Settings');
  assert.strictEqual((await world({ complete: false }).mergeGate('QRD-1', [BE, FE])).reason, 'could not read every pull request of QRD-1');
  assert.match((await world().mergeGate('QRD-1', ['https://github.com/qonekid/ms-admin%2fworker-backend/pull/1'])).reason!, /^not a pull request link/);
  assert.match((await world().mergeGate('QRD-1', ['https://github.com/../ms-admin-worker-backend/pull/1'])).reason!, /^not a pull request link/);
  assert.strictEqual((await world().mergeGate('QRD-1', [`${BE}/files`, FE])).ok, true, 'a /files link is the same pull request');
});

test('merge gate: BE then FE when every pull request is green and approved', async () => {
  const result = await world().mergeGate('QRD-1', [FE, BE]);
  assert.strictEqual(result.ok, true);
  assert.deepStrictEqual((result.detail as { order: Array<{ url: string; headSha: string }> }).order.map((pull) => [pull.url, pull.headSha]), [[BE, 'sha-1552'], [FE, 'sha-1348']]);
});

test('merge gate: an FE pull request is held while its BE is open and not in the merge', async () => {
  assert.deepStrictEqual(await world().mergeGate('QRD-1', [FE]), { ok: false, reason: 'FE waits for BE #1552' });
});

test('merge gate: an FE pull request is held while a blocker ticket still has its BE open', async () => {
  const gates = world({ pulls: { 'QRD-1': [ticketPull(FE, 'open')], 'QRD-2': [ticketPull(OTHER_BE, 'open')] }, blockers: ['QRD-2'] });
  assert.deepStrictEqual(await gates.mergeGate('QRD-1', [FE]), { ok: false, reason: 'FE waits for BE QRD-2 #1568' });
  const viaDepends = world({ pulls: { 'QRD-1': [ticketPull(FE, 'open')], 'QRD-3': [ticketPull(OTHER_BE, 'open')] } });
  assert.strictEqual((await viaDepends.mergeGate('QRD-1', [FE], { dependsOn: ['QRD-3'] })).reason, 'FE waits for BE QRD-3 #1568');
  const merged = world({ pulls: { 'QRD-1': [ticketPull(FE, 'open')], 'QRD-2': [ticketPull(OTHER_BE, 'merged')] }, blockers: ['QRD-2'] });
  assert.strictEqual((await merged.mergeGate('QRD-1', [FE])).ok, true);
});

test('merge gate: an open docs-sync pull request of a blocker ticket does not hold the FE', async () => {
  const docsSync = world({ pulls: { 'QRD-1': [ticketPull(FE, 'open')], 'QRD-2': [{ ...ticketPull(OTHER_BE, 'open'), headBranch: 'docs-sync/x' }] }, blockers: ['QRD-2'] });
  assert.strictEqual((await docsSync.mergeGate('QRD-1', [FE])).ok, true);
});

test('merge gate: failing or pending checks, no approval, a conflict or a draft hold the merge', async () => {
  assert.strictEqual((await world({ signal: { [BE]: { checks: 'failing', reviewDecision: 'approved' } } }).mergeGate('QRD-1', [BE, FE])).reason, 'CI failing on BE #1552');
  assert.strictEqual((await world({ signal: { [FE]: { checks: 'pending', reviewDecision: 'approved' } } }).mergeGate('QRD-1', [BE, FE])).reason, 'CI pending on FE #1348');
  assert.strictEqual((await world({ signal: { [BE]: { checks: 'passing', reviewDecision: 'none' } } }).mergeGate('QRD-1', [BE, FE])).reason, 'BE #1552 is not approved');
  assert.strictEqual((await world({ conflict: [FE] }).mergeGate('QRD-1', [BE, FE])).reason, 'FE #1348 has a conflict');
  assert.strictEqual((await world({ live: { [BE]: { draft: true } } }).mergeGate('QRD-1', [BE, FE])).reason, 'BE #1552 is a draft');
});

test('merge gate: approvals are counted from distinct reviewers against the count needed', async () => {
  const one = { checks: 'passing' as const, reviewDecision: 'approved' as const, approvals: ['alvin'] };
  const held = await world({ needed: 2, signal: { [BE]: one } }).mergeGate('QRD-1', [BE, FE]);
  assert.strictEqual(held.reason, 'BE #1552 has 1 / 2 approvals');
  assert.deepStrictEqual(held.detail, { approvals: { have: 1, needed: 2, complete: false, reviewers: ['alvin'] } });
  const two = { checks: 'passing' as const, reviewDecision: 'approved' as const, approvals: ['alvin', 'yusril'] };
  assert.strictEqual((await world({ needed: 2, signal: { [BE]: two, [FE]: two } }).mergeGate('QRD-1', [BE, FE])).ok, true);
  assert.strictEqual((await world({ needed: 1, signal: { [BE]: one, [FE]: one } }).mergeGate('QRD-1', [BE, FE])).ok, true, 'a Bug, UAT fix or hotfix needs one');
  assert.strictEqual((await world({ needed: 2, signal: { [BE]: { ...two, reviewDecision: 'changes_requested' } } }).mergeGate('QRD-1', [BE, FE])).reason, 'BE #1552 is waiting on requested changes');
  assert.deepStrictEqual((await world({ conflict: [FE] }).mergeGate('QRD-1', [BE, FE])).detail, { conflict: { url: FE, owner: 'qonekid', repo: 'ms-client-dashboard-frontend', number: 1348, side: 'fe' } }, 'a conflict names the pull request for the light runner');
});

test('merge gate: an impact hit holds; Merge anyway skips only the impact check; unknown impact holds', async () => {
  const hit: ImpactResult = { status: 'hit', hits: [{ ticketKey: 'QRD-1583', files: ['src/a.ts'], acLines: ['AC 2'] }] };
  assert.strictEqual((await world({ impact: hit }).mergeGate('QRD-1', [BE, FE])).reason, 'impact QRD-1583');
  assert.strictEqual((await world({ impact: hit }).mergeGate('QRD-1', [BE, FE], { override: 'impact' })).ok, true);
  assert.strictEqual((await world({ impact: hit, signal: { [BE]: { checks: 'failing', reviewDecision: 'approved' } } }).mergeGate('QRD-1', [BE, FE], { override: 'impact' })).reason, 'CI failing on BE #1552', 'the override never skips CI');
  assert.strictEqual((await world({ impact: { status: 'unknown', hits: [] } }).mergeGate('QRD-1', [BE, FE])).reason, 'impact check could not run');
});

test('merge gate: an unknown side or no pull request holds and asks', async () => {
  assert.match((await world().mergeGate('QRD-1', ['https://github.com/qonekid/wastaging/pull/9'])).reason!, /cannot tell whether wastaging #9 is BE or FE/);
  assert.strictEqual((await world().mergeGate('QRD-1', [])).reason, 'no pull request to merge');
});

test('status gate: UAT MERGED needs every counted pull request merged', async () => {
  assert.deepStrictEqual(await world().statusGate('QRD-1', 'UAT MERGED'), { ok: false, reason: 'BE #1552 is not merged' });
  const done = world({ pulls: { 'QRD-1': [ticketPull(BE, 'merged'), ticketPull(FE, 'merged'), { ...ticketPull(OTHER_BE, 'open'), headBranch: 'docs-sync/x' }] } });
  assert.deepStrictEqual(await done.statusGate('QRD-1', 'uat merged'), { ok: true, reason: null }, 'a docs-sync pull request does not count');
  assert.strictEqual((await world({ complete: false }).statusGate('QRD-1', 'UAT MERGED')).reason, 'could not read every pull request');
  assert.strictEqual((await world().statusGate('QRD-1', 'Done')).reason, 'Done is not a status Duet may move to');
});

test('status gate: UAT CHECK needs a finished LOLOS run that started after the last merge, deployed', async () => {
  const merged = { 'QRD-1': [ticketPull(BE, 'merged'), ticketPull(FE, 'merged')] };
  assert.deepStrictEqual(await world({ pulls: merged }).statusGate('QRD-1', 'UAT CHECK'), { ok: true, reason: null });
  assert.strictEqual((await world({ pulls: merged, latest: run({ verdict: 'REVISION' }) }).statusGate('QRD-1', 'UAT CHECK')).reason, 'latest QA run is REVISION');
  assert.strictEqual((await world({ pulls: merged, latest: run({ startedAt: '2026-12-01T02:10:00.000Z' }) }).statusGate('QRD-1', 'UAT CHECK')).reason, 'latest QA run 01 Dec 09:10 is older than merge 02 Dec 10:14');
  assert.strictEqual((await world({ pulls: merged, latest: run({ smoke: true }) }).statusGate('QRD-1', 'UAT CHECK')).reason, 'latest QA run is a smoke run');
  assert.strictEqual((await world({ pulls: merged, latest: run({ state: 'running' }) }).statusGate('QRD-1', 'UAT CHECK')).reason, 'latest QA run is running');
  for (const target of ['UAT CHECK', 'Ready for Production']) assert.strictEqual((await world({ pulls: merged, partial: 2 }).statusGate('QRD-1', target)).reason, 'latest QA run is a partial run: 2 TC without a spec');
  assert.deepStrictEqual(await world({ pulls: merged, partial: 0 }).statusGate('QRD-1', 'UAT CHECK'), { ok: true, reason: null });
  assert.strictEqual((await world({ pulls: merged, latest: null }).statusGate('QRD-1', 'UAT CHECK')).reason, 'no QA run');
  assert.match((await world({ pulls: merged, deployed: false }).statusGate('QRD-1', 'UAT CHECK')).reason!, /^not deployed to UAT/);
  assert.deepStrictEqual(await world({ pulls: merged, deployed: false }).statusGate('QRD-1', 'Ready for Production'), { ok: true, reason: null }, 'RFP does not wait on the UAT deploy');
});

test('status gate: UAT CHECK only from UAT MERGED or UAT BUG; a ticket past UAT CHECK is never pulled back', async () => {
  const merged = { 'QRD-1': [ticketPull(BE, 'merged'), ticketPull(FE, 'merged')] };
  assert.deepStrictEqual(await world({ pulls: merged, status: 'UAT MERGED' }).statusGate('QRD-1', 'UAT CHECK'), { ok: true, reason: null });
  assert.deepStrictEqual(await world({ pulls: merged, status: 'UAT BUG / Improvement' }).statusGate('QRD-1', 'UAT CHECK'), { ok: true, reason: null });
  assert.strictEqual((await world({ pulls: merged, status: 'UAT TESTED' }).statusGate('QRD-1', 'UAT CHECK')).reason, 'QRD-1 is in UAT TESTED: Duet moves to UAT CHECK only from UAT MERGED or UAT BUG / Improvement');
  assert.strictEqual((await world({ pulls: merged, status: 'ReadyForProduction' }).statusGate('QRD-1', 'UAT CHECK')).ok, false);
  assert.strictEqual((await world({ pulls: merged, status: 'UAT CHECK' }).statusGate('QRD-1', 'UAT CHECK')).ok, false, 'already in UAT CHECK: no move, no label clean-up');
  assert.strictEqual((await world({ pulls: merged, status: null }).statusGate('QRD-1', 'UAT CHECK')).reason, 'the status of QRD-1 could not be read: a move to UAT CHECK needs it');
  assert.deepStrictEqual(await world({ pulls: merged, status: 'UAT TESTED' }).statusGate('QRD-1', 'Ready for Production'), { ok: true, reason: null }, 'RFP is not limited by this rule');
});

test('status gate: UAT TESTED with QA-DONE-PASSED moves to RFP even when the local QA run escalated', async () => {
  const merged = { 'QRD-1': [ticketPull(BE, 'merged'), ticketPull(FE, 'merged')] };
  const escalated = run({ verdict: 'ESCALATED' });
  assert.deepStrictEqual(await world({ pulls: merged, latest: escalated, status: 'UAT TESTED', labels: ['QA-DONE-PASSED'] }).statusGate('QRD-1', 'Ready for Production'), { ok: true, reason: null });
  assert.strictEqual((await world({ pulls: merged, latest: escalated, status: 'UAT TESTED', labels: [] }).statusGate('QRD-1', 'Ready for Production')).reason, 'latest QA run is ESCALATED', 'without the UAT pass the local run still decides');
  assert.strictEqual((await world({ pulls: merged, latest: escalated, status: 'UAT CHECK', labels: ['QA-DONE-PASSED'] }).statusGate('QRD-1', 'Ready for Production')).reason, 'latest QA run is ESCALATED', 'only from UAT TESTED');
  assert.strictEqual((await world({ pulls: merged, latest: escalated, status: 'UAT TESTED', labels: null }).statusGate('QRD-1', 'Ready for Production')).reason, 'latest QA run is ESCALATED', 'unreadable labels fall back to the local run');
});

test('status gate: the commits the QA run tested must contain every merged pull request of the ticket', async () => {
  const merged = { 'QRD-1': [ticketPull(BE, 'merged'), ticketPull(FE, 'merged'), { ...ticketPull(OTHER_BE, 'merged'), headBranch: 'docs-sync/x' }] };
  const compares: string[] = [];
  assert.deepStrictEqual(await world({ pulls: merged, compares }).statusGate('QRD-1', 'UAT CHECK'), { ok: true, reason: null });
  assert.deepStrictEqual(compares, ['ms-admin-worker-backend:merge-1552...ee76c9678', 'ms-client-dashboard-frontend:merge-1348...7a115eb51'], 'each side against its own tested commit; docs-sync left out');
  assert.strictEqual((await world({ pulls: merged, tested: { be: 'ee76c9678', fe: '304e0b5d6' }, lacks: ['merge-1348'] }).statusGate('QRD-1', 'UAT CHECK')).reason, 'latest QA run 02 Dec 11:00: tested FE 304e0b5d6 lacks #1348');
  assert.strictEqual((await world({ pulls: merged, lacks: ['merge-1348'] }).statusGate('QRD-1', 'Ready for Production')).ok, false, 'RFP holds too');
  assert.strictEqual((await world({ pulls: merged, tested: { be: 'ee76c9678', fe: null } }).statusGate('QRD-1', 'UAT CHECK')).reason, 'latest QA run 02 Dec 11:00: QA run does not record the FE commit it tested');
  assert.strictEqual(await world({ pulls: merged }).testedGap('QRD-1', run()), null);
});

test('a merged widget PR is not compared against the tested FE commit, which lives in the dashboard repo', async () => {
  const widget = 'https://github.com/qonekid/qonflo-chat-widget/pull/64';
  const compares: string[] = [];
  assert.strictEqual(await world({ pulls: { 'QRD-1': [ticketPull(BE, 'merged'), ticketPull(widget, 'merged')] }, compares }).testedGap('QRD-1', run()), null);
  assert.deepStrictEqual(compares, ['ms-admin-worker-backend:merge-1552...ee76c9678']);
});

test('a move to UAT CHECK clears only the QA result labels', () => {
  assert.deepStrictEqual(qaResultLabels(['QA-ESCALATED', 'alvinPass', 'QA-DONE-NOT-PASSED', 'QA-PASSED', 'UAT', 'qa-notes']), ['QA-ESCALATED', 'QA-DONE-NOT-PASSED', 'QA-PASSED']);
});

test('last merge time is the newest merged_at; WIB stamps read as day, month and time', async () => {
  const gates = world({ pulls: { 'QRD-1': [ticketPull(BE, 'merged'), ticketPull(FE, 'merged')] }, live: { [FE]: { state: 'merged', mergedAt: '2026-12-02T05:00:00.000Z' } } });
  assert.strictEqual((await gates.lastMergeAt('QRD-1'))!.toISOString(), '2026-12-02T05:00:00.000Z');
  assert.strictEqual(await world().lastMergeAt('QRD-1'), null);
  assert.strictEqual(wibStamp(Date.parse('2026-12-01T02:10:00.000Z')), '01 Dec 09:10');
});

test('mergePullRequest sends the merge method and the head SHA, and returns GitHub refusals as the message', async () => {
  const client = new GitHubClient('pat');
  const calls: Array<{ url: string; body: unknown }> = [];
  let answer = { status: 200, data: { merged: true, message: 'Pull Request successfully merged' } };
  (client as unknown as { client: unknown }).client = { put: async (url: string, body: unknown) => { calls.push({ url, body }); return answer; } };
  assert.deepStrictEqual(await client.mergePullRequest('o', 'r', 5, 'squash', 'abc123'), { merged: true, message: 'Pull Request successfully merged' });
  assert.deepStrictEqual(calls, [{ url: '/repos/o/r/pulls/5/merge', body: { merge_method: 'squash', sha: 'abc123' } }]);
  await client.mergePullRequest('o/x', 'r?y', 5, 'merge', 'abc123');
  assert.strictEqual(calls[1].url, '/repos/o%2Fx/r%3Fy/pulls/5/merge');
  answer = { status: 409, data: { merged: false, message: 'Head branch was modified. Review and try the merge again.' } };
  assert.deepStrictEqual(await client.mergePullRequest('o', 'r', 5, 'merge', 'old'), { merged: false, message: 'Head branch was modified. Review and try the merge again.' });
});

const DOCS = 'https://github.com/qonekid/ms-client-dashboard-frontend/pull/1359';
const DOCS_SOURCE = 'https://github.com/qonekid/ms-client-dashboard-frontend/pull/1342';
const sourceMerged = { 'QRD-1701': [ticketPull(DOCS_SOURCE, 'merged')] };

test('docs-sync gate: a bot docs pull request asking your review merges without an approval', async () => {
  const gate = await world({ pulls: sourceMerged, signal: { [DOCS]: { checks: 'none', reviewDecision: 'none' } } }).docsSyncGate(DOCS);
  assert.deepStrictEqual(gate, { ok: true, reason: null, detail: { url: DOCS, owner: 'qonekid', repo: 'ms-client-dashboard-frontend', number: 1359, headSha: 'sha-1359' } });
});

test('docs-sync gate: a file outside docs is refused', async () => {
  const gate = await world({ pulls: sourceMerged, files: { [DOCS]: ['docs/features/playbook/index.md', 'src/App.tsx'] } }).docsSyncGate(DOCS);
  assert.deepStrictEqual(gate, { ok: false, reason: 'ms-client-dashboard-frontend #1359 changes src/App.tsx, not a docs file' });
  assert.strictEqual((await world({ pulls: sourceMerged, files: { [DOCS]: null } }).docsSyncGate(DOCS)).reason, 'could not read the files of ms-client-dashboard-frontend #1359');
  assert.strictEqual(isDocsPath('docs/../src/index.md'), false);
  assert.strictEqual(isDocsPath('docs/features/run.sh'), false);
  assert.strictEqual(isDocsPath('README.md'), false);
});

test('docs-sync gate: the source pull request not merged is refused', async () => {
  const gate = await world({ pulls: { 'QRD-1701': [ticketPull(DOCS_SOURCE, 'open')] } }).docsSyncGate(DOCS);
  assert.deepStrictEqual(gate, { ok: false, reason: 'source #1342 of ms-client-dashboard-frontend #1359 is not merged' });
});

test('docs-sync gate: a conflicting pull request is skipped with the reason', async () => {
  assert.strictEqual((await world({ pulls: sourceMerged, docs: { [DOCS]: { mergeable: false } } }).docsSyncGate(DOCS)).reason, 'ms-client-dashboard-frontend #1359 has a conflict');
  assert.strictEqual((await world({ pulls: sourceMerged, docs: { [DOCS]: { mergeable: null } } }).docsSyncGate(DOCS)).reason, 'GitHub has not decided whether ms-client-dashboard-frontend #1359 can merge');
});

test('docs-sync gate: a pull request that does not ask your review is refused', async () => {
  const gate = await world({ pulls: sourceMerged, docs: { [DOCS]: { reviewers: ['DwiIndraKusuma'] } } }).docsSyncGate(DOCS);
  assert.deepStrictEqual(gate, { ok: false, reason: 'ms-client-dashboard-frontend #1359 does not ask your review' });
});

test('docs-sync gate: not the bot, not a docs-sync title, outside the owners, failing CI, closed or draft is refused', async () => {
  const reason = async (over: Parameters<typeof world>[0], url = DOCS) => (await world({ pulls: sourceMerged, ...over }).docsSyncGate(url)).reason;
  assert.strictEqual(await reason({ docs: { [DOCS]: { author: 'DanuSeta' } } }), 'ms-client-dashboard-frontend #1359 is not opened by github-actions[bot]');
  assert.strictEqual(await reason({ docs: { [DOCS]: { title: 'docs: update the playbook page' } } }), 'ms-client-dashboard-frontend #1359 is not titled "docs: sync for #N"');
  assert.strictEqual(await reason({ owners: ['someone-else'] }), 'qonekid/ms-client-dashboard-frontend is outside the GitHub owners set in Settings');
  assert.strictEqual(await reason({ signal: { [DOCS]: { checks: 'failing', reviewDecision: 'none' } } }), 'CI failing on ms-client-dashboard-frontend #1359');
  assert.strictEqual(await reason({ docs: { [DOCS]: { state: 'closed' } } }), 'ms-client-dashboard-frontend #1359 is closed');
  assert.strictEqual(await reason({ docs: { [DOCS]: { draft: true } } }), 'ms-client-dashboard-frontend #1359 is a draft');
});

test('a QA-WAIT-DEPENDENCY ticket is never moved back to UAT MERGED; the labels are read when the job runs', async () => {
  const merged = { 'QRD-1': [ticketPull(BE, 'merged'), ticketPull(FE, 'merged')] };
  assert.deepStrictEqual(await world({ pulls: merged, labels: ['QA-WAIT-DEPENDENCY'] }).statusGate('QRD-1', 'UAT MERGED'), { ok: false, reason: 'QRD-1 has QA-WAIT-DEPENDENCY: it stays in UAT CHECK; push the ticket it waits on instead' });
  assert.match((await world({ pulls: merged, labels: null }).statusGate('QRD-1', 'UAT MERGED')).reason!, /could not be read/);
  assert.deepStrictEqual(await world({ pulls: merged, labels: ['QA-PASSED'] }).statusGate('QRD-1', 'UAT MERGED'), { ok: true, reason: null });
  assert.doesNotMatch(String((await world({ labels: ['QA-WAIT-DEPENDENCY'] }).statusGate('QRD-1', 'UAT CHECK')).reason), /QA-WAIT-DEPENDENCY/, 'other targets do not read the labels');
});

test('G0-2: a ticket already in UAT CHECK or further needs no UAT MERGED move after a merge', () => {
  for (const status of ['UAT CHECK', 'uat check', 'UAT TESTED', 'Ready for Production', 'Done']) assert.strictEqual(pastUatMerged(status), true, status);
  for (const status of ['PR Review', 'In Progress', 'UAT MERGED', 'UAT BUG', null, undefined, '']) assert.strictEqual(pastUatMerged(status), false, String(status));
});

test('labelsToClear keeps only QA-* labels added before the run started', async () => {
  const { labelsToClear } = await import('../integrations/conductor-gates');
  const { labelAdditions } = await import('../integrations/jira-sprint');
  const added = labelAdditions([
    { created: '2026-12-01T01:00:00.000Z', items: [{ field: 'labels', fromString: '', toString: 'QA-PASSED' }] },
    { created: '2026-12-02T01:00:00.000Z', items: [{ field: 'labels', fromString: 'QA-PASSED', toString: 'QA-PASSED QA-FAILED urgent' }] },
    { created: '2026-12-03T01:00:00.000Z', items: [{ field: 'status', fromString: 'a', toString: 'b' }] },
  ]);
  const started = Date.parse('2026-12-01T12:00:00.000Z');
  assert.deepStrictEqual(labelsToClear(['QA-PASSED', 'QA-FAILED', 'urgent', 'QA-OLD'], added, started), ['QA-PASSED', 'QA-OLD']);
});

test('merge gate: the approvals override waives only the approval count, only for the head it was given on; CI, requested changes and impact still hold', async () => {
  const none = { checks: 'passing' as const, reviewDecision: 'none' as const };
  const given = { override: 'approvals' as const, overrideSha: 'sha-1552' };
  assert.strictEqual((await world({ signal: { [BE]: none } }).mergeGate('QRD-1', [BE], given)).ok, true);
  assert.strictEqual((await world({ needed: 2, signal: { [BE]: none } }).mergeGate('QRD-1', [BE], given)).ok, true);
  assert.strictEqual((await world({ signal: { [BE]: none } }).mergeGate('QRD-1', [BE], { override: 'approvals', overrideSha: 'sha-old' })).reason, 'BE #1552 is not approved');
  assert.strictEqual((await world({ signal: { [BE]: none } }).mergeGate('QRD-1', [BE], { override: 'approvals' })).reason, 'BE #1552 is not approved');
  assert.strictEqual((await world({ signal: { [BE]: { checks: 'failing', reviewDecision: 'none' } } }).mergeGate('QRD-1', [BE], given)).reason, 'CI failing on BE #1552');
  assert.strictEqual((await world({ signal: { [BE]: { checks: 'passing', reviewDecision: 'changes_requested' } } }).mergeGate('QRD-1', [BE], given)).reason, 'BE #1552 is waiting on requested changes');
  assert.strictEqual((await world({ signal: { [BE]: none } }).mergeGate('QRD-1', [BE, FE], { override: 'impact' })).reason, 'BE #1552 is not approved');
});
