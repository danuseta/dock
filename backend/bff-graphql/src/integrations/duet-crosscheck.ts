import type { ToolFetch } from './duet-critic';

export type CrossOp =
  | { type: 'merge'; ticketKey: string; prs: string[]; overrideSha?: string }
  | { type: 'status'; ticketKey: string; target: string; uatPassed?: boolean };

export interface CrossVerdict { ok: boolean; reason: string | null }

const pass: CrossVerdict = { ok: true, reason: null };
const hold = (reason: string): CrossVerdict => ({ ok: false, reason });
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});
const normalUrl = (value: unknown) => String(value ?? '').trim().toLowerCase().replace(/\/+$/, '').replace(/\.git$/, '');
const label = (row: Record<string, unknown>) => `${String(row.side ?? 'PR').toUpperCase()} #${String(row.number)}`;

async function mergeCheck(op: Extract<CrossOp, { type: 'merge' }>, fetch: ToolFetch): Promise<CrossVerdict> {
  const value = await fetch('dock_pr', { ticketKey: op.ticketKey });
  if (!Array.isArray(value)) return pass;
  const rows = value.map(record);
  const wanted = op.prs.map(normalUrl);
  for (const row of rows.filter((item) => wanted.includes(normalUrl(item.url)))) {
    if (row.state === 'merged') continue;
    if (row.state === 'closed') return hold(`${label(row)} is ${String(row.state)} now`);
    if (row.ci !== 'passing') return hold(`CI on ${label(row)} is ${String(row.ci)} now, not passing`);
    if (row.mergeable === false) return hold(`${label(row)} has a conflict now`);
    if (op.overrideSha) {
      if (typeof row.headSha === 'string' && row.headSha.toLowerCase() !== op.overrideSha.toLowerCase()) return hold(`${label(row)} has a new head commit since the override was approved`);
    } else if (row.approved !== true) return hold(`approvals on ${label(row)} are ${String(row.approvals ?? 'incomplete')} now`);
  }
  return pass;
}

async function rfpCheck(op: Extract<CrossOp, { type: 'status' }>, fetch: ToolFetch): Promise<CrossVerdict> {
  if (op.uatPassed) return pass;
  const raw = await fetch('dock_qa_run', { ticketKey: op.ticketKey });
  if (raw === null || raw === undefined) return pass;
  const run = record(raw);
  if (!run.runId) return hold('there is no local QA run');
  if (run.verdict !== 'LOLOS' || run.state !== 'done') return hold(`the newest QA run ${String(run.runId)} is ${String(run.state)} with verdict ${String(run.verdict ?? 'none')}, not a finished LOLOS`);
  const merged = Date.parse(String(run.lastMergeAt ?? ''));
  const started = Date.parse(String(run.startedAt ?? ''));
  if (Number.isFinite(merged) && Number.isFinite(started) && started < merged) return hold(`the LOLOS run ${String(run.runId)} started before the last merge`);
  if (record(await fetch('dock_deploy', { ticketKey: op.ticketKey })).ready === false) return hold('the merge is not deployed yet');
  return pass;
}

export async function crossCheck(mode: string | undefined, op: CrossOp, fetch: ToolFetch): Promise<CrossVerdict> {
  if (mode !== 'rules') return pass;
  if (op.type === 'merge') return mergeCheck(op, fetch);
  return /^ready for production$/i.test(op.target.trim()) ? rfpCheck(op, fetch) : pass;
}
