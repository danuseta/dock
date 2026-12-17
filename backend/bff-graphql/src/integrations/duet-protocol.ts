export const DUET_LEVELS = ['info', 'important', 'need-you'] as const;
export type DuetLevel = typeof DUET_LEVELS[number];

export const DUET_OP_TYPES = ['task', 'qa', 'merge', 'status', 'jira-comment', 'discord-post', 'ping', 'guess', 'remind', 'ask', 'for-lead', 'docs-merge', 'stop', 'clear-qa-labels', 'shell', 'propose-fix', 'qa-note'] as const;
export type DuetOpType = typeof DUET_OP_TYPES[number];

export const STATUS_TARGETS = ['UAT MERGED', 'UAT CHECK', 'Ready for Production'] as const;
export type StatusTarget = typeof STATUS_TARGETS[number];

export const PLAN_KINDS = ['Fix UAT', 'QA', 'Merge', 'Waiting', 'Fix', 'Follow-up', 'Build'] as const;
export const PLAN_STATES = ['running', 'queued', 'blocked', 'done'] as const;
export const QUOTE_SOURCES = ['ac', 'contract', 'artifact', 'epic', 'docs', 'code'] as const;
export type QuoteSource = typeof QUOTE_SOURCES[number];

export interface GuessQuote { source: QuoteSource; ref: string; text: string }

export type DuetOp =
  | { type: 'task'; ticketKey: string; prompt: string; fix: boolean }
  | { type: 'qa'; ticketKey: string; prs: string[]; first?: boolean }
  | { type: 'merge'; ticketKey: string; prs: string[]; dependsOn: string[] }
  | { type: 'status'; ticketKey: string; target: StatusTarget }
  | { type: 'jira-comment'; ticketKey: string; text: string; evidence: string }
  | { type: 'discord-post'; ticketKey: string; text: string; users: string[] }
  | { type: 'ping'; ticketKey: string; text: string; users: string[] }
  | { type: 'guess'; ticketKey: string; n: number; answer: 'keep' | 'change'; text: string | null; quote: GuessQuote }
  | { type: 'remind'; at: string; text: string; ticketKey: string | null }
  | { type: 'ask'; question: string; choices: string[]; ticketKey: string | null; reason?: string | null }
  | { type: 'for-lead'; ticketKey: string | null; url: string; text: string }
  | { type: 'docs-merge'; prs: string[] }
  | { type: 'stop'; ticketKey: string; what: 'qa' | 'task' }
  | { type: 'clear-qa-labels'; ticketKey: string }
  | { type: 'qa-note'; ticketKey: string; text: string }
  | { type: 'shell'; cmd: string }
  | { type: 'propose-fix'; title: string; problem: string; evidence: string; suggestion: string };

/** `undoJob`: the Conductor job an Undo button stops. */
export interface DuetSayAction { id: string; label: string; primary: boolean; href?: string; op?: DuetOp; ops?: DuetOp[]; decisionId?: string; done?: string; undoJob?: string }
/** A plain-text table of a Duet message: 2 to 5 columns, at most 20 rows. */
export interface DuetTable { columns: string[]; rows: string[][] }
export interface DuetSay { text: string; level: DuetLevel; actions: DuetSayAction[]; table?: DuetTable | null; reason?: string; replyTo?: string }

export interface PlanUpsertOp {
  op: 'upsert';
  id: string | null;
  ticketKey: string | null;
  kind: string;
  title: string;
  why: string;
  weight: 'heavy' | 'light';
  state: typeof PLAN_STATES[number];
  after: string | null;
  gate: string | null;
  mergeOrder: number | null;
  mergeText: string | null;
}
export type PlanOp = PlanUpsertOp | { op: 'order'; ids: string[] } | { op: 'remove'; id: string };

export const CLAIM_TOOLS = ['dock_jobs', 'dock_qa_run', 'dock_worktree', 'dock_pr', 'dock_jira_comments', 'dock_jira_thread', 'dock_discord_thread', 'dock_deploy', 'dock_dossier', 'dock_guide', 'dock_policy'] as const;
export type ClaimTool = typeof CLAIM_TOOLS[number];
export interface DuetClaim { text: string; evidence: { tool: ClaimTool; ref: string } | null }

