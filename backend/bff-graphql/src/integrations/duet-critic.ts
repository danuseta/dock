import { lastDuetBlock, parseClaims, type ClaimTool, type DuetClaim } from './duet-protocol';

export type ToolFetch = (tool: ClaimTool, args: Record<string, string>) => Promise<unknown>;
export type ClaimVerdict = 'ok' | 'corrected' | 'unconfirmed' | 'unchecked';
export interface ClaimResult { text: string; ticketKey: string | null; evidenceRef: string | null; verdict: ClaimVerdict; fact: string | null }
type Check = { status: 'match' } | { status: 'mismatch'; fact: string } | { status: 'unknown' };

export const UNCONFIRMED = '(belum terkonfirmasi)';
const TICKET = /\b[A-Z][A-Z0-9_]{0,19}-\d{1,9}\b/;
const WORKTREE = /\bwt-(\d+)/i;
const PREFIXED_WORKTREE = /\b([A-Z][A-Z0-9_]{0,19})[-_ ]wt-(\d+)/i;
const SHA = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/gi;
const COUNT = /(?<![\w-])(\d{1,3})\s*(?:tc\s*)?(lolos|passed|pass|lulus|gagal|failed|blocked)\b/gi;
const PASS_WORD = /\b(lolos|passed|lulus)\b/i;
const FAIL_WORD = /\b(revision|escalated|gagal|failed)\b/i;
const RUNNING_WORD = /\b(running|berjalan)\b/i;
const NEGATION = /\b(belum|tidak|bukan|gak|nggak|enggak|not|no|isn't)\b/i;
const AFTER_MERGE = /\b(?:setelah|sesudah)\s+(?:di)?merge\b|\bafter (?:the )?merge\b/i;
const MERGED_WORD = /\b(merged|sudah (?:di)?merge|udah (?:di)?merge)\b/i;
const CI_GREEN = /\bci\b[^.\n]{0,12}\b(hijau|green|passing|lolos)\b|\b(hijau|green)\b[^.\n]{0,12}\bci\b/i;
const WHOLE_LIST = /\b(all|semua|seluruh|both|keduanya)\b/i;
const CI_RED = /\bci\b[^.\n]{0,12}\b(merah|red|failing|gagal)\b|\b(merah|red)\b[^.\n]{0,12}\bci\b/i;
const UP_TO_DATE = /\b(sudah|udah|berisi|contains?|up to date|terbaru|latest)\b[^.\n]{0,30}\b(develop|merge|terbaru|latest)\b|\bsudah (?:di )?develop\b/i;
const JOB_STATE: Array<[string, RegExp]> = [['running', /\b(running|berjalan)\b/i], ['queued', /\b(queued|antre|antri|diantre)\b/i], ['held', /\b(held|ditahan)\b/i], ['failed', /\b(failed|gagal)\b/i], ['done', /\b(done|selesai|beres)\b/i]];
const STATUS_SENTENCE = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b|\b(?:approv\w*|review\w*|be|fe)\W{0,12}\d+\s*\/\s*\d+\b|\b\d+\s*\/\s*\d+\W{0,12}(?:approv\w*|review\w*)\b|\b(?:sudah|udah)\s+(?:di\s*)?(?:merge|merged|develop|lolos|masuk|hijau)\b|\b(?:ci|qa)\s+(?:hijau|lolos|green|passed|merah|gagal|failed)\b|\bmerged\b|\blolos\b/i;

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});
const list = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.map(record) : []);
const shasOf = (text: string) => (text.match(SHA) ?? []).map((sha) => sha.toLowerCase());
const short = (sha: string) => sha.slice(0, 9);
function has(clause: string, pattern: RegExp): boolean {
  const found = new RegExp(pattern.source, pattern.flags.replace('g', '')).exec(clause);
  if (!found) return false;
  const before = clause.slice(0, found.index).split(/\s+/).filter(Boolean).slice(-3);
  const after = clause.slice(found.index + found[0].length).split(/\s+/).filter(Boolean).slice(0, 3);
  return !NEGATION.test([...before, found[0], ...after].join(' '));
}

const FORWARD: Record<string, string[]> = { queued: ['running', 'done', 'failed'], held: ['running', 'done', 'failed'], running: ['done', 'failed'] };
const match: Check = { status: 'match' };
const unknown: Check = { status: 'unknown' };
const mismatch = (fact: string): Check => ({ status: 'mismatch', fact });

