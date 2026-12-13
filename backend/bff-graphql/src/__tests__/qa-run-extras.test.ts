import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { historyFlaky, logSignals, partialMissing, qaControlScan, quarantinedTcs, readRunExtras, touchHits, touchMap } from '../integrations/qa-run-extras';

const RUN = '20261203T091000Z';
const write = (root: string, parts: string[], value: unknown) => {
  const file = path.join(root, ...parts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
};
const root = () => fs.mkdtempSync(path.join(os.tmpdir(), 'qa-extras-'));

test('a partial run and its missing specs are read from results.json; an old run has neither', () => {
  const dir = root();
  write(dir, ['runs', 'QRD-1001', RUN, 'results.json'], { partial: true, missingSpecs: ['TC003', 'TC004'], tcs: [{ id: 'TC001', qaStatus: 'Failed', flaky: true }, { id: 'TC002', qaStatus: 'Passed', healed: true }], heals: [{ tc: 'TC002', service: 'vite', at: '2026-12-03T09:11:00Z', ok: true }] });
  write(dir, ['runs', 'QRD-1002', RUN, 'results.json'], { verdict: { partial: true, reasons: ['Partial run: 1 TC without a spec'] }, tcs: [] });
  write(dir, ['runs', 'QRD-1003', RUN, 'results.json'], { tcs: [{ id: 'TC001', qaStatus: 'Passed' }] });
  assert.equal(partialMissing('QRD-1001', RUN, dir), 2);
  assert.equal(partialMissing('QRD-1002', RUN, dir), 1);
  assert.equal(partialMissing('QRD-1003', RUN, dir), 0);
  assert.equal(partialMissing('QRD-1009', RUN, dir), 0);
  const extras = readRunExtras('QRD-1001', RUN, dir)!;
  assert.deepEqual([extras.flaky, extras.healed, extras.failed], [['TC001'], ['TC002'], ['TC001']]);
  assert.deepEqual(extras.heals, [{ tc: 'TC002', service: 'vite', at: '2026-12-03T09:11:00Z', ok: true }]);
  assert.equal(partialMissing('../QRD-1001', RUN, dir), 0);
});

test('a TC that failed and passed on the same commit is flaky in the history; other commits do not mix', () => {
  const dir = root();
  write(dir, ['runs', 'QRD-1001', '.tc-history.json'], [
    { tc: 'TC001', commit: 'a+b', status: 'Failed', at: 'x' }, { tc: 'TC001', commit: 'a+b', status: 'Passed', at: 'y' },
    { tc: 'TC002', commit: 'a+b', status: 'Failed', at: 'x' }, { tc: 'TC002', commit: 'c+d', status: 'Passed', at: 'y' },
  ]);
  assert.deepEqual(historyFlaky('QRD-1001', 'a+b', dir), ['TC001']);
  assert.deepEqual(historyFlaky('QRD-1001', 'e+f', dir), [], 'a flaky TC on an old commit is not quarantined');
  assert.deepEqual(historyFlaky('QRD-1001', null, dir), []);
  write(dir, ['runs', 'QRD-1001', RUN, 'results.json'], { stack: { be: { commit: 'a' }, fe: { commit: 'b' } }, tcs: [{ id: 'TC005', qaStatus: 'Failed', flaky: true }] });
  assert.deepEqual(quarantinedTcs('QRD-1001', RUN, dir).sort(), ['TC001', 'TC005']);
  write(dir, ['runs', 'QRD-1001', '20261204T091000Z', 'results.json'], { stack: { be: { commit: 'x' }, fe: { commit: 'y' } }, tcs: [{ id: 'TC001', qaStatus: 'Failed' }] });
  assert.deepEqual(quarantinedTcs('QRD-1001', '20261204T091000Z', dir), []);
  assert.deepEqual(historyFlaky('QRD-1009', 'a+b', dir), []);
});

test('the run log gives infrastructure lines only', () => {
  const dir = root();
  write(dir, ['runs', 'QRD-1001', RUN, 'logs', 'playwright.log'], 'ok 1 test\nError: connect ECONNREFUSED 127.0.0.1:5300\nall done\n');
  assert.deepEqual(logSignals('QRD-1001', RUN, dir), ['playwright.log: Error: connect ECONNREFUSED 127.0.0.1:5300']);
  assert.deepEqual(logSignals('QRD-1002', RUN, dir), []);
});

test('infrastructure signals come from playwright.log and failed TC errors, never from be.log or beside an assertion failure', () => {
  const dir = root();
  write(dir, ['runs', 'QRD-1001', RUN, 'logs', 'be.log'], 'Error: connect ECONNREFUSED 127.0.0.1:6379\n');
  assert.deepEqual(logSignals('QRD-1001', RUN, dir), []);
  write(dir, ['runs', 'QRD-1001', RUN, 'results.json'], { tcs: [{ id: 'TC001', qaStatus: 'Failed', kind: 'environment', error: 'page.goto: net::ERR_CONNECTION_REFUSED' }] });
  assert.deepEqual(logSignals('QRD-1001', RUN, dir), ['TC001: page.goto: net::ERR_CONNECTION_REFUSED']);
  write(dir, ['runs', 'QRD-1001', RUN, 'logs', 'playwright.log'], 'Error: connect ECONNREFUSED 127.0.0.1:5300\n');
  write(dir, ['runs', 'QRD-1001', RUN, 'results.json'], { tcs: [{ id: 'TC001', qaStatus: 'Failed', kind: 'environment', error: 'ECONNREFUSED' }, { id: 'TC002', qaStatus: 'Failed', kind: 'assertion', error: 'Expected: a' }] });
  assert.deepEqual(logSignals('QRD-1001', RUN, dir), []);
});

test('the touch map counts the words a TC shares with the files of the pull requests', () => {
  assert.ok(touchHits("test('TC001 invoice export', async () => { await page.goto('/billing/invoices'); })", ['src/billing/InvoiceTable.tsx']) >= 1);
  assert.equal(touchHits("test('TC002 profile avatar', async () => { await page.goto('/profile'); })", ['src/billing/InvoiceTable.tsx']), 0);
  const dir = root();
  write(dir, ['tests', 'QRD-1001', 'a.spec.ts'], "test('TC001 invoice export', async () => { await page.goto('/billing/invoices'); });\ntest('TC002 profile avatar', async () => { await page.goto('/profile'); });\n");
  const map = touchMap('QRD-1001', ['TC001', 'TC002'], ['src/billing/InvoiceTable.tsx', 'src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'], dir)!;
  assert.ok(map.hits.TC001 >= 1);
  assert.equal(map.hits.TC002, 0);
  assert.equal(touchMap('QRD-1001', ['TC001'], [], dir), null);
  assert.equal(touchMap('QRD-1009', ['TC001'], ['x.ts'], dir), null);
});

test('the touch map matches whole TC ids, reads every spec file and needs at least 5 changed files', () => {
  const dir = root();
  const files = ['src/billing/InvoiceTable.tsx', 'src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'];
  write(dir, ['tests', 'QRD-1001', 'a.spec.ts'], "test('TC-10 profile avatar', async () => { await page.goto('/profile'); });\ntest('TC-1 invoice export', async () => { await page.goto('/billing/invoices'); });\n");
  for (let n = 0; n < 22; n += 1) write(dir, ['tests', 'QRD-1001', `f${String(n).padStart(2, '0')}.spec.ts`], `test('TC-${100 + n} other', async () => {});\n`);
  write(dir, ['tests', 'QRD-1001', 'z-last.spec.ts'], "test('TC-999 settings', async () => {});\n");
  const map = touchMap('QRD-1001', ['TC-1', 'TC-999'], files, dir)!;
  assert.ok(map.hits['TC-1'] >= 1, 'TC-1 reads its own block, not TC-10');
  assert.equal(map.hits['TC-999'], 0, 'the 23rd spec file is read');
  assert.equal(touchMap('QRD-1001', ['TC-1'], files.slice(0, 4), dir), null);
});

test('the QA control scan finds the live run, the latest preflight, heals and quarantined TCs', () => {
  const dir = root();
  assert.deepEqual(qaControlScan(dir), { active: null, latest: null, quarantined: [] });
  write(dir, ['runs', 'QRD-1001', RUN, 'progress.json'], { state: 'running', pid: process.pid, startedAt: '2026-12-03T09:10:00Z', tcs: [{ id: 'TC001', state: 'passed' }, { id: 'TC002', state: 'running' }, { id: 'TC003', state: 'pending' }], preflight: { ok: true, at: '2026-12-03T09:09:00Z', checks: [{ id: 'be-worktree', state: 'ok', detail: 'wt-1001-be at head' }] }, heals: [{ tc: 'TC001', service: 'vite', at: 'z', ok: false }] });
  write(dir, ['runs', 'QRD-1002', '20261202T081000Z', 'results.json'], { startedAt: '2026-12-02T08:10:00Z', tcs: [{ id: 'TC007', qaStatus: 'Passed', flaky: true }] });
  write(dir, ['runs', 'QRD-1003', '20261201T081000Z', 'progress.json'], { state: 'running', pid: 2_000_000_000, startedAt: '2026-12-01T08:10:00Z', tcs: [] });
  const scan = qaControlScan(dir);
  assert.equal(scan.active?.key, 'QRD-1001');
  assert.deepEqual(scan.active!.tcs.map((tc) => tc.state), ['passed', 'running', 'pending']);
  assert.equal(scan.latest?.key, 'QRD-1001');
  assert.equal(scan.latest?.preflight?.checks[0].detail, 'wt-1001-be at head');
  assert.deepEqual(scan.latest?.heals.map((heal) => heal.ok), [false]);
  assert.deepEqual(scan.quarantined, [{ key: 'QRD-1002', tcs: ['TC007'] }]);
});
