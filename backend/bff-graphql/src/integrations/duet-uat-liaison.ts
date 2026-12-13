export type UatKind = 'retest' | 'environment' | 'bug' | 'other';

export interface UatComment { id: string; at: string; own: boolean; text: string }
export interface UatTicket { key: string; status: string | null; since: string | null; comments: UatComment[]; evidence: string | null; steps: string[]; deployed?: boolean }
export interface UatFinding { key: string; kind: UatKind; commentId: string | null; draft: string | null; evidence: string | null }
export interface UatEnvironment { keys: string[]; reason: string; signature: string }
export interface UatReport { findings: UatFinding[]; environment: UatEnvironment | null }
export interface UatOptions { now: Date; replyWaitMs?: number; windowMs?: number }

export const REPLY_WAIT_MS = 4 * 3600_000;
export const WINDOW_MS = 24 * 3600_000;

const ENVIRONMENT = /\b(timeout|timed out|502|503|504|bad gateway|service unavailable|cannot reach|can't reach|unreachable|server down|environment|env error|login failed|tidak bisa diakses|tidak dapat diakses|lingkungan|belum ter-?deploy|not deployed)\b/i;
const RETEST = /\b(retest|re-test|test again|try again|uji ulang|tes ulang|coba lagi|ulangi|steps? to (retest|reproduce))\b/i;
const UAT_CHECK = /uat check/i;
const BUG = /\b(revision|fail(ed|s)?|gagal|bug|error|tidak sesuai|not as expected|expected|actual)\b/i;

export function classifyUatComment(text: string): UatKind {
  if (ENVIRONMENT.test(text)) return 'environment';
  if (BUG.test(text)) return 'bug';
  if (RETEST.test(text)) return 'retest';
  return 'other';
}

export function retestDraft(ticket: Pick<UatTicket, 'key' | 'steps' | 'evidence' | 'deployed'>): string {
  const steps = ticket.steps.length ? ticket.steps.map((step, index) => `${index + 1}. ${step}`).join('\n') : '1. Open the flow described in the acceptance criteria.\n2. Repeat the step that failed.';
  const state = ticket.deployed === true ? 'The latest fix is deployed; please run these again and tell me what you see.' : 'The latest fix is merged and waiting for deploy; please run these once it is deployed and tell me what you see.';
  return `Retest steps for ${ticket.key}:\n${steps}\n${state}`;
}

const signatureOf = (text: string) => (ENVIRONMENT.exec(text)?.[0] ?? '').toLowerCase();

export function liaison(tickets: UatTicket[], options: UatOptions): UatReport {
  const now = options.now.getTime();
  const wait = options.replyWaitMs ?? REPLY_WAIT_MS;
  const window = options.windowMs ?? WINDOW_MS;
  const findings: UatFinding[] = [];
  const silent: Array<{ key: string; askedAt: number }> = [];
  const environmental: Array<{ key: string; signature: string }> = [];
  for (const ticket of tickets) {
    const comments = [...ticket.comments].sort((a, b) => a.at.localeCompare(b.at));
    const askedAt = Math.max(Date.parse(ticket.since ?? '') || 0, ...comments.filter((comment) => comment.own).map((comment) => Date.parse(comment.at) || 0));
    const last = [...comments].reverse().find((comment) => !comment.own) ?? null;
    const answered = last !== null && Date.parse(last.at) > askedAt;
    if (!answered) {
      if (UAT_CHECK.test(ticket.status ?? '') && askedAt > 0 && now - askedAt > wait && now - askedAt <= window) silent.push({ key: ticket.key, askedAt });
      continue;
    }
    const kind = classifyUatComment(last.text);
    if (kind === 'environment') environmental.push({ key: ticket.key, signature: signatureOf(last.text) });
    findings.push({ key: ticket.key, kind, commentId: last.id, draft: kind === 'retest' ? retestDraft(ticket) : null, evidence: ticket.evidence });
  }
  let environment: UatEnvironment | null = null;
  if (silent.length >= 2) {
    environment = { keys: silent.map((item) => item.key).sort(), reason: `The UAT agent has not replied on ${silent.length} tickets in the same window`, signature: 'silent' };
  } else {
    const groups = new Map<string, string[]>();
    for (const item of environmental) groups.set(item.signature, [...(groups.get(item.signature) ?? []), item.key]);
    const [signature, keys] = [...groups].sort((a, b) => b[1].length - a[1].length)[0] ?? ['', []];
    if (keys.length >= 2) environment = { keys: keys.sort(), reason: `The same environment failure shows on ${keys.length} tickets`, signature };
  }
  if (environment) for (const finding of findings) if (environment.keys.includes(finding.key)) finding.kind = 'environment';
  return { findings, environment };
}