function shaCheck(claim: string, known: string[]): Check {
  const wanted = shasOf(claim);
  if (!wanted.length || !known.length) return unknown;
  const bad = wanted.find((sha) => !known.some((item) => item.startsWith(sha) || sha.startsWith(item)));
  return bad ? mismatch(`commit ${short(bad)} tidak ada di data tool (ada: ${known.slice(0, 3).map(short).join(', ')})`) : match;
}

function qaRun(claim: string, value: unknown): Check {
  const run = record(value);
  if (!run.runId) return typeof value === 'string' ? mismatch('belum ada run QA lokal') : unknown;
  const fact = `run QA ${String(run.runId)}: ${String(run.state)}, verdict ${run.verdict ?? 'belum ada'}, ${run.passed ?? '?'} lolos, ${run.failed ?? '?'} gagal, ${run.blocked ?? '?'} blocked`;
  let checked = false;
  for (const found of claim.matchAll(COUNT)) {
    const word = found[2].toLowerCase();
    const field = /^(lolos|passed|pass|lulus)$/.test(word) ? run.passed : /^(gagal|failed)$/.test(word) ? run.failed : run.blocked;
    if (typeof field !== 'number') continue;
    checked = true;
    if (field !== Number(found[1])) return mismatch(fact);
  }
  const words = claim.replace(COUNT, ' ');
  const finished = run.state === 'done' || run.state === 'failed';
  if (has(words, PASS_WORD)) {
    checked = true;
    if (run.verdict !== 'LOLOS') return mismatch(fact);
  } else if (has(words, FAIL_WORD) && run.verdict === 'LOLOS') return mismatch(fact);
  if (has(words, RUNNING_WORD) && finished) return unknown;
  const merged = Date.parse(String(run.lastMergeAt ?? ''));
  if (has(claim, AFTER_MERGE) && Number.isFinite(merged)) {
    checked = true;
    if (!(Date.parse(String(run.finishedAt ?? '')) > merged)) return mismatch(`${fact}; selesai ${String(run.finishedAt ?? 'belum')}, merge terakhir ${String(run.lastMergeAt)}`);
  }
  const heads = shaCheck(claim, shasOf(JSON.stringify(run.testedHead ?? '')));
  if (heads.status === 'mismatch') return mismatch(`${fact}; ${heads.fact}`);
  return checked || heads.status === 'match' ? match : unknown;
}

function worktree(claim: string, value: unknown): Check {
  const rows = list(record(value).worktrees);
  if (!rows.length) return mismatch('DOCK tidak punya worktree untuk tiket ini');
  const named = WORKTREE.exec(claim);
  const scoped = named ? rows.filter((row) => String(row.path ?? '').toLowerCase().includes(`wt-${named[1]}`)) : rows;
  const pool = scoped.length ? scoped : rows;
  const heads = pool.map((row) => String(record(row.head).sha ?? '').toLowerCase()).filter(Boolean);
  const sha = shaCheck(claim, heads);
  if (sha.status === 'mismatch') return sha;
  if (has(claim, UP_TO_DATE)) {
    const behind = pool.flatMap((row) => list(row.mergedPulls).filter((pull) => pull.headContains === false).map((pull) => `${String(row.repo)} HEAD ${short(String(record(row.head).sha ?? ''))} belum berisi merge ${String(pull.pr)}`));
    if (behind.length) return mismatch(behind.join('; '));
    return match;
  }
  if (has(claim, /\b(bersih|clean)\b/i)) return pool.some((row) => row.dirty === true) ? mismatch('worktree punya perubahan yang belum di-commit') : match;
  return sha;
}

