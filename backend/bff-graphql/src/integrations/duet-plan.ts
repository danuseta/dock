import type { PlanOp, PlanUpsertOp } from './duet-protocol';

export const WIB_OFFSET_MS = 7 * 3600 * 1000;
export const wibDay = (date: Date) => new Date(date.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
export const wibHour = (date: Date) => new Date(date.getTime() + WIB_OFFSET_MS).getUTCHours();

export interface PlanTicket {
  key: string;
  title: string;
  status: string | null;
  sprintState: string | null;
  acceptanceCriteria: string | null;
  /** "is blocked by" tickets not yet in UAT. */
  blockedBy: string[];
  contract: boolean;
}

export interface HeldTicket { key: string; reason: string }

const CLOSED = new Set(['done', 'readyforproduction', 'rfp', 'closed', 'cancelled', 'canceled']);
const flat = (status: string | null | undefined) => String(status ?? '').toLowerCase().replace(/[^a-z]/g, '');
export const isClosed = (status: string | null | undefined) => CLOSED.has(flat(status));
export const isUatBug = (status: string | null | undefined) => flat(status) === 'uatbugimprovement';
export const isPastDev = (status: string | null | undefined) => /uat|readyforprod|done|rfp|closed|merged/i.test(flat(status)) && !flat(status).startsWith('uatbug');
export const openBlockers = (keys: string[], statusOf: (key: string) => string | null | undefined) => keys.filter((key) => !isPastDev(statusOf(key)));

export function workableToday(tickets: PlanTicket[], waits: (key: string) => string | null = () => null): { workable: PlanTicket[]; held: HeldTicket[] } {
  const workable: PlanTicket[] = [];
  const held: HeldTicket[] = [];
  for (const ticket of tickets) {
    if (String(ticket.sprintState ?? '').toUpperCase() !== 'ACTIVE' || isClosed(ticket.status)) continue;
    const waitingQa = isPastDev(ticket.status);
    const reasons: string[] = [];
    if (ticket.blockedBy.length) reasons.push(ticket.blockedBy.map((key) => waits(key) ?? `waits ${key}`).join(', '));
    if (!waitingQa && !(ticket.acceptanceCriteria ?? '').trim()) reasons.push('AC missing');
    if (!waitingQa && !ticket.contract) reasons.push('no contract found');
    if (reasons.length) held.push({ key: ticket.key, reason: reasons.join('; ') });
    else if (!waitingQa) workable.push(ticket);
  }
  return { workable, held };
}

export interface ContractPages {
  page: (id: string) => Promise<{ id: string; title: string } | null>;
  search: (cql: string) => Promise<Array<{ id: string; title: string }>>;
}

export const isContractTitle = (title: string) => /contract|\brfc\b/i.test(title);
export const confluencePageIds = (text: string) => [...new Set([...text.matchAll(/(?:\/pages\/|pageId=)(\d+)/g)].map((match) => match[1]))];

export async function findContract(key: string, linkedText: string, pages: ContractPages): Promise<string | null> {
  for (const id of confluencePageIds(linkedText)) {
    const page = await pages.page(id).catch(() => null);
    if (page && isContractTitle(page.title)) return page.id;
  }
  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) return null;
  const found = await pages.search(`type = page AND text ~ "${key}" ORDER BY lastmodified DESC`);
  return found.find((page) => isContractTitle(page.title))?.id ?? null;
}

export async function ticketOrEpicContract(key: string, issue: (key: string) => Promise<{ id: string | null; parent: string | null }>): Promise<string | null> {
  const own = await issue(key);
  return own.id ?? (own.parent ? (await issue(own.parent)).id : null);
}

export interface MergePr { url: string; side: 'be' | 'fe' | null; number: number; checks: string; approved: boolean; merged: boolean }
export interface MergeTicket { ticketKey: string; prs: MergePr[]; blocks: number }
export interface MergeStep { ticketKey: string; order: number; total: number; mergeText: string; ready: boolean }

const sideRank = (side: MergePr['side']) => (side === 'be' ? 0 : side === 'fe' ? 1 : 2);
const label = (pr: MergePr) => `${pr.side ? pr.side.toUpperCase() : '?'} #${pr.number}`;
const ready = (pr: MergePr) => pr.checks === 'passing' && pr.approved;

