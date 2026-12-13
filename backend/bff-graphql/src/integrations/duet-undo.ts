import { STATUS_TARGETS, type StatusTarget } from './duet-protocol';

const QA_LABEL = /^QA-[A-Z0-9-]{1,40}$/;

export const UNDO_MAX_AGE_MS = 24 * 3600_000;

export type UndoSpec =
  | { kind: 'cancel'; jobId: string }
  | { kind: 'status'; ticketKey: string; target: StatusTarget; from: StatusTarget }
  | { kind: 'labels'; ticketKey: string; add: string[] }
  | { kind: 'policy'; id: string };

export function readUndo(raw: string | null | undefined): UndoSpec | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const spec = value as Record<string, unknown>;
  if (spec.kind === 'cancel' && typeof spec.jobId === 'string' && spec.jobId) return { kind: 'cancel', jobId: spec.jobId };
  if (spec.kind === 'policy' && typeof spec.id === 'string' && spec.id) return { kind: 'policy', id: spec.id };
  if (spec.kind === 'status' && typeof spec.ticketKey === 'string') {
    const target = STATUS_TARGETS.find((item) => item === spec.target);
    const from = STATUS_TARGETS.find((item) => item === spec.from);
    return target && from ? { kind: 'status', ticketKey: spec.ticketKey, target, from } : null;
  }
  if (spec.kind === 'labels' && typeof spec.ticketKey === 'string' && Array.isArray(spec.add)) {
    const add = spec.add.filter((item): item is string => typeof item === 'string' && QA_LABEL.test(item));
    return add.length ? { kind: 'labels', ticketKey: spec.ticketKey, add } : null;
  }
  return null;
}

export const statusUndo = (ticketKey: string, before: string | null, from: StatusTarget): UndoSpec | null => {
  const target = STATUS_TARGETS.find((item) => item.toLowerCase() === (before ?? '').trim().toLowerCase());
  return target ? { kind: 'status', ticketKey, target, from } : null;
};

export function undoRefusal(row: { undo: string | null; undoneAt: Date | null; at: Date }, now: Date): string | null {
  if (row.undoneAt) return 'This action was already undone';
  if (!readUndo(row.undo)) return 'This action cannot be undone';
  if (now.getTime() - row.at.getTime() > UNDO_MAX_AGE_MS) return 'This action is older than 24 hours';
  return null;
}
