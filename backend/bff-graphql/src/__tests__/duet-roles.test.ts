import assert from 'node:assert/strict';
import test from 'node:test';
import { operatorOnly, plannerModel } from '../integrations/duet-roles';
import { DEFAULT_DUET_SETTINGS, readDuetSettings, validateDuetSettings } from '../integrations/duet-settings';

const routine = [{ source: 'Machine', kind: 'conductor.job-finished', payload: JSON.stringify({ state: 'done' }) }, { source: 'Session', kind: 'session.turn-done', payload: JSON.stringify({ asks: false }) }];
const loud = { source: 'GitHub', kind: 'github.ci' };

test('routine events stay with the operator when the role split is on', () => {
  assert.equal(operatorOnly(routine, { roleSplit: true }), true);
  assert.equal(operatorOnly([...routine, loud], { roleSplit: true }), false);
  assert.equal(operatorOnly(routine, { roleSplit: false }), false);
  assert.equal(operatorOnly([], { roleSplit: true }), false);
  assert.equal(operatorOnly([{ source: 'Machine', kind: 'conductor.job-finished', payload: JSON.stringify({ state: 'failed' }) }], { roleSplit: true }), false);
});

test('the planner model follows the model setting unless one is chosen', () => {
  assert.equal(plannerModel({ model: 'opus', plannerModel: 'default' }), 'opus');
  assert.equal(plannerModel({ model: 'opus', plannerModel: 'sonnet' }), 'sonnet');
});

test('role settings default to a split, the current model and rule cross-checks', () => {
  assert.equal(DEFAULT_DUET_SETTINGS.roleSplit, true);
  assert.equal(DEFAULT_DUET_SETTINGS.plannerModel, 'default');
  assert.equal(DEFAULT_DUET_SETTINGS.crossCheck, 'rules');
  assert.equal(readDuetSettings('{"crossCheck":"model","plannerModel":"gpt"}').crossCheck, 'rules');
  assert.equal(readDuetSettings('{"crossCheck":"off","plannerModel":"haiku","roleSplit":false}').roleSplit, false);
});

test('role settings validate', () => {
  const base = { model: 'opus', effort: 'high', pushNotify: true, discordDm: true };
  assert.deepEqual([validateDuetSettings({ ...base }).roleSplit, validateDuetSettings({ ...base }).crossCheck], [true, 'rules']);
  assert.equal(validateDuetSettings({ ...base, crossCheck: 'off', plannerModel: 'sonnet', roleSplit: false }).crossCheck, 'off');
  assert.throws(() => validateDuetSettings({ ...base, crossCheck: 'model' }), /crossCheck must be one of/);
  assert.throws(() => validateDuetSettings({ ...base, plannerModel: 'gpt' }), /plannerModel must be one of/);
  assert.throws(() => validateDuetSettings({ ...base, roleSplit: 'yes' }), /roleSplit must be true or false/);
});
