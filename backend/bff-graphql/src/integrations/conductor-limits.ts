import { OrchestratorInputError } from './orchestrator';

export type MergeMethod = 'merge' | 'squash' | 'rebase';

export interface ConductorLimits {
  heavy: number;
  qaSandboxes: number;
  maxLoad: number;
  minFreeRamGb: number;
  askBeforeMerge: boolean;
  mergeMethod: MergeMethod;
  /** Heavy Duet sessions plus the developer's manual Review sessions that may run at once. */
  totalSlots: number;
  /** WIB hour the workspace shuts down; a QA run that cannot finish before it is not started. */
  workspaceOffHour: number;
  /** The longest a QA run is expected to take. */
  qaMaxMinutes: number;
}

export const LIMITS_KEY = 'conductorLimits';
export const DEFAULT_LIMITS: ConductorLimits = { heavy: 2, qaSandboxes: 1, maxLoad: 15, minFreeRamGb: 2, askBeforeMerge: true, mergeMethod: 'merge', totalSlots: 4, workspaceOffHour: 23, qaMaxMinutes: 60 };

const RANGES = {
  heavy: { min: 1, max: 6, integer: true },
  qaSandboxes: { min: 1, max: 4, integer: true },
  maxLoad: { min: 1, max: 200, integer: false },
  minFreeRamGb: { min: 0, max: 64, integer: false },
  totalSlots: { min: 1, max: 12, integer: true },
  workspaceOffHour: { min: 0, max: 23, integer: true },
  qaMaxMinutes: { min: 5, max: 600, integer: true },
} as const;
/** Fields Settings may leave out: the current value stays. */
const OPTIONAL = new Set<NumberField>(['totalSlots', 'workspaceOffHour', 'qaMaxMinutes']);
const METHODS = new Set<MergeMethod>(['merge', 'squash', 'rebase']);

type NumberField = keyof typeof RANGES;

const inRange = (field: NumberField, value: unknown): value is number => {
  const range = RANGES[field];
  return typeof value === 'number' && Number.isFinite(value) && value >= range.min && value <= range.max && (!range.integer || Number.isInteger(value));
};

/** The stored limits; a missing, unreadable or out-of-range field takes its default. */
export function readLimits(raw: string | null | undefined): ConductorLimits {
  let value: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(raw || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) value = parsed as Record<string, unknown>;
  } catch {
    value = {};
  }
  const pick = (field: NumberField) => (inRange(field, value[field]) ? value[field] as number : DEFAULT_LIMITS[field]);
  return {
    heavy: pick('heavy'),
    qaSandboxes: pick('qaSandboxes'),
    maxLoad: pick('maxLoad'),
    minFreeRamGb: pick('minFreeRamGb'),
    askBeforeMerge: typeof value.askBeforeMerge === 'boolean' ? value.askBeforeMerge : DEFAULT_LIMITS.askBeforeMerge,
    mergeMethod: METHODS.has(value.mergeMethod as MergeMethod) ? value.mergeMethod as MergeMethod : DEFAULT_LIMITS.mergeMethod,
    totalSlots: pick('totalSlots'),
    workspaceOffHour: pick('workspaceOffHour'),
    qaMaxMinutes: pick('qaMaxMinutes'),
  };
}

/** The limits a person sent from Settings; throws OrchestratorInputError naming the first field out of range. A left-out optional field keeps `current`. */
export function validateLimits(input: unknown, current: ConductorLimits = DEFAULT_LIMITS): ConductorLimits {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new OrchestratorInputError('Conductor limits are required');
  const value = input as Record<string, unknown>;
  for (const field of Object.keys(RANGES) as NumberField[]) {
    if (OPTIONAL.has(field) && value[field] == null) continue;
    if (!inRange(field, value[field])) {
      const range = RANGES[field];
      throw new OrchestratorInputError(`${field} must be ${range.integer ? 'a whole number ' : ''}from ${range.min} to ${range.max}`);
    }
  }
  if (typeof value.askBeforeMerge !== 'boolean') throw new OrchestratorInputError('askBeforeMerge must be true or false');
  if (value.mergeMethod != null && !METHODS.has(value.mergeMethod as MergeMethod)) throw new OrchestratorInputError('mergeMethod must be merge, squash or rebase');
  return {
    heavy: value.heavy as number,
    qaSandboxes: value.qaSandboxes as number,
    maxLoad: value.maxLoad as number,
    minFreeRamGb: value.minFreeRamGb as number,
    askBeforeMerge: value.askBeforeMerge,
    mergeMethod: (value.mergeMethod as MergeMethod | null | undefined) ?? DEFAULT_LIMITS.mergeMethod,
    totalSlots: (value.totalSlots as number | null | undefined) ?? current.totalSlots,
    workspaceOffHour: (value.workspaceOffHour as number | null | undefined) ?? current.workspaceOffHour,
    qaMaxMinutes: (value.qaMaxMinutes as number | null | undefined) ?? current.qaMaxMinutes,
  };
}

export const limitsText = (limits: ConductorLimits) =>
  `max ${limits.heavy} heavy · ${limits.qaSandboxes} QA ${limits.qaSandboxes === 1 ? 'sandbox' : 'sandboxes'} · start under load ${limits.maxLoad}`;
