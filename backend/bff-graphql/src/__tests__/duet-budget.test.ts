import assert from 'node:assert/strict';
import test from 'node:test';
import { dailyShare, limitResetAt, quotaHold, quotaLeft, routineEvent } from '../integrations/duet-budget';
import { DEFAULT_DUET_SETTINGS, validateDuetSettings } from '../integrations/duet-settings';

const NOW = new Date('2026-12-03T03:00:00.000Z');

test('the reset time is read from the limit message in its own zone, a minute after it', () => {
  assert.equal(limitResetAt("You've hit your weekly limit · resets Dec 3, 8pm (UTC)", NOW).toISOString(), '2026-12-03T20:01:00.000Z');
  assert.equal(limitResetAt('Claude usage limit reached. Your limit will reset at 3pm (Asia/Jakarta)', NOW).toISOString(), '2026-12-03T08:01:00.000Z');
  assert.equal(limitResetAt('limit reached · resets 8:30am (UTC)', NOW).toISOString(), '2026-12-03T08:31:00.000Z');
  assert.equal(limitResetAt('limit reached, resets in 1h 30m', NOW).toISOString(), new Date(NOW.getTime() + 91 * 60_000).toISOString());
  assert.equal(limitResetAt('limit reached, resets in 45m', NOW).toISOString(), new Date(NOW.getTime() + 46 * 60_000).toISOString());
  assert.equal(limitResetAt('limit reached · resets 1am (UTC)', NOW).toISOString(), '2026-12-04T01:01:00.000Z', 'a time already past today means tomorrow');
  assert.equal(limitResetAt('You hit your usage limit', NOW).toISOString(), '2026-12-03T03:30:00.000Z', 'no time: 30 minutes');
});

test('a reset date far away or a nonsense hour falls back to 30 minutes', () => {
  assert.equal(limitResetAt('resets Mar 3, 8pm (UTC)', NOW).toISOString(), '2026-12-03T03:30:00.000Z');
  assert.equal(limitResetAt('resets 25pm (UTC)', NOW).toISOString(), '2026-12-03T03:30:00.000Z');
});

test('a relative reset time is added to the base time, a minute after it', () => {
  assert.equal(limitResetAt('limit reached, try again in 2 hours', NOW).toISOString(), '2026-12-03T05:01:00.000Z');
  assert.equal(limitResetAt('resets in 45 minutes', NOW).toISOString(), '2026-12-03T03:46:00.000Z');
  assert.equal(limitResetAt('resets in 1 hour 30 minutes', NOW).toISOString(), '2026-12-03T04:31:00.000Z');
  assert.equal(limitResetAt('You are now in a limit', NOW).toISOString(), '2026-12-03T03:30:00.000Z');
});

test('a failed job and a service-down event are not routine', () => {
  assert.equal(routineEvent({ source: 'Machine', kind: 'conductor.job-finished', payload: JSON.stringify({ state: 'failed' }) }), false);
  assert.equal(routineEvent({ source: 'Machine', kind: 'conductor.job-finished', payload: JSON.stringify({ state: 'done' }) }), true);
  assert.equal(routineEvent({ source: 'Machine', kind: 'machine.service-down' }), false);
  assert.equal(routineEvent({ source: 'Machine', kind: 'machine.other' }), false);
  assert.equal(routineEvent({ source: 'Machine', kind: 'machine.other', payload: JSON.stringify({ level: 'info' }) }), false);
  assert.equal(routineEvent({ source: 'Machine', kind: 'machine.load-high', payload: JSON.stringify({ quiet: true }) }), true);
  assert.equal(routineEvent({ source: 'Machine', kind: 'machine.load-high', payload: JSON.stringify({ level: 'need-you' }) }), false);
  assert.equal(routineEvent({ source: 'Session', kind: 'session.turn-done', payload: JSON.stringify({ asks: false }) }), true);
  assert.equal(routineEvent({ source: 'Session', kind: 'session.turn-done', payload: JSON.stringify({ asks: true }) }), false);
  assert.equal(routineEvent({ source: 'Session', kind: 'session.turn-done' }), false);
});

test('quota left and the daily share spread over the days to the reset', () => {
  const window = { usedPercentage: 80, resetsAt: new Date('2026-12-06T03:00:00.000Z') };
  assert.equal(quotaLeft(window, NOW), 20);
  assert.equal(dailyShare(window, NOW), 6.7);
  assert.equal(quotaLeft({ usedPercentage: 80, resetsAt: new Date('2026-12-01T00:00:00.000Z') }, NOW), null, 'a reset window says nothing');
  assert.equal(quotaLeft(null, NOW), null);
});

test('only routine events wait, and only under 20% of the quota', () => {
  const low = { usedPercentage: 90, resetsAt: new Date('2026-12-06T03:00:00.000Z') };
  const high = { usedPercentage: 40, resetsAt: low.resetsAt };
  const routine = [{ source: 'Machine', kind: 'conductor.job-finished' }, { source: 'Session', kind: 'session.turn-done', payload: JSON.stringify({ asks: false }) }];
  assert.match(quotaHold(low, NOW, routine) ?? '', /10% of the weekly quota is left.*marked read and left to the reconciler and triage/);
  assert.equal(quotaHold(high, NOW, routine), null);
  assert.equal(quotaHold(null, NOW, routine), null, 'an unknown quota never holds');
  assert.equal(quotaHold(low, NOW, [...routine, { source: 'GitHub', kind: 'github.review' }]), null);
  assert.equal(quotaHold(low, NOW, [{ source: 'You', kind: 'you.message' }]), null);
  assert.equal(routineEvent({ source: 'Machine', kind: 'conductor.job-failed', payload: JSON.stringify({ level: 'need-you' }) }), false);
  assert.equal(quotaHold(low, NOW, []), null);
});

test('the new Duet toggles default on, shellOps off, and validate as booleans', () => {
  assert.deepEqual([DEFAULT_DUET_SETTINGS.stopOps, DEFAULT_DUET_SETTINGS.clearQaLabels, DEFAULT_DUET_SETTINGS.qaPriority, DEFAULT_DUET_SETTINGS.limitResume, DEFAULT_DUET_SETTINGS.quotaPlanner, DEFAULT_DUET_SETTINGS.shellOps], [true, true, true, true, true, false]);
  const base = { model: 'opus', effort: 'high', pushNotify: true, discordDm: true };
  assert.equal(validateDuetSettings({ ...base, shellOps: true }).shellOps, true);
  assert.equal(validateDuetSettings(base).shellOps, false);
  assert.equal(DEFAULT_DUET_SETTINGS.qaAutoHeal, true);
  assert.equal(validateDuetSettings({ ...base, qaAutoHeal: false }).qaAutoHeal, false);
  assert.equal(validateDuetSettings(base).qaAutoHeal, true);
  assert.throws(() => validateDuetSettings({ ...base, quotaPlanner: 'no' }), /quotaPlanner must be true or false/);
});