export interface DuetReply { say: DuetSay[]; plan: PlanOp[]; do: DuetOp[]; seen: string[]; refused: string[]; claims?: DuetClaim[]; level?: string; policy?: string }

export type OpCheck<T> = { ok: true; value: T } | { ok: false; error: string };

const TICKET = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
const PULL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const USER_ID = /^\d{5,25}$/;
const BLOCK = /```duet[ \t]*\r?\n([\s\S]*?)\r?\n?```/g;
const MAX_TEXT = 4000;
const MAX_SAY = 10;
const MAX_OPS = 20;
const MIN_REMIND_MINUTES = 5;
export const TABLE_MIN_COLUMNS = 2;
export const TABLE_MAX_COLUMNS = 5;
export const TABLE_MAX_ROWS = 20;
const MAX_COLUMN = 40;
const MAX_CELL = 300;
const CODE_REF = /^[\w./ -]+:\d+(?:-\d+)?$/;
export const OVERRIDE_FIELDS = ['override', 'overrideBy', 'overrideReason', 'approvedBy', 'approvedAt', 'overrideSha', 'expectedSha'];
const CONFIRMED_BY_DOCK = new Set<DuetOpType>(['merge', 'status', 'jira-comment', 'discord-post', 'ping', 'guess', 'task', 'qa', 'docs-merge', 'stop', 'clear-qa-labels', 'shell', 'qa-note']);

export const isReservedActionId = (id: string) => id === 'merge' || id === 'merge-anyway' || id === 'later' || /^(choice|uat|docs)-/i.test(id) || /^undo:/i.test(id);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown, max = MAX_TEXT) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const nullable = (value: unknown, max = MAX_TEXT) => str(value, max) || null;
const key = (value: unknown) => {
  const text = str(value, 30).toUpperCase();
  return TICKET.test(text) ? text : null;
};
const list = (value: unknown, max = 20) => (Array.isArray(value) ? value.map((item) => str(item, 500)).filter(Boolean).slice(0, max) : []);
const fail = <T>(error: string): OpCheck<T> => ({ ok: false, error });
const MAX_CLAIMS = 20;

export function parseClaims(input: unknown): DuetClaim[] {
  const claims: DuetClaim[] = [];
  for (const raw of (Array.isArray(input) ? input : []).slice(0, MAX_CLAIMS)) {
    if (!isRecord(raw)) continue;
    const text = str(raw.text, 500);
    if (!text) continue;
    const evidence = isRecord(raw.evidence) ? raw.evidence : null;
    const tool = evidence ? (CLAIM_TOOLS as readonly string[]).find((name) => name === str(evidence.tool, 40)) as ClaimTool | undefined : undefined;
    const ref = evidence ? str(evidence.ref, 200) : '';
    claims.push({ text, evidence: tool && ref ? { tool, ref } : null });
  }
  return claims;
}

