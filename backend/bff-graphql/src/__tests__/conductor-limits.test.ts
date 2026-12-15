import assert from 'node:assert';
import test from 'node:test';
import { DEFAULT_LIMITS, limitsText, readLimits, validateLimits } from '../integrations/conductor-limits';
import { OrchestratorInputError } from '../integrations/orchestrator';

test('stored limits fall back to the defaults field by field', () => {
  assert.deepStrictEqual(readLimits(null), DEFAULT_LIMITS);
  assert.deepStrictEqual(readLimits('not json'), DEFAULT_LIMITS);
  assert.deepStrictEqual(readLimits(JSON.stringify({ heavy: 3, qaSandboxes: 9, maxLoad: 'x', mergeMethod: 'squash', askBeforeMerge: false })), {
    ...DEFAULT_LIMITS, heavy: 3, mergeMethod: 'squash', askBeforeMerge: false,
  });
});

test('limits from Settings are checked against their ranges', () => {
  const ok = { heavy: 2, qaSandboxes: 2, maxLoad: 15, minFreeRamGb: 10, askBeforeMerge: true };
  assert.deepStrictEqual(validateLimits(ok), { ...ok, mergeMethod: 'merge', totalSlots: 4, workspaceOffHour: 23, qaMaxMinutes: 60 }, 'left-out slot and night fields take the defaults');
  assert.strictEqual(validateLimits(ok, { ...DEFAULT_LIMITS, totalSlots: 6 }).totalSlots, 6, 'or the current value');
  assert.strictEqual(validateLimits({ ...ok, totalSlots: 3, workspaceOffHour: 22, qaMaxMinutes: 90 }).workspaceOffHour, 22);
  assert.throws(() => validateLimits({ ...ok, totalSlots: 0 }), /totalSlots/);
  assert.throws(() => validateLimits({ ...ok, workspaceOffHour: 24 }), /workspaceOffHour/);
  assert.throws(() => validateLimits({ ...ok, heavy: 7 }), (error: unknown) => error instanceof OrchestratorInputError && /heavy must be a whole number from 1 to 6/.test(error.message));
  assert.throws(() => validateLimits({ ...ok, heavy: 1.5 }), OrchestratorInputError);
  assert.throws(() => validateLimits({ ...ok, qaSandboxes: 5 }), /qaSandboxes/);
  assert.throws(() => validateLimits({ ...ok, maxLoad: 0 }), /maxLoad/);
  assert.throws(() => validateLimits({ ...ok, minFreeRamGb: 65 }), /minFreeRamGb/);
  assert.throws(() => validateLimits({ ...ok, mergeMethod: 'octopus' }), /mergeMethod/);
  assert.throws(() => validateLimits(null), OrchestratorInputError);
});

test('the limits read as one line', () => {
  assert.strictEqual(limitsText(DEFAULT_LIMITS), 'max 2 heavy · 1 QA sandbox · start under load 15', 'one QA sandbox until the kit honours QA_SANDBOX_SLOT');
  assert.strictEqual(limitsText({ ...DEFAULT_LIMITS, qaSandboxes: 2 }), 'max 2 heavy · 2 QA sandboxes · start under load 15');
  assert.strictEqual(validateLimits({ heavy: 2, qaSandboxes: 4, maxLoad: 15, minFreeRamGb: 10, askBeforeMerge: true }).qaSandboxes, 4);
});
