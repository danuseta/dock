import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_DUET_SETTINGS, readDuetSettings, validateDuetSettings } from '../integrations/duet-settings';

test('start anyway is on by default, survives a save without it and can be turned off', () => {
  assert.equal(readDuetSettings(null).autoStartAnyway, true);
  assert.equal(readDuetSettings(JSON.stringify({ autoStartAnyway: false })).autoStartAnyway, false);
  const base = { ...DEFAULT_DUET_SETTINGS } as Record<string, unknown>;
  delete base.autoStartAnyway;
  assert.equal(validateDuetSettings(base).autoStartAnyway, true);
  assert.equal(validateDuetSettings({ ...base, autoStartAnyway: false }).autoStartAnyway, false);
  assert.throws(() => validateDuetSettings({ ...base, autoStartAnyway: 'yes' }), /autoStartAnyway must be true or false/);
});