export function validateOp(input: unknown): OpCheck<DuetOp> {
  if (!isRecord(input)) return fail('an op must be an object');
  if (OVERRIDE_FIELDS.some((field) => field in input)) return fail('an op never carries an override: only the owner button in DOCK sets one');
  const type = str(input.type, 40);
  if (!(DUET_OP_TYPES as readonly string[]).includes(type)) return fail(`Refused op ${type || '(none)'}`);
  const ticketKey = key(input.ticketKey);
  const needKey = () => fail<DuetOp>(`${type} needs a ticketKey`);
  switch (type as DuetOpType) {
    case 'task': {
      const prompt = str(input.prompt);
      if (!ticketKey) return needKey();
      if (!prompt) return fail('task needs a prompt');
      return { ok: true, value: { type: 'task', ticketKey, prompt, fix: input.fix === true } };
    }
    case 'qa': {
      if (!ticketKey) return needKey();
      const prs = list(input.prs);
      if (prs.some((url) => !PULL.test(url))) return fail('qa prs must be GitHub pull request urls');
      return { ok: true, value: { type: 'qa', ticketKey, prs, ...(input.first === true ? { first: true } : {}) } };
    }
    case 'merge': {
      if (!ticketKey) return needKey();
      const prs = list(input.prs);
      if (prs.length === 0 || prs.some((url) => !PULL.test(url))) return fail('merge needs GitHub pull request urls');
      const dependsOn = list(input.dependsOn).map((item) => key(item)).filter((item): item is string => !!item);
      return { ok: true, value: { type: 'merge', ticketKey, prs, dependsOn } };
    }
    case 'status': {
      if (!ticketKey) return needKey();
      const target = STATUS_TARGETS.find((item) => item.toLowerCase() === str(input.target, 40).toLowerCase());
      if (!target) return fail(`status target must be one of ${STATUS_TARGETS.join(', ')}`);
      return { ok: true, value: { type: 'status', ticketKey, target } };
    }
    case 'jira-comment': {
      if (!ticketKey) return needKey();
      const text = str(input.text);
      const evidence = str(input.evidence, 500);
      if (!text) return fail('jira-comment needs a text');
      if (!evidence) return fail('jira-comment needs evidence: a QA run id, a PR url or a video path');
      return { ok: true, value: { type: 'jira-comment', ticketKey, text, evidence } };
    }
    case 'discord-post':
    case 'ping': {
      if (!ticketKey) return needKey();
      const text = str(input.text, 1900);
      if (!text) return fail(`${type} needs a text`);
      const users = list(input.users, 5);
      if (users.some((id) => !USER_ID.test(id))) return fail(`${type} users must be Discord user ids`);
      if (type === 'ping' && users.length === 0) return fail('ping needs the Discord user id of the teammate');
      return { ok: true, value: { type: type as 'discord-post' | 'ping', ticketKey, text, users } };
    }
    case 'guess': {
      if (!ticketKey) return needKey();
      const n = Number(input.n);
      if (!Number.isInteger(n) || n < 1) return fail('guess needs the decision number n');
      const answer = input.answer === 'keep' || input.answer === 'change' ? input.answer : null;
      if (!answer) return fail('guess answer must be keep or change');
      const quote = isRecord(input.quote) ? input.quote : null;
      const source = quote && (QUOTE_SOURCES as readonly string[]).includes(String(quote.source)) ? quote.source as QuoteSource : null;
      const quoted = quote ? str(quote.text) : '';
      const ref = quote ? str(quote.ref, 500) : '';
      if (!source || !quoted || !ref) return fail(`guess needs a quote { source: ${QUOTE_SOURCES.join(' | ')}, ref, text }`);
      if (source === 'code' && !CODE_REF.test(ref)) return fail('a code quote needs ref path:line');
      const text = nullable(input.text);
      if (answer === 'change' && !text) return fail('guess change needs the new text');
      return { ok: true, value: { type: 'guess', ticketKey, n, answer, text, quote: { source, ref, text: quoted } } };
    }
    case 'remind': {
      const at = str(input.at, 40);
      const minutes = Number(input.inMinutes);
      const when = at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : Number.isFinite(minutes) && minutes > 0 ? `+${Math.max(MIN_REMIND_MINUTES, Math.min(Math.round(minutes), 24 * 60))}` : '';
      const text = str(input.text, 500);
      if (!when) return fail('remind needs at (ISO time) or inMinutes');
      if (!text) return fail('remind needs a text');
      return { ok: true, value: { type: 'remind', at: when, text, ticketKey } };
    }
    case 'ask': {
      const question = str(input.question, 1000);
      if (!question) return fail('ask needs a question');
      return { ok: true, value: { type: 'ask', question, choices: list(input.choices, 6), ticketKey, reason: str(input.reason, 300) || null } };
    }
    case 'for-lead': {
      const url = str(input.url, 500);
      if (!PULL.test(url)) return fail('for-lead needs the pull request url');
      return { ok: true, value: { type: 'for-lead', ticketKey, url, text: str(input.text, 500) } };
    }
    case 'docs-merge': {
      const prs = list(input.prs, 100);
      if (prs.length === 0 || prs.some((url) => !PULL.test(url))) return fail('docs-merge needs GitHub pull request urls');
      return { ok: true, value: { type: 'docs-merge', prs } };
    }
    case 'stop': {
      if (!ticketKey) return needKey();
      const what = input.what === 'qa' || input.what === 'task' ? input.what : null;
      if (!what) return fail('stop what must be qa or task');
      return { ok: true, value: { type: 'stop', ticketKey, what } };
    }
    case 'clear-qa-labels':
      return ticketKey ? { ok: true, value: { type: 'clear-qa-labels', ticketKey } } : needKey();
    case 'qa-note': {
      if (!ticketKey) return needKey();
      const text = str(input.text, 2000);
      return text ? { ok: true, value: { type: 'qa-note', ticketKey, text } } : fail('qa-note needs a text');
    }
    case 'shell': {
      const cmd = str(input.cmd, 1200);
      return cmd ? { ok: true, value: { type: 'shell', cmd } } : fail('shell needs a cmd');
    }
    case 'propose-fix': {
      const title = str(input.title, 200);
      const problem = str(input.problem, 1500);
      const evidence = str(input.evidence, 1500);
      if (!title || !problem) return fail('propose-fix needs a title and a problem');
      if (!evidence) return fail('propose-fix needs evidence: what you saw, with ids or paths');
      return { ok: true, value: { type: 'propose-fix', title, problem, evidence, suggestion: str(input.suggestion, 1500) } };
    }
  }
  return fail(`Refused op ${type}`);
}

