import assert from 'node:assert';
import test from 'node:test';
import { retentionPlan, runTime } from '../integrations/qa-video-retention';

const NOW = new Date('2026-12-03T03:00:00.000Z');
const ids = (runs: Array<{ key: string; runId: string }>) => runs.map((run) => `${run.key}/${run.runId}`).sort();

test('the newest two runs of a ticket keep their videos; older ones go', () => {
  const runs = ['20261203T010000Z', '20261202T010000Z', '20261201T010000Z'].map((runId) => ({ key: 'QRD-1', runId }));
  assert.deepStrictEqual(ids(retentionPlan(runs, { keepNewest: 2, maxAgeDays: 7, diskUsedPct: 50, now: NOW })), ['QRD-1/20261201T010000Z']);
});

test('at 90 % disk or more only the newest run keeps its videos', () => {
  const runs = ['20261203T010000Z', '20261202T010000Z'].map((runId) => ({ key: 'QRD-1', runId }));
  assert.deepStrictEqual(ids(retentionPlan(runs, { keepNewest: 2, maxAgeDays: 7, diskUsedPct: 90, now: NOW })), ['QRD-1/20261202T010000Z']);
  assert.deepStrictEqual(retentionPlan(runs, { keepNewest: 2, maxAgeDays: 7, diskUsedPct: 89.9, now: NOW }), []);
});

test('runs older than seven days go, except the newest run of a ticket; per ticket, other ids ignored', () => {
  const runs = [
    { key: 'QRD-1', runId: '20261203T010000Z' },
    { key: 'QRD-1', runId: '20261120T010000Z' },
    { key: 'QRD-2', runId: '20261101T010000Z' },
    { key: 'QRD-2', runId: 'notes' },
  ];
  assert.deepStrictEqual(ids(retentionPlan(runs, { keepNewest: 2, maxAgeDays: 7, diskUsedPct: null, now: NOW })), ['QRD-1/20261120T010000Z']);
  assert.ok(Number.isNaN(runTime('notes')));
  assert.strictEqual(runTime('20261203T010000Z'), Date.parse('2026-12-03T01:00:00.000Z'));
});

test('the newest finished LOLOS run of a ticket keeps its videos, however old or far down', () => {
  const runs = [
    { key: 'QRD-1', runId: '20261203T010000Z', pass: false },
    { key: 'QRD-1', runId: '20261202T010000Z', pass: false },
    { key: 'QRD-1', runId: '20261120T010000Z', pass: true },
    { key: 'QRD-1', runId: '20261119T010000Z', pass: true },
  ];
  assert.deepStrictEqual(ids(retentionPlan(runs, { keepNewest: 2, maxAgeDays: 7, diskUsedPct: 95, now: NOW })), ['QRD-1/20261119T010000Z', 'QRD-1/20261202T010000Z']);
});
