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
export interface QaLite { runId: string; verdict: string | null; state: string; smoke: boolean; failed: number }

export function buggedTickets(tickets: Array<{ key: string; status: string | null }>, qa: Record<string, QaLite | null>, impactHits: Array<{ key: string; by: string }> = [], qaComments: Array<{ key: string; id: string }> = []): BugTicket[] {
  const out = new Map<string, BugTicket>();
  for (const ticket of tickets) {
    if (isUatBug(ticket.status)) out.set(ticket.key, { key: ticket.key, why: 'Jira UAT BUG / Improvement', kind: 'Fix UAT', signal: `uat-bug:${ticket.key}` });
  }
  for (const comment of qaComments) {
    if (!out.has(comment.key)) out.set(comment.key, { key: comment.key, why: 'QA comment on Jira', kind: 'Fix UAT', signal: `qa-comment:${comment.id}` });
  }
  for (const [key, run] of Object.entries(qa)) {
    if (!run || run.smoke || run.state !== 'done' || out.has(key)) continue;
    if (run.verdict === 'REVISION') out.set(key, { key, why: `local QA run ${run.runId} is REVISION (${run.failed} failed)`, kind: 'Fix', signal: `qa:${run.runId}` });
  }
  for (const hit of impactHits) {
    if (!out.has(hit.key)) out.set(hit.key, { key: hit.key, why: `impact check: ${hit.by} touches its files`, kind: 'Fix', signal: `impact:${hit.by}:${hit.key}` });
  }
  return [...out.values()];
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

export function moveUp(items: PlanRow[], id: string): PlanRow[] {
  const free = live(items).filter((item) => !item.locked);
  if (!free.some((item) => item.id === id)) return items;
  return reorder(items, [id, ...free.filter((item) => item.id !== id).map((item) => item.id)]).items;
}