function planOp(input: unknown): OpCheck<PlanOp> {
  if (!isRecord(input)) return fail('a plan op must be an object');
  if (input.op === 'order') {
    const ids = list(input.ids, 100);
    return ids.length ? { ok: true, value: { op: 'order', ids } } : fail('order needs ids');
  }
  if (input.op === 'remove') {
    const id = str(input.id, 100);
    return id ? { ok: true, value: { op: 'remove', id } } : fail('remove needs an id');
  }
  if (input.op !== 'upsert') return fail(`Refused plan op ${str(input.op, 40) || '(none)'}`);
  const kind = str(input.kind, 40);
  const title = str(input.title, 300);
  if (!(PLAN_KINDS as readonly string[]).includes(kind)) return fail(`plan kind must be one of ${PLAN_KINDS.join(', ')}`);
  if (!title) return fail('upsert needs a title');
  const state = (PLAN_STATES as readonly string[]).includes(String(input.state)) ? input.state as PlanUpsertOp['state'] : 'queued';
  const order = Number(input.mergeOrder);
  return {
    ok: true,
    value: {
      op: 'upsert',
      id: nullable(input.id, 100),
      ticketKey: key(input.ticketKey),
      kind,
      title,
      why: str(input.why, 500),
      weight: input.weight === 'light' ? 'light' : 'heavy',
      state,
      after: nullable(input.after, 200),
      gate: nullable(input.gate, 200),
      mergeOrder: Number.isInteger(order) && order > 0 ? order : null,
      mergeText: nullable(input.mergeText, 200),
    },
  };
}