export function mergeOrder(tickets: MergeTicket[]): MergeStep[] {
  const open = tickets.map((ticket) => ({ ...ticket, prs: ticket.prs.filter((pr) => !pr.merged) })).filter((ticket) => ticket.prs.length);
  const rank = (ticket: MergeTicket) => Math.min(...ticket.prs.map((pr) => sideRank(pr.side)));
  const sorted = [...open].sort((a, b) =>
    rank(a) - rank(b)
    || b.blocks - a.blocks
    || Number(b.prs.every(ready)) - Number(a.prs.every(ready))
    || a.ticketKey.localeCompare(b.ticketKey));
  return sorted.map((ticket, index) => {
    const prs = [...ticket.prs].sort((a, b) => sideRank(a.side) - sideRank(b.side) || a.number - b.number);
    return {
      ticketKey: ticket.ticketKey,
      order: index + 1,
      total: sorted.length,
      mergeText: `merge ${index + 1}/${sorted.length}: ${prs.map(label).join(' then ')}`,
      ready: prs.every(ready),
    };
  });
}

export interface BugTicket { key: string; why: string; kind: 'Fix UAT' | 'Fix'; signal: string }
export interface QaLite { runId: string; verdict: string | null; state: string; smoke: boolean; failed: number; partial?: boolean }

export function buggedTickets(tickets: Array<{ key: string; status: string | null }>, qa: Record<string, QaLite | null>, impactHits: Array<{ key: string; by: string }> = [], qaComments: Array<{ key: string; id: string }> = []): BugTicket[] {
  const out = new Map<string, BugTicket>();
  for (const ticket of tickets) {
    if (isUatBug(ticket.status)) out.set(ticket.key, { key: ticket.key, why: 'Jira UAT BUG / Improvement', kind: 'Fix UAT', signal: `uat-bug:${ticket.key}` });
  }
  for (const comment of qaComments) {
    if (!out.has(comment.key)) out.set(comment.key, { key: comment.key, why: 'QA comment on Jira', kind: 'Fix UAT', signal: `qa-comment:${comment.id}` });
  }
  for (const [key, run] of Object.entries(qa)) {
    if (!run || run.smoke || run.partial || run.state !== 'done' || out.has(key)) continue;
    if (run.verdict === 'REVISION') out.set(key, { key, why: `local QA run ${run.runId} is REVISION (${run.failed} failed)`, kind: 'Fix', signal: `qa:${run.runId}` });
  }
  for (const hit of impactHits) {
    if (!out.has(hit.key)) out.set(hit.key, { key: hit.key, why: `impact check: ${hit.by} touches its files`, kind: 'Fix', signal: `impact:${hit.by}:${hit.key}` });
  }
  return [...out.values()];
}

export function staleRun(run: { runId: string; startedAt: string | null }, key: string, lastMerge: Date | null, gap: string | null): string | null {
  const started = Date.parse(run.startedAt ?? '');
  if (lastMerge && Number.isFinite(started) && started <= lastMerge.getTime()) return `run ${run.runId} started before the latest merge of ${key} (${lastMerge.toISOString()})`;
  return gap;
}

