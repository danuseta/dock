import assert from 'node:assert/strict';
import test from 'node:test';
import { averageMinutes, remainingMinutes, schedule, type ScheduleInput } from '../integrations/duet-schedule';
import { assess, type RiskTicket } from '../integrations/duet-risk';

const NOW = new Date('2026-12-12T13:00:00.000Z');
const base = (over: Partial<ScheduleInput> = {}): ScheduleInput => ({ now: NOW, offAt: '23:00', active: null, queue: [], tickets: [], averages: {}, ...over });
const ticket = (key: string, state: string, extra: Partial<ScheduleInput['tickets'][number]> = {}) => ({ key, state, mergeOrder: null, mergeReady: false, waitsOn: [], ...extra });

test('schedule', async (t) => {
  await t.test('the single QA slot is filled in order and each ticket gets an ETA', () => {
    const out = schedule(base({ active: { key: 'QRD-1001', remainingMinutes: 10 }, queue: ['QRD-1002'], tickets: [ticket('QRD-1001', 'qa'), ticket('QRD-1002', 'uat-merged'), ticket('QRD-1003', 'uat-merged')], averages: { 'QRD-1002': 30 }, defaultMinutes: 20 }));
    assert.deepEqual(out.slots.map((slot) => slot.key), ['QRD-1001', 'QRD-1002', 'QRD-1003']);
    const row = (key: string) => out.rows.find((item) => item.key === key)!;
    assert.equal(row('QRD-1001').etaAt, '2026-12-12T13:10:00.000Z');
    assert.equal(row('QRD-1002').etaAt, '2026-12-12T13:40:00.000Z');
    assert.equal(row('QRD-1003').etaAt, '2026-12-12T14:00:00.000Z');
    assert.deepEqual(out.rows.flatMap((item) => item.warnings), []);
  });

  await t.test('an ETA past the off-time warns', () => {
    const late = new Date('2026-12-12T15:00:00.000Z');
    const out = schedule(base({ now: late, tickets: [ticket('QRD-1001', 'uat-merged'), ticket('QRD-1002', 'uat-merged')], averages: { 'QRD-1001': 45, 'QRD-1002': 45 } }));
    assert.deepEqual(out.rows.find((item) => item.key === 'QRD-1001')!.warnings, []);
    assert.deepEqual(out.rows.find((item) => item.key === 'QRD-1002')!.warnings, ["Won't finish before 23:00"]);
  });

  await t.test('the off-time follows the setting', () => {
    const out = schedule(base({ offAt: '21:00', tickets: [ticket('QRD-1001', 'uat-merged')], averages: { 'QRD-1001': 90 } }));
    assert.deepEqual(out.rows[0].warnings, ["Won't finish before 21:00"]);
    assert.equal(out.offAt, '21:00');
  });

  await t.test('merge order and blockers hold a ticket back', () => {
    const out = schedule(base({ tickets: [ticket('QRD-1001', 'review', { mergeOrder: 1, mergeReady: false }), ticket('QRD-1002', 'review', { mergeOrder: 2, mergeReady: true }), ticket('QRD-1003', 'blocked', { waitsOn: ['QRD-2001'] })] }));
    const row = (key: string) => out.rows.find((item) => item.key === key)!;
    assert.deepEqual(row('QRD-1002').warnings, ['Merge order: waits for QRD-1001']);
    assert.deepEqual(row('QRD-1003').warnings, ['Waits on QRD-2001']);
    assert.equal(row('QRD-1003').etaAt, null);
  });

  await t.test('a low quota is flagged on queued tickets', () => {
    const out = schedule(base({ quotaLow: true, tickets: [ticket('QRD-1001', 'uat-merged')] }));
    assert.deepEqual(out.rows[0].warnings, ['Weekly quota is low']);
  });

  await t.test('average minutes ignore runs without a clean start and end', () => {
    assert.equal(averageMinutes([{ startedAt: '2026-12-12T10:00:00Z', finishedAt: '2026-12-12T10:20:00Z' }, { startedAt: '2026-12-12T10:00:00Z', finishedAt: '2026-12-12T10:40:00Z' }, { startedAt: null, finishedAt: null }]), 30);
    assert.equal(averageMinutes([]), null);
  });
});

test('risk', async (t) => {
  const row = (over: Partial<RiskTicket>): RiskTicket => ({ key: 'QRD-1001', status: 'UAT MERGED', revisions: 0, braked: false, flaky: [], staleQa: false, blockerDays: null, blockedBy: null, ...over });

  await t.test('a ticket with 3 REVISIONs is listed as high risk', () => {
    const out = assess([row({ revisions: 3 }), row({ key: 'QRD-1002' })]);
    assert.deepEqual(out.atRisk, [{ key: 'QRD-1001', level: 'high', reasons: ['3 REVISION runs'] }]);
  });

  await t.test('every risk signal has a reason and the burndown counts statuses', () => {
    const out = assess([row({ key: 'QRD-1001', braked: true, flaky: ['TC-3'] }), row({ key: 'QRD-1002', staleQa: true }), row({ key: 'QRD-1003', blockerDays: 3.4, blockedBy: 'QRD-2001' }), row({ key: 'QRD-1004', status: 'Done' })]);
    assert.deepEqual(out.atRisk.map((item) => [item.key, item.level]), [['QRD-1001', 'high'], ['QRD-1002', 'medium'], ['QRD-1003', 'medium']]);
    assert.deepEqual(out.atRisk[2].reasons, ['Blocked 3 days by QRD-2001']);
    assert.equal(out.total, 4);
    assert.equal(out.done, 1);
    assert.deepEqual(out.byStatus, [{ status: 'UAT MERGED', count: 3 }, { status: 'Done', count: 1 }]);
  });

  await t.test('a blocker of two days or less is not a risk', () => {
    assert.deepEqual(assess([row({ blockerDays: 2 })]).atRisk, []);
  });
});

test('an overrunning run keeps a quarter of its average as the remaining time', () => {
  assert.equal(remainingMinutes(40, 10), 30);
  assert.equal(remainingMinutes(40, 90), 10);
  assert.equal(remainingMinutes(40, 40), 10);
});
