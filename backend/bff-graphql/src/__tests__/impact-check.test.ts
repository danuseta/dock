import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { impactCheck, impactHits, pullFilePaths, recentImpactHits, samePath, type ImpactDeps } from '../integrations/impact-check';

const PR_1582 = 'https://github.com/o/ms-admin-cf-backend/pull/1582';
const PR_1583 = 'https://github.com/o/ms-admin-cf-backend/pull/1583';

function deps(over: Partial<ImpactDeps> = {}): ImpactDeps {
  return {
    changedFiles: async (url) => (url === PR_1582 ? ['src/services/workflow.service.ts', 'src/routes/a.ts'] : url === PR_1583 ? ['src/services/workflow.service.ts'] : []),
    tickets: async () => [
      { key: 'QRD-1582', status: 'PR Review', sprintState: 'ACTIVE' },
      { key: 'QRD-1583', status: 'In Progress', sprintState: 'ACTIVE' },
      { key: 'QRD-1590', status: 'Done', sprintState: 'ACTIVE' },
      { key: 'QRD-1600', status: 'In Progress', sprintState: 'FUTURE' },
    ],
    acLines: async (key) => (key === 'QRD-1583' ? [{ label: 'AC 2', text: 'Workflow saves the step', paths: ['ms-admin-cf-backend/src/services/workflow.service.ts'] }] : []),
    pullRequests: async (key) => (key === 'QRD-1583' ? [PR_1583] : key === 'QRD-1590' ? [PR_1582] : []),
    ...over,
  };
}

describe('impact check', () => {
  it('matches repo-relative and prefixed paths', () => {
    assert.ok(samePath('src/a.ts', 'backend/bff-graphql/src/a.ts'));
    assert.ok(samePath('./src/a.ts', 'src/a.ts'));
    assert.equal(samePath('a.ts', 'src/a.ts'), false);
    assert.equal(samePath('src/ab.ts', 'src/b.ts'), false);
  });

  it('a shared file hits the other ticket with its AC lines (1582 -> 1583)', async () => {
    const result = await impactCheck('QRD-1582', [PR_1582], deps());
    assert.equal(result.status, 'hit');
    assert.deepEqual(result.hits, [{ ticketKey: 'QRD-1583', files: ['src/services/workflow.service.ts'], acLines: ['AC 2 Workflow saves the step'] }]);
    assert.ok(recentImpactHits().some((hit) => hit.key === 'QRD-1583' && hit.by === 'QRD-1582'));
  });

  it('passes when no other active ticket touches the files', async () => {
    const result = await impactCheck('QRD-1582', [PR_1582], deps({ changedFiles: async (url) => (url === PR_1582 ? ['src/routes/a.ts'] : ['src/other.ts']) }));
    assert.deepEqual(result, { status: 'pass', hits: [] });
  });

  it('is unknown when GitHub or Jira cannot be read', async () => {
    assert.equal((await impactCheck('QRD-1582', [PR_1582], deps({ changedFiles: async () => null }))).status, 'unknown');
    assert.equal((await impactCheck('QRD-1582', [PR_1582], deps({ tickets: async () => null }))).status, 'unknown');
    assert.equal((await impactCheck('QRD-1582', [PR_1582], deps({ acLines: async () => { throw new Error('board'); } }))).status, 'unknown');
  });

  it('pullFilePaths keeps removed files and both names of a renamed file', () => {
    assert.deepEqual(pullFilePaths([
      { filename: 'src/a.tsx', status: 'modified' },
      { filename: 'src/custom-tool-editor.tsx', status: 'removed' },
      { filename: 'src/new-name.ts', previous_filename: 'src/custom-tool-row.ts', status: 'renamed' },
      null,
    ] as Array<{ filename?: unknown; previous_filename?: unknown } | null>), ['src/a.tsx', 'src/custom-tool-editor.tsx', 'src/new-name.ts', 'src/custom-tool-row.ts']);
  });

  it('impactHits ignores tickets with no overlap', () => {
    assert.deepEqual(impactHits(['src/x.ts'], [{ key: 'QRD-2', files: ['src/y.ts'], ac: [] }]), []);
  });
});