function pulls(claim: string, value: unknown): Check {
  const rows = list(value);
  if (!rows.length) return mismatch('tiket ini tidak punya PR');
  const side = /\bBE\b/.test(claim) && !/\bFE\b/.test(claim) ? 'be' : /\bFE\b/.test(claim) && !/\bBE\b/.test(claim) ? 'fe' : null;
  const number = /#(\d+)/.exec(claim);
  const pool = rows.filter((row) => (!side || String(row.side).toLowerCase() === side) && (!number || String(row.number) === number[1]));
  const use = pool.length ? pool : rows;
  const facts = use.map((row) => `${String(row.side ?? 'PR').toUpperCase()} #${String(row.number)} ${String(row.state)}, CI ${String(row.ci)}${row.approvals ? `, approval ${String(row.approvals)}` : ''}`).join('; ');
  let checked = false;
  if (has(claim, MERGED_WORD)) {
    checked = true;
    if (use.some((row) => row.state !== 'merged')) return mismatch(facts);
  }
  if (has(claim, CI_GREEN)) {
    checked = true;
    if (use.some((row) => row.ci !== 'passing')) return mismatch(facts);
  } else if (has(claim, CI_RED)) {
    checked = true;
    if (use.every((row) => row.ci === 'passing')) return mismatch(facts);
  }
  const wanted = [...claim.matchAll(/\b(?:(be|fe)\W{0,3})?(\d+)\s*\/\s*(\d+)\b/gi)];
  for (const found of wanted) {
    const target = found[1] ? rows.filter((row) => String(row.side).toLowerCase() === found[1].toLowerCase()) : use;
    const have = target.filter((row) => row.approvals);
    if (!have.length) continue;
    checked = true;
    if (!have.some((row) => row.approvals === `${found[2]}/${found[3]}`)) return mismatch(facts);
  }
  return checked ? match : unknown;
}

function jobs(claim: string, value: unknown): Check {
  const rows = list(value);
  const kind = /\b(qa|build|task|merge)\b/i.exec(claim)?.[1].toLowerCase();
  const state = JOB_STATE.find(([, pattern]) => has(claim, pattern))?.[0];
  if (!kind || !state) return unknown;
  const ofKind = rows.filter((row) => String(row.kind) === kind);
  if (!ofKind.length) return mismatch(`tidak ada job ${kind} untuk tiket ini`);
  if (ofKind.some((row) => row.state === state)) return match;
  if (ofKind.some((row) => FORWARD[state]?.includes(String(row.state)))) return unknown;
  return mismatch(`job ${kind}: ${ofKind.map((row) => String(row.state)).join(', ')}`);
}

function deploy(claim: string, value: unknown): Check {
  const info = record(value);
  const sha = shaCheck(claim, shasOf(JSON.stringify(info.repos ?? '')));
  if (sha.status === 'mismatch') return sha;
  if (has(claim, /\b(ready|siap|sudah deploy|udah deploy|deployed)\b/i)) return info.ready === false ? mismatch(`deploy belum siap: ${String(info.summary ?? '')}`.trim()) : match;
  return sha;
}

function comments(claim: string, value: unknown): Check {
  const last = list(value).pop();
  if (!last) return mismatch('belum ada komentar hasil QA di Jira');
  const text = String(last.text ?? '');
  const verdict = /\b(LOLOS|REVISION|ESCALATED)\b/.exec(text)?.[1];
  const said = has(claim, /\b(LOLOS|REVISION|ESCALATED)\b/i) ? /\b(LOLOS|REVISION|ESCALATED)\b/i.exec(claim)?.[1].toUpperCase() : undefined;
  if (!verdict || !said) return unknown;
  return verdict === said ? match : mismatch(`komentar QA terakhir: ${verdict}`);
}

function compareClause(tool: ClaimTool, claim: string, value: unknown): Check {
  switch (tool) {
    case 'dock_qa_run': return qaRun(claim, value);
    case 'dock_worktree': return worktree(claim, value);
    case 'dock_pr': return pulls(claim, value);
    case 'dock_jobs': return jobs(claim, value);
    case 'dock_deploy': return deploy(claim, value);
    case 'dock_jira_comments': return comments(claim, value);
    default: return unknown;
  }
}