export function approvalsLine(prs: Array<{ side: string | null; number: number; have: number; needed: number }>): string {
  const sides = prs.map((pr) => pr.side);
  return prs.map((pr) => `${(pr.side ?? 'PR').toUpperCase()}${sides.filter((side) => side === pr.side).length > 1 ? ` #${pr.number}` : ''} ${pr.have}/${pr.needed}`).join(', ');
}

export function bugLine(bug: BugTicket, triage: { cause: string; evidence: string } | null, commentFile: string | null): string {
  const verdict = triage ? `; triage: ${triage.cause} (${triage.evidence.slice(0, 200)})` : '';
  return `${bug.key}: ${bug.why}${verdict}${commentFile ? `; QA comment text: ${commentFile}` : ''}`;
}

export interface PlanRow {
  id: string;
  position: number;
  kind: string;
  ticketKey: string | null;
  title: string;
  why: string;
  after: string | null;
  weight: string;
  state: string;
  locked: boolean;
  gate: string | null;
  mergeOrder: number | null;
  mergeText: string | null;
  removed: boolean;
  updatedBy: string;
  session?: string | null;
  sessionId?: string | null;
}

export interface PlanApplied { items: PlanRow[]; refused: string[]; changed: string[] }

const live = (items: PlanRow[]) => items.filter((item) => !item.removed).sort((a, b) => a.position - b.position);

function renumber(items: PlanRow[]): PlanRow[] {
  const shown = live(items);
  const positions = new Map(shown.map((item, index) => [item.id, index]));
  return items.map((item) => (positions.has(item.id) ? { ...item, position: positions.get(item.id)! } : item));
}

export function reorder(items: PlanRow[], ids: string[]): { items: PlanRow[]; refused: string | null } {
  const shown = live(items);
  const byId = new Map(shown.map((item) => [item.id, item]));
  const lockedMoved = ids.filter((id) => byId.get(id)?.locked);
  const free = shown.filter((item) => !item.locked);
  const wanted = ids.map((id) => byId.get(id)).filter((item): item is PlanRow => !!item && !item.locked);
  const rest = free.filter((item) => !wanted.includes(item));
  const queue = [...wanted, ...rest];
  const placed = shown.map((item) => (item.locked ? item : queue.shift()!));
  const positions = new Map(placed.map((item, index) => [item.id, index]));
  return {
    items: items.map((item) => (positions.has(item.id) ? { ...item, position: positions.get(item.id)! } : item)),
    refused: lockedMoved.length ? `locked items keep their place: ${lockedMoved.join(', ')}` : null,
  };
}

export function moveItem(items: PlanRow[], id: string, toIndex: number): PlanRow[] {
  const shown = live(items);
  const from = shown.findIndex((item) => item.id === id);
  if (from < 0) throw new Error('Unknown plan item');
  if (shown[from].locked) throw new Error('A locked item keeps its place');
  const to = Math.max(0, Math.min(shown.length - 1, Math.trunc(toIndex)));
  const [low, high] = from < to ? [from, to] : [to, from];
  if (shown.slice(low, high + 1).some((item) => item.id !== id && item.locked)) throw new Error('The move crosses a locked item');
  const moved = [...shown];
  const [item] = moved.splice(from, 1);
  moved.splice(to, 0, item);
  const positions = new Map(moved.map((row, index) => [row.id, index]));
  return items.map((row) => (positions.has(row.id) ? { ...row, position: positions.get(row.id)!, ...(row.id === id ? { updatedBy: 'developer' } : {}) } : row));
}

export function applyPlanOps(items: PlanRow[], ops: PlanOp[], by: 'duet' | 'developer', newId: () => string): PlanApplied {
  let rows = items.map((item) => ({ ...item }));
  const refused: string[] = [];
  const changed: string[] = [];
  for (const op of ops) {
    if (op.op === 'order') {
      const result = reorder(rows, op.ids);
      rows = result.items;
      if (result.refused) refused.push(result.refused);
      changed.push('order');
      continue;
    }
    if (op.op === 'remove') {
      const target = rows.find((item) => item.id === op.id && !item.removed);
      if (!target) { refused.push(`remove ${op.id}: no such item`); continue; }
      if (target.locked && by === 'duet') { refused.push(`remove ${op.id}: the item is locked`); continue; }
      rows = renumber(rows.map((item) => (item.id === op.id ? { ...item, removed: true, updatedBy: by } : item)));
      changed.push(`removed ${target.title}`);
      continue;
    }
    rows = upsert(rows, op, by, newId, refused, changed);
  }
  return { items: rows, refused, changed };
}

function upsert(rows: PlanRow[], op: PlanUpsertOp, by: 'duet' | 'developer', newId: () => string, refused: string[], changed: string[]): PlanRow[] {
  const target = rows.find((item) => !item.removed && (op.id ? item.id === op.id : !!op.ticketKey && item.ticketKey === op.ticketKey && item.kind === op.kind));
  if (target?.locked && by === 'duet') {
    refused.push(`upsert ${target.title}: the item is locked`);
    return rows;
  }
  const fields = {
    kind: op.kind, ticketKey: op.ticketKey, title: op.title, why: op.why, weight: op.weight, state: op.state,
    after: op.after, gate: op.gate, mergeOrder: op.mergeOrder, mergeText: op.mergeText, updatedBy: by,
  };
  if (target) {
    changed.push(`updated ${op.title}`);
    return rows.map((item) => (item.id === target.id ? { ...item, ...fields } : item));
  }
  changed.push(`added ${op.title}`);
  const position = live(rows).length;
  return [...rows, { id: newId(), position, locked: false, removed: false, ...fields }];
}

export type Bucket = 'done' | 'running' | 'todo' | 'waiting';
/** One sprint ticket of the developer: `waitsOn` holds the open blocker tickets and their open PRs, `since` when the wait was first seen. */
export interface BoardTicket {
  key: string;
  title: string;
  status: string | null;
  labels: string[];
  waitsOn: string[];
  /** Blocker tickets among `waitsOn`, for matching merge and status events. */
  waitKeys: string[];
  /** Blocker tickets of a teammate (not the developer's own). */
  teammate: boolean;
  since: string | null;
  /** Open own PRs waiting for approval, and since when DOCK saw them waiting. */
  reviewWait: { prs: string[]; since: string | null } | null;
  mergeReady?: string[] | null;
}
export interface BoardRow { key: string; title: string; status: string | null; bucket: Bucket; next: string; waitsOn: string[]; urut: number | null }
export interface Progress { total: number; done: number; running: number; todo: number; waiting: number; percent: number; tickets: BoardRow[] }

const DONE_STATUSES = new Set(['uatcheck', 'uattested', 'readyforproduction', 'rfp', 'done', 'closed', 'cancelled', 'canceled']);
const TODO_STATUSES = new Set(['todo', 'open', 'backlog', 'selectedfordevelopment', 'new']);
export const QA_WAIT_DEPENDENCY = 'QA-WAIT-DEPENDENCY';
export const QA_ESCALATED = 'QA-ESCALATED';
export const QA_DONE_PASSED = 'QA-DONE-PASSED';
export const isDoneStatus = (status: string | null | undefined) => DONE_STATUSES.has(flat(status));
export const isTodoStatus = (status: string | null | undefined) => TODO_STATUSES.has(flat(status));
export const isUatCheck = (status: string | null | undefined) => flat(status) === 'uatcheck';
export const isUatTested = (status: string | null | undefined) => flat(status) === 'uattested';
/** UAT TESTED with the UAT QA's own QA-DONE-PASSED label (UAT CHECK moves strip every QA-* label, so no label is no verdict). */
export const uatPassed = (ticket: { status: string | null; labels: string[] }) => isUatTested(ticket.status) && ticket.labels.includes(QA_DONE_PASSED);

export function bucketOf(ticket: Pick<BoardTicket, 'status' | 'waitsOn'>): Bucket {
  if (isDoneStatus(ticket.status)) return 'done';
  if (ticket.waitsOn.length) return 'waiting';
  return isTodoStatus(ticket.status) ? 'todo' : 'running';
}

function nextStep(ticket: BoardTicket, bucket: Bucket): string {
  const status = flat(ticket.status);
  if (bucket === 'waiting') return `nunggu ${ticket.waitsOn.join(', ')}`;
  if (bucket === 'todo') return 'build, antre sesuai urutan dependensi';
  if (bucket === 'done') {
    if (status === 'uattested') return uatPassed(ticket) ? 'pindah RFP lewat status gate' : 'tunggu hasil QA UAT';
    if (status === 'uatcheck') return ticket.labels.includes(QA_ESCALATED) ? 'buktikan TC escalated' : ticket.labels.includes(QA_WAIT_DEPENDENCY) ? 'tetap di UAT CHECK, dorong dependensinya' : 'tunggu QA UAT';
    return 'selesai';
  }
  if (isUatBug(ticket.status)) return 'triase lalu fix';
  if (status === 'uatmerged') return 'QA lokal, lalu UAT CHECK';
  if (ticket.reviewWait?.prs.length) return 'tunggu approve + CI, merge lewat gate';
  return 'build jalan';
}

export const urutOf = (labels: string[]): number | null => {
  const numbers = labels.map((label) => /^urut-(\d+)$/i.exec(label)?.[1]).filter((value): value is string => !!value).map(Number);
  return numbers.length ? Math.min(...numbers) : null;
};
const byUrut = (a: { key: string; urut: number | null }, b: { key: string; urut: number | null }) =>
  (a.urut ?? Infinity) - (b.urut ?? Infinity) || a.key.localeCompare(b.key, undefined, { numeric: true });

/** Every sprint ticket gets a row with its bucket, next step and what it waits on, in the urut-NN order of its Jira labels; done means UAT CHECK or later. */
export function progressOf(board: BoardTicket[]): Progress {
  const tickets = board.map((ticket) => {
    const bucket = bucketOf(ticket);
    return { key: ticket.key, title: ticket.title, status: ticket.status, bucket, next: nextStep(ticket, bucket), waitsOn: ticket.waitsOn, urut: urutOf(ticket.labels) };
  }).sort(byUrut);
  const count = (bucket: Bucket) => tickets.filter((row) => row.bucket === bucket).length;
  const done = count('done');
  return { total: tickets.length, done, running: count('running'), todo: count('todo'), waiting: count('waiting'), percent: tickets.length ? Math.round((done / tickets.length) * 100) : 0, tickets };
}

/** To Do tickets with nothing to wait on, in the urut-NN order of their Jira labels; without one, those that unblock more of the developer's tickets first. */
export function buildOrder(board: BoardTicket[]): string[] {
  const blocks = (key: string) => board.filter((other) => other.waitKeys.includes(key)).length;
  return board.filter((ticket) => bucketOf(ticket) === 'todo').map((ticket) => ({ key: ticket.key, urut: urutOf(ticket.labels) }))
    .sort((a, b) => (a.urut ?? Infinity) - (b.urut ?? Infinity) || blocks(b.key) - blocks(a.key) || a.key.localeCompare(b.key, undefined, { numeric: true }))
    .map((ticket) => ticket.key);
}

export const DAY_MS = 24 * 3600_000;
export const LATE_WAIT_MS = 2 * DAY_MS;
export const daysSince = (since: string | null, now: Date) => {
  const at = Date.parse(since ?? '');
  return Number.isFinite(at) ? Math.floor((now.getTime() - at) / DAY_MS) : 0;
};

/** A wait on a teammate is late after two days, or once the sprint deadline is less than a day away. */
export function lateWaits(board: BoardTicket[], now: Date, deadline: string | null): Array<{ key: string; waitsOn: string[]; days: number; why: string }> {
  const end = Date.parse(deadline ?? '');
  const close = Number.isFinite(end) && end - now.getTime() < DAY_MS;
  return board.filter((ticket) => ticket.teammate && ticket.waitsOn.length && !isDoneStatus(ticket.status)).flatMap((ticket) => {
    const days = daysSince(ticket.since, now);
    const old = Date.parse(ticket.since ?? '') <= now.getTime() - LATE_WAIT_MS;
    if (!old && !close) return [];
    return [{ key: ticket.key, waitsOn: ticket.waitsOn, days, why: old ? `sudah ${days} hari` : 'deadline sprint kurang dari sehari' }];
  });
}

export const MIN_TOUCH_FILES = 5;

export type RevisionCause = 'code-bug' | 'spec-wrong' | 'environment' | 'stale' | 'unknown';
export interface RevisionEvidence {
  /** Local QA run counts and the failed or blocked TCs with their AC numbers and notes. */
  run?: { runId: string; failed: number; blocked: number; tcs: Array<{ id: string; state: string; ac: number[]; note: string | null }> } | null;
  /** AC numbers the ticket has. */
  acCount?: number | null;
  /** The UAT QA comment text. */
  comment?: string | null;
  error?: string | null;
  stale?: string | null;
  logSignals?: string[];
  flaky?: string[];
  touch?: { files: number; hits: Record<string, number> } | null;
}
export interface Triage { cause: RevisionCause; evidence: string; reasons?: string[] }

export const QA_RESULT_START = /^\W{0,8}(@\S+\s+)?Hasil QA\b/i;

export const isQaResultComment = (comment: { text: string; authorId?: string | null }, ownAccountId: string | null): boolean => QA_RESULT_START.test(comment.text.trim()) && !(ownAccountId && comment.authorId === ownAccountId);

const ENV_TEXT = /ECONNREFUSED|ETIMEDOUT|timed? ?out|executor|\b50[234]\b|network|not reachable|unreachable|workspace (was )?(down|off|mati)|server (down|mati)|login gagal karena env|environment|lingkungan|infra|ERR_CONNECTION|net::ERR_|vite[^\n]{0,40}(exited|crashed|died|not running|stopped)|dev server (exited|crashed|died|down|not running|stopped)/i;

/** Sorts a REVISION into a code bug, a wrong spec or the environment, quoting the evidence; only a code bug opens a fix session. */
export function classifyRevision(input: RevisionEvidence): Triage {
  const triage = classify(input);
  return { ...triage, reasons: triage.reasons ?? [triage.evidence] };
}

function classify(input: RevisionEvidence): Triage {
  if (input.stale) return { cause: 'stale', evidence: `${input.stale}; rerun QA on current develop`, reasons: [input.stale, 'the run did not test the latest merge'] };
  if (input.error) return { cause: 'environment', evidence: `run ${input.run?.runId ?? ''} infrastructure error: ${input.error.slice(0, 160)}`, reasons: [`the run ended with an infrastructure error: ${input.error.slice(0, 160)}`] };
  if (input.comment !== undefined && input.comment !== null) {
    const text = input.comment.replace(/\s+/g, ' ').trim();
    if (text && !QA_RESULT_START.test(text)) return { cause: 'unknown', evidence: 'the comment is not a QA result' };
    if (ENV_TEXT.test(text)) return { cause: 'environment', evidence: `QA comment: "${text.slice(0, 160)}"` };
    return text ? { cause: 'code-bug', evidence: `QA comment: "${text.slice(0, 160)}"` } : { cause: 'unknown', evidence: 'the QA comment has no text' };
  }
  const run = input.run;
  if (!run) return { cause: 'unknown', evidence: 'no QA run or QA comment to read' };
  const bad = run.tcs.filter((tc) => tc.state === 'failed' || tc.state === 'blocked');
  const failed = bad.filter((tc) => tc.state === 'failed');
  const where = `run ${run.runId}`;
  const quarantined = failed.length ? failed.filter((tc) => input.flaky?.includes(tc.id)) : [];
  if (failed.length && quarantined.length === failed.length) return { cause: 'environment', evidence: `${where}: flaky, quarantined: ${quarantined.map((tc) => tc.id).join(', ')}`, reasons: [`every failed TC is flaky: ${quarantined.map((tc) => tc.id).join(', ')}`, 'one proof rerun decides it'] };
  if (run.failed === 0 && run.blocked > 0) return { cause: 'environment', evidence: `${where}: 0 failed, ${run.blocked} blocked (${bad.map((tc) => `${tc.id}${tc.note ? `: ${tc.note.slice(0, 60)}` : ''}`).join('; ').slice(0, 200)})` };
  if (failed.length && failed.every((tc) => ENV_TEXT.test(tc.note ?? ''))) return { cause: 'environment', evidence: `${where}: ${failed.map((tc) => `${tc.id}: ${(tc.note ?? '').slice(0, 60)}`).join('; ').slice(0, 200)}` };
  const signals = input.logSignals ?? [];
  if (failed.length && signals.length) return { cause: 'environment', evidence: `${where}: log shows ${signals[0]}`.slice(0, 220), reasons: [`the run log has infrastructure lines: ${signals.join(' | ')}`.slice(0, 300)] };
  const acCount = input.acCount ?? null;
  const outside = failed.filter((tc) => !tc.ac.length || (acCount !== null && tc.ac.every((n) => n < 1 || n > acCount)));
  if (failed.length && outside.length === failed.length) return { cause: 'spec-wrong', evidence: `${where}: ${outside.map((tc) => tc.id).join(', ')} test${outside.length === 1 ? 's' : ''} no AC of the ticket${acCount !== null ? ` (AC-1..AC-${acCount})` : ''}` };
  const hits = input.touch?.hits ?? {};
  const untouched = failed.filter((tc) => hits[tc.id] === 0);
  if (input.touch && input.touch.files >= MIN_TOUCH_FILES && failed.length && untouched.length === failed.length) return { cause: 'spec-wrong', evidence: `${where}: ${untouched.map((tc) => tc.id).join(', ')} touch none of the ${input.touch.files} files the pull requests changed`, reasons: [`no word of ${untouched.map((tc) => tc.id).join(', ')} matches a changed file (${input.touch.files} files)`] };
  if (failed.length) {
    const inside = failed.filter((tc) => !outside.includes(tc));
    return { cause: 'code-bug', evidence: `${where}: ${inside.map((tc) => `${tc.id} (AC-${tc.ac.join('/AC-')})${tc.note ? ` ${tc.note.slice(0, 60)}` : ''}`).join('; ').slice(0, 220)}`, reasons: [`${inside.length} failed TC${inside.length === 1 ? ' maps' : 's map'} to AC of the ticket`, ...(input.touch && failed.some((tc) => (hits[tc.id] ?? 0) > 0) ? ['a failed TC touches a changed file'] : []), ...(input.logSignals ? ['no infrastructure line in the run log'] : []), ...(input.flaky ? [failed.some((tc) => input.flaky?.includes(tc.id)) ? `not every failed TC is flaky (${failed.filter((tc) => input.flaky?.includes(tc.id)).map((tc) => tc.id).join(', ')} is)` : 'no failed TC is flaky'] : [])] };
  }
  return { cause: 'unknown', evidence: `${where}: ${run.failed} failed but no failed TC in the run summary` };
}

export function moveUp(items: PlanRow[], id: string): PlanRow[] {
  const free = live(items).filter((item) => !item.locked);
  if (!free.some((item) => item.id === id)) return items;
  return reorder(items, [id, ...free.filter((item) => item.id !== id).map((item) => item.id)]).items;
}
