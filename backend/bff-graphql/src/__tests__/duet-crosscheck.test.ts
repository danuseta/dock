import assert from 'node:assert/strict';
import test from 'node:test';
import { crossCheck } from '../integrations/duet-crosscheck';

const URL = 'https://github.com/org/fe-repo/pull/42';
const pr = (over: Record<string, unknown> = {}) => ({ url: URL, number: 42, side: 'fe', state: 'open', ci: 'passing', approvals: '2/2', approved: true, mergeable: true, headSha: 'a'.repeat(40), ...over });
const tools = (data: Record<string, unknown>) => async (tool: string) => (tool in data ? data[tool] : null);
const merge = { type: 'merge' as const, ticketKey: 'QRD-1001', prs: [URL] };
const rfp = { type: 'status' as const, ticketKey: 'QRD-1001', target: 'Ready for Production' };
const run = (over: Record<string, unknown> = {}) => ({ runId: '20261211T090000Z', state: 'done', verdict: 'LOLOS', startedAt: '2026-12-11T11:00:00.000Z', lastMergeAt: '2026-12-11T10:00:00.000Z', ...over });

test('a merge is held on stale CI, missing approvals, a conflict or a closed PR', async () => {
  for (const [over, reason] of [[{ ci: 'failing' }, /CI on FE #42 is failing/], [{ approved: false, approvals: '1/2' }, /approvals on FE #42 are 1\/2/], [{ mergeable: false }, /conflict/], [{ state: 'closed' }, /is closed now/]] as const) {
    const out = await crossCheck('rules', merge, tools({ dock_pr: [pr(over)] }) as never);
    assert.equal(out.ok, false);
    assert.match(out.reason ?? '', reason);
  }
  assert.equal((await crossCheck('rules', merge, tools({ dock_pr: [pr()] }) as never)).ok, true);
});

test('Ready for Production is held without a LOLOS run after the merge', async () => {
  assert.equal((await crossCheck('rules', rfp, tools({ dock_qa_run: run(), dock_deploy: { ready: true } }) as never)).ok, true);
  assert.match((await crossCheck('rules', rfp, tools({ dock_qa_run: run({ startedAt: '2026-12-11T09:00:00.000Z' }) }) as never)).reason ?? '', /started before the last merge/);
  assert.match((await crossCheck('rules', rfp, tools({ dock_qa_run: run({ verdict: 'REVISION' }) }) as never)).reason ?? '', /not a finished LOLOS/);
  assert.match((await crossCheck('rules', rfp, tools({ dock_qa_run: 'no QA run' }) as never)).reason ?? '', /no local QA run/);
  assert.match((await crossCheck('rules', rfp, tools({ dock_qa_run: run(), dock_deploy: { ready: false } }) as never)).reason ?? '', /not deployed/);
  assert.equal((await crossCheck('rules', { ...rfp, uatPassed: true }, tools({ dock_qa_run: 'no QA run' }) as never)).ok, true);
});

test('an override is held when the head commit changed since it was approved', async () => {
  const override = { ...merge, overrideSha: 'a'.repeat(40) };
  assert.equal((await crossCheck('rules', override, tools({ dock_pr: [pr({ approved: false })] }) as never)).ok, true);
  assert.match((await crossCheck('rules', override, tools({ dock_pr: [pr({ headSha: 'b'.repeat(40) })] }) as never)).reason ?? '', /new head commit/);
});

test('off passes through, other statuses are not checked, and unreadable tools never hold', async () => {
  assert.equal((await crossCheck('off', merge, tools({ dock_pr: [pr({ ci: 'failing' })] }) as never)).ok, true);
  assert.equal((await crossCheck('rules', { type: 'status', ticketKey: 'QRD-1001', target: 'UAT CHECK' }, tools({}) as never)).ok, true);
  assert.equal((await crossCheck('rules', merge, tools({}) as never)).ok, true);
  assert.equal((await crossCheck('rules', rfp, tools({}) as never)).ok, true);
});

test('an already merged PR is skipped, URLs compare normalised, and no match passes', async () => {
  assert.equal((await crossCheck('rules', merge, tools({ dock_pr: [pr({ state: 'merged', ci: 'failing' })] }) as never)).ok, true);
  const odd = { ...merge, prs: ['HTTPS://github.com/Org/FE-repo/pull/42/'] };
  assert.equal((await crossCheck('rules', odd, tools({ dock_pr: [pr({ ci: 'failing' })] }) as never)).ok, false);
  const git = { ...merge, prs: [`${URL}.git`] };
  assert.equal((await crossCheck('rules', git, tools({ dock_pr: [pr({ ci: 'failing' })] }) as never)).ok, false);
  const other = { ...merge, prs: ['https://github.com/org/be-repo/pull/7'] };
  assert.equal((await crossCheck('rules', other, tools({ dock_pr: [pr({ ci: 'failing' })] }) as never)).ok, true);
  assert.equal((await crossCheck('rules', merge, tools({ dock_pr: [pr({ state: 'merged' }), pr({ number: 43, url: `${URL}x`, ci: 'failing' })] }) as never)).ok, true);
});