/** Plain text only: tags, markdown table pipes and line breaks are taken out of a cell. */
const cell = (value: unknown, max: number) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')
  .replace(/<[^>]*>/g, '').replace(/[|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export function validateTable(input: unknown): OpCheck<DuetTable> {
  if (!isRecord(input)) return fail('table must be an object with columns and rows');
  const columns = Array.isArray(input.columns) ? input.columns.map((item) => cell(item, MAX_COLUMN)) : [];
  if (columns.length < TABLE_MIN_COLUMNS || columns.length > TABLE_MAX_COLUMNS) return fail(`table needs ${TABLE_MIN_COLUMNS} to ${TABLE_MAX_COLUMNS} columns`);
  if (columns.some((column) => !column)) return fail('table columns must be short text');
  if (!Array.isArray(input.rows)) return fail('table rows must be a list');
  if (input.rows.length > TABLE_MAX_ROWS) return fail(`table has at most ${TABLE_MAX_ROWS} rows`);
  const rows: string[][] = [];
  for (const raw of input.rows) {
    if (!Array.isArray(raw)) return fail('each table row must be a list of cells');
    if (raw.length > columns.length) return fail(`a table row has more cells than the ${columns.length} columns`);
    rows.push(columns.map((_, index) => cell(raw[index], MAX_CELL)));
  }
  return { ok: true, value: { columns, rows } };
}

function sayItem(input: unknown, refused: string[]): DuetSay | null {
  if (!isRecord(input)) return null;
  const text = str(input.text);
  if (!text) return null;
  let table: DuetTable | null = null;
  if (input.table !== undefined && input.table !== null) {
    const checked = validateTable(input.table);
    if (checked.ok) table = checked.value;
    else refused.push(`table: ${checked.error}`);
  }
  const level = (DUET_LEVELS as readonly string[]).includes(String(input.level)) ? input.level as DuetLevel : 'info';
  const actions: DuetSayAction[] = [];
  for (const raw of Array.isArray(input.actions) ? input.actions.slice(0, 4) : []) {
    if (!isRecord(raw)) continue;
    const id = str(raw.id, 40);
    const label = str(raw.label, 40);
    if (!id || !label) continue;
    if (isReservedActionId(id)) { refused.push(`action ${id}: the id is kept for DOCK's own buttons`); continue; }
    const href = str(raw.href, 300);
    if (href) {
      if (!href.startsWith('/') || href.startsWith('//')) { refused.push(`action ${id}: href must be a DOCK path`); continue; }
      actions.push({ id, label, primary: raw.primary === true, href });
      continue;
    }
    if (raw.op === undefined) { actions.push({ id, label, primary: raw.primary === true }); continue; }
    const op = validateOp(raw.op);
    if (!op.ok) { refused.push(`action ${id}: ${op.error}`); continue; }
    if (CONFIRMED_BY_DOCK.has(op.value.type)) { refused.push(`action ${id}: put ${op.value.type} in "do"; DOCK asks the developer itself`); continue; }
    actions.push({ id, label, primary: raw.primary === true, op: op.value });
  }
  const reason = str(input.reason, 200);
  const replyTo = str(input.replyTo, 64);
  return { text, level, actions, ...(table ? { table } : {}), ...(reason ? { reason } : {}), ...(replyTo ? { replyTo } : {}) };
}

export function lastDuetBlock(text: string): { from: number; to: number; body: string } | null {
  const last = [...text.matchAll(BLOCK)].pop();
  if (!last || last.index === undefined) return null;
  const bodyFrom = last.index + last[0].indexOf(last[1]);
  return { from: bodyFrom, to: bodyFrom + last[1].length, body: last[1] };
}

export function parseDuetReply(text: string | null | undefined): { ok: true; reply: DuetReply } | { ok: false; error: string } {
  const blocks = [...String(text ?? '').matchAll(BLOCK)];
  if (blocks.length === 0) return { ok: false, error: 'no ```duet block' };
  let data: unknown;
  try {
    data = JSON.parse(blocks[blocks.length - 1][1]);
  } catch (error) {
    return { ok: false, error: `the duet block is not JSON (${error instanceof Error ? error.message.slice(0, 120) : 'parse error'})` };
  }
  if (!isRecord(data)) return { ok: false, error: 'the duet block must be a JSON object' };
  const refused: string[] = [];
  if (OVERRIDE_FIELDS.some((field) => field in data)) refused.push('an override field in the reply: only the owner button in DOCK sets one');
  const rawSay = typeof data.say === 'string' ? [{ text: data.say }] : Array.isArray(data.say) ? data.say : [];
  if (data.table !== undefined && data.table !== null && isRecord(rawSay[0]) && rawSay[0].table === undefined) rawSay[0] = { ...rawSay[0], table: data.table };
  else if (data.table !== undefined && data.table !== null && !rawSay.length) refused.push('table: a table needs a say text');
  const say = rawSay.slice(0, MAX_SAY).map((item) => sayItem(item, refused)).filter((item): item is DuetSay => !!item);
  const plan: PlanOp[] = [];
  for (const raw of (Array.isArray(data.plan) ? data.plan : []).slice(0, MAX_OPS * 2)) {
    const checked = planOp(raw);
    if (checked.ok) plan.push(checked.value);
    else refused.push(checked.error);
  }
  const ops: DuetOp[] = [];
  for (const raw of (Array.isArray(data.do) ? data.do : []).slice(0, MAX_OPS)) {
    const checked = validateOp(raw);
    if (checked.ok) ops.push(checked.value);
    else refused.push(checked.error);
  }
  const claims = parseClaims(data.claims);
  const level = str(data.level, 20);
  const policy = str(data.policy, 100);
  return { ok: true, reply: { say, plan, do: ops, seen: list(data.seen, 200), refused, ...(claims.length ? { claims } : {}), ...(level ? { level } : {}), ...(policy ? { policy } : {}) } };
}