const carrySide = (clauses: string[]): string[] => {
  let tag = '';
  return clauses.map((clause) => {
    const named = [/\b(?:BE|FE)\b/.exec(clause)?.[0], /#\d+/.exec(clause)?.[0]].filter(Boolean);
    if (named.length) {
      tag = named.join(' ');
      return clause;
    }
    const status = has(clause, MERGED_WORD) || has(clause, CI_GREEN) || has(clause, CI_RED);
    return tag && status && !WHOLE_LIST.test(clause) ? `${tag} ${clause.trim()}` : clause;
  });
};

export function compareClaim(tool: ClaimTool, claim: string, value: unknown): Check {
  const clauses = claim.split(/[,;]/).filter((clause) => clause.trim());
  const checks = (tool === 'dock_pr' ? carrySide(clauses) : clauses).map((clause) => compareClause(tool, clause, value));
  return checks.find((check) => check.status === 'mismatch') ?? checks.find((check) => check.status === 'match') ?? unknown;
}

function ticketOf(claim: DuetClaim): string | null {
  const ref = claim.evidence?.ref ?? '';
  const direct = TICKET.exec(ref) ?? TICKET.exec(claim.text);
  if (direct) return direct[0];
  const wt = PREFIXED_WORKTREE.exec(ref) ?? PREFIXED_WORKTREE.exec(claim.text);
  return wt ? `${wt[1]}-${wt[2]}` : null;
}

const runIdOf = (ref: string) => /\/(\d{8}T\d{6}Z)\b/.exec(ref)?.[1] ?? null;

export async function judgeClaim(claim: DuetClaim, fetch: ToolFetch): Promise<ClaimResult> {
  const ticketKey = ticketOf(claim);
  const base = { text: claim.text, ticketKey, evidenceRef: claim.evidence ? `${claim.evidence.tool} ${claim.evidence.ref}` : null };
  if (!claim.evidence) return { ...base, verdict: 'unconfirmed', fact: null };
  const { tool, ref } = claim.evidence;
  if (tool !== 'dock_jobs' && tool !== 'dock_policy' && !ticketKey) return { ...base, verdict: 'unconfirmed', fact: null };
  const runId = tool === 'dock_qa_run' ? runIdOf(ref) : null;
  const value = await fetch(tool, { ...(ticketKey ? { ticketKey } : {}), ...(runId ? { runId } : {}) }).catch(() => null);
  if (value === null || value === undefined) return { ...base, verdict: 'unchecked', fact: null };
  const checked = compareClaim(tool, claim.text, value);
  if (checked.status === 'match') return { ...base, verdict: 'ok', fact: null };
  if (checked.status === 'mismatch') return { ...base, evidenceRef: `${base.evidenceRef} => ${checked.fact}`.slice(0, 300), verdict: 'corrected', fact: checked.fact };
  return { ...base, verdict: 'unchecked', fact: null };
}

function mark(text: string, results: ClaimResult[]): string {
  let out = text;
  const orphan: string[] = [];
  for (const result of results) {
    if (result.verdict !== 'corrected' && result.verdict !== 'unconfirmed') continue;
    const replacement = result.verdict === 'corrected' ? `~~${result.text}~~ (fakta tool: ${result.fact})` : `${result.text} ${UNCONFIRMED}`;
    if (out.includes(result.text)) out = out.replace(result.text, () => replacement);
    else if (result.verdict === 'corrected') orphan.push(`Koreksi: ${result.text} -> ${result.fact}`);
  }
  return orphan.length ? `${out}\n${orphan.join('\n')}` : out;
}

function unclaimed(text: string, claims: DuetClaim[]): { text: string; extra: ClaimResult[] } {
  const covered = claims.map((claim) => claim.text);
  const extra: ClaimResult[] = [];
  let fenced = false;
  const parts = text.split(/((?<=[.!?])\s+|\n)/).map((part, index) => {
    if (index % 2) return part;
    const line = part.trim();
    if (line.startsWith('```')) fenced = !fenced;
    if (fenced || !line || line.startsWith('```') || /^\*\*Perlu lo/i.test(line) || line.includes(UNCONFIRMED) || line.includes('~~') || covered.some((item) => line.includes(item) || item.includes(line))) return part;
    if (!STATUS_SENTENCE.test(line)) return part;
    extra.push({ text: line, ticketKey: TICKET.exec(line)?.[0] ?? null, evidenceRef: null, verdict: 'unconfirmed', fact: null });
    return `${part} ${UNCONFIRMED}`;
  });
  return { text: extra.length ? parts.join('') : text, extra };
}

export interface CriticOutcome { text: string; results: ClaimResult[] }

export async function criticText(replyText: string, fetch: ToolFetch): Promise<CriticOutcome> {
  const block = lastDuetBlock(replyText);
  if (!block) return { text: replyText, results: [] };
  let data: Record<string, unknown>;
  try {
    data = record(JSON.parse(block.body));
  } catch {
    return { text: replyText, results: [] };
  }
  const claims = parseClaims(data.claims);
  const results = await Promise.all(claims.map((claim) => judgeClaim(claim, fetch)));
  const items = typeof data.say === 'string' ? [{ text: data.say }] : Array.isArray(data.say) ? data.say.map((item) => ({ ...record(item) })) : [];
  const spoken = items.filter((item) => typeof item.text === 'string');
  const all = [...results];
  for (const item of spoken) {
    const marked = mark(String(item.text), results);
    const open = unclaimed(marked, claims);
    item.text = open.text;
    all.push(...open.extra);
  }
  const orphans = results.filter((result) => result.verdict === 'corrected' && !spoken.some((item) => String(item.text).includes(`~~${result.text}~~`)));
  if (orphans.length && !spoken.length) items.push({ text: orphans.map((result) => `Koreksi: ${result.text} -> ${result.fact}`).join('\n'), level: 'info' });
  if (all.every((result) => result.verdict === 'ok' || result.verdict === 'unchecked')) return { text: replyText, results: all };
  const next = { ...data, say: typeof data.say === 'string' && items.length === 1 ? items[0].text : items };
  return { text: `${replyText.slice(0, block.from)}${JSON.stringify(next)}${replyText.slice(block.to)}`, results: all };
}

export async function delegationGaps(ticketKey: string, fetch: ToolFetch): Promise<string[]> {
  const gaps: string[] = [];
  const [wt, prs, qa] = await Promise.all([
    fetch('dock_worktree', { ticketKey }).catch(() => null),
    fetch('dock_pr', { ticketKey }).catch(() => null),
    fetch('dock_qa_run', { ticketKey }).catch(() => null),
  ]);
  if (wt === null && prs === null && qa === null) return gaps;
  const rows = list(record(wt).worktrees);
  const pullRows = list(prs);
  if (prs !== null && !pullRows.length) gaps.push(rows.some((row) => record(row.head).sha) ? 'commit belum dipush jadi PR' : 'belum ada commit dan belum ada PR');
  if (rows.some((row) => row.dirty === true)) gaps.push('worktree masih punya perubahan yang belum di-commit');
  for (const row of pullRows.filter((item) => item.state === 'open' || item.state === 'draft')) {
    if (!['passing', 'pending', 'none'].includes(String(row.ci))) gaps.push(`CI ${String(row.ci)} di ${String(row.side ?? 'PR').toUpperCase()} #${String(row.number)}`);
  }
  if (pullRows.length && pullRows.every((row) => row.state === 'merged')) {
    const run = record(qa);
    const finished = Date.parse(String(run.finishedAt ?? ''));
    const merged = Date.parse(String(run.lastMergeAt ?? ''));
    if (!run.runId) gaps.push('belum ada run QA lokal setelah merge');
    else if (run.verdict !== 'LOLOS' || run.smoke === true) gaps.push(`run QA lokal terakhir ${String(run.runId)} belum LOLOS (verdict ${String(run.verdict ?? 'kosong')})`);
    else if (Number.isFinite(merged) && !(finished > merged)) gaps.push('run QA lokal terakhir lebih lama dari merge terakhir');
  }
  return gaps;
}

const DONE_WORD = /\b(beres|sudah selesai|udah selesai|selesai semua|done|completed|finished)\b/i;
const NOT_DONE = /\b(belum (?:beres|selesai)|not (?:yet )?(?:done|finished|complete)|isn't (?:done|finished))\b/i;
const STEP_REF = /\b(?:step|langkah|tahap|fase|phase)\s*\d+[^.\n]{0,15}/gi;
export const isDoneReport = (text: string) => {
  const last = (text.trim().split(/\n\s*\n/).pop() ?? '').replace(STEP_REF, ' ');
  return DONE_WORD.test(last) && !NOT_DONE.test(last);
};

export const DELEGATION_PROMPT_START = 'DOCK checked your';
export const delegationPrompt = (gaps: string[]) => `${DELEGATION_PROMPT_START} "done" report against the facts and found gaps:\n${gaps.map((gap) => `- ${gap}`).join('\n')}\nFinish these, then report again with the commit, CI and QA evidence.`;
