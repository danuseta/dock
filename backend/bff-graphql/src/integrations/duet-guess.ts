import { posix } from 'node:path';
import type { GuessQuote } from './duet-protocol';

export const normalise = (text: string) => text.replace(/[‘’]/g, '\'').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
export const stripHtml = (html: string) => html
  .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<br\s*\/?>|<\/(p|li|h\d|tr|div)>/gi, '\n')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'').replace(/&amp;/g, '&');

const MIN_QUOTE = 12;
const DATA_PHRASES = /\b(test data|sample data|demo data|qa account|test account)\b/gi;
const DATA_WORDS = /\b(test data|sample data|demo data|qa account|test account)\b/i;
const PRODUCT_WORDS = /\b(ui|button|label|copy|wording|price|pricing|permission|role|endpoint|schema|migration|validation|behaviou?r|flow|screen|page|modal|feature|api|status|response|error|message|field|column|default|text|title|toast|email|notification|sort|filter|format|limit|date|locale|avatar|category|categories|auth|login|tokens?|database|table|config|setting|settings|env|delete|query|route|payment|webhook|cron|password|account|server|guard|middleware|session|admin|production|credentials|user)\b/i;
const PATH = /(?:[\w.@-]+\/)+[\w.@-]+|\b[\w-]+\.(?:tsx?|jsx?|cjs|mjs|json|md|css|prisma)\b/g;
const TEST_DIR = /^(__tests__|__mocks__|tests?|e2e|fixtures?)$/i;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/i;
const STOPWORDS = new Set(['that', 'this', 'with', 'from', 'when', 'then', 'only', 'never', 'must', 'which', 'what', 'does', 'should', 'have', 'will', 'there', 'their', 'into', 'they', 'than', 'each', 'more']);

export type GuessScope = 'test' | 'data' | 'product';

const isTestPath = (raw: string): boolean => {
  const slashed = raw.replace(/\\/g, '/');
  if (slashed.split('/').includes('..')) return false;
  const parts = posix.normalize(slashed).split('/');
  return parts.slice(0, -1).some((part) => TEST_DIR.test(part)) || TEST_FILE.test(parts[parts.length - 1]);
};

export function guessScope(text: string): GuessScope {
  const paths = text.match(PATH) ?? [];
  if (PRODUCT_WORDS.test(text.replace(PATH, ' ').replace(DATA_PHRASES, ' '))) return 'product';
  if (paths.length) return paths.every(isTestPath) ? 'test' : 'product';
  return DATA_WORDS.test(text) ? 'data' : 'product';
}

const contentWords = (text: string): Set<string> => new Set((normalise(text).match(/[a-z0-9]+/g) ?? []).filter((word) => word.length > 3 && !STOPWORDS.has(word)));

export function sharesWords(a: string, b: string, min = 2): boolean {
  const left = contentWords(a);
  let shared = 0;
  for (const word of contentWords(b)) if (left.has(word)) shared += 1;
  return shared >= min;
}

export function quoteFound(source: string | null | undefined, quote: string): boolean {
  const wanted = normalise(quote).replace(/^[-*\s]+/, '');
  if (wanted.length < MIN_QUOTE || !source) return false;
  return normalise(source).includes(wanted);
}

const ARTIFACT_FILE = /\.(md|html)$/i;
const PRIVATE_PART = /^(ledger|decision|prompt|status)/i;

/** Only *.md and *.html artifacts of the blackboard are sources; ledger, decisions, prompts and status are not. */
export function artifactAllowed(ref: string): boolean {
  const parts = ref.replace(/\\/g, '/').split('/').filter(Boolean);
  const file = parts.at(-1) ?? '';
  return ARTIFACT_FILE.test(file) && !parts.some((part) => part === '..' || PRIVATE_PART.test(part));
}

/**
 * The home-relative paths a code ref may name, in the order to try: an absolute path inside home, `~/`, the path as
 * given, the projects folder, then each `wt-<n>-*` worktree of the ticket. An absolute path outside home names none.
 */
export function codePaths(ref: string, key: string, home: string, folders: string[]): string[] {
  const flat = ref.replace(/\\/g, '/');
  const root = home.replace(/\\/g, '/').replace(/\/$/, '');
  if (flat.startsWith('~/')) return [flat.slice(2)];
  if (flat.startsWith('/')) return flat.startsWith(`${root}/`) ? [flat.slice(root.length + 1)] : [];
  const n = /-(\d+)$/.exec(key)?.[1];
  const worktrees = n ? folders.filter((folder) => folder.startsWith(`wt-${n}-`)).map((folder) => `projects/${folder}/${flat}`) : [];
  return [...new Set([flat, `projects/${flat}`, ...worktrees])];
}

export interface GuessJob { ticketKey: string; n: number; answer: 'keep' | 'change'; text: string | null; quote: GuessQuote; approvedBy?: string | null }
export interface GuessRun { key: string; decisions: Array<{ n: number; status: string; text: string }> }

export interface DuetGuessDeps {
  acText(key: string): Promise<string | null>;
  /** The contract page found for the ticket's sprint, when the ref names that page; null for any other page. */
  contractText(key: string, ref: string): Promise<{ text: string; id: string; version: number; title: string } | null>;
  artifactText(key: string, ref: string): Promise<string | null>;
  /** The AC and description of the ticket's parent epic. */
  epicText?(key: string): Promise<string | null>;
  /** A docs file (.md or .html) of the developer's workspace. */
  docsText?(ref: string): Promise<string | null>;
  /** The lines around path:line of a code file in the developer's workspace or the ticket's worktrees. */
  codeText?(key: string, path: string, line: number): Promise<string | null>;
  run(key: string): Promise<(GuessRun & Record<string, unknown>) | null>;
  confirm(run: GuessRun & Record<string, unknown>, ns: number[], auto: string): Promise<unknown>;
  answerTicket(key: string, text: string): Promise<unknown>;
  askDeveloper(key: string, n: number, why: string): Promise<unknown>;
  /** A change is never applied by Duet: the developer confirms it first. */
  askChange(job: GuessJob, source: string): Promise<unknown>;
  autoRule?(key: string): Promise<{ id: string; rule: string } | null>;
  /** Writes the ticket's Jira AC text where Duet can read it; returns the file path. */
  saveAc?(key: string, text: string): Promise<string | null>;
}

export interface GuessOutcome { ok: boolean; result: string }

export class DuetGuess {
  private readonly shownAc = new Set<string>();

  constructor(private readonly deps: DuetGuessDeps) {}

  async source(job: GuessJob): Promise<{ text: string | null; label: string }> {
    const { source, ref } = job.quote;
    if (source === 'ac') return { text: await this.deps.acText(job.ticketKey), label: `ac ${job.ticketKey}` };
    if (source === 'contract') {
      const page = await this.deps.contractText(job.ticketKey, ref);
      return { text: page?.text ?? null, label: page ? `contract ${page.id} v${page.version}` : `contract ${ref}` };
    }
    if (source === 'epic') return { text: this.deps.epicText ? await this.deps.epicText(job.ticketKey) : null, label: `epic of ${job.ticketKey}` };
    const file = ref.replace(/:\d+(?:-\d+)?$/, '');
    if (source === 'docs') {
      if (!artifactAllowed(file)) return { text: null, label: `docs ${ref} (only .md and .html files)` };
      return { text: this.deps.docsText ? await this.deps.docsText(file) : null, label: `docs ${file}` };
    }
    if (source === 'code') {
      const match = /^(.+):(\d+)(?:-\d+)?$/.exec(ref);
      if (!match || match[1].split(/[\\/]/).includes('..')) return { text: null, label: `code ${ref} (needs path:line)` };
      return { text: this.deps.codeText ? await this.deps.codeText(job.ticketKey, match[1], Number(match[2])) : null, label: `code ${ref}` };
    }
    if (!artifactAllowed(file)) return { text: null, label: `artifact ${ref} (only .md and .html artifacts; ledger, decisions, prompts and status are not sources)` };
    return { text: await this.deps.artifactText(job.ticketKey, file), label: `artifact ${file}` };
  }

  async run(job: GuessJob): Promise<GuessOutcome> {
    const run = await this.deps.run(job.ticketKey);
    if (!run) {
      await this.deps.askDeveloper(job.ticketKey, job.n, 'the ticket has no ledger on this DOCK');
      return { ok: false, result: `No ledger for ${job.ticketKey}` };
    }
    const decision = run.decisions.find((item) => item.n === job.n);
    if (!decision) return { ok: false, result: `D-${job.n} is not a decision of ${job.ticketKey}` };
    const found = await this.source(job).catch(() => ({ text: null, label: `${job.quote.source} ${job.quote.ref}` }));
    const echo = normalise(decision.text).includes(normalise(job.quote.text).replace(/^[-*\s]+/, ''));
    if (echo || !quoteFound(found.text, job.quote.text)) {
      const why = echo ? 'the quote repeats the decision itself' : found.text === null ? `${found.label} could not be read` : `the quote is not in ${found.label}`;
      const retry = `${job.ticketKey}:${job.n}`;
      if (!echo && found.text && job.quote.source === 'ac' && this.deps.saveAc && !this.shownAc.has(retry)) {
        const file = await this.deps.saveAc(job.ticketKey, found.text).catch(() => null);
        if (file) {
          this.shownAc.add(retry);
          return { ok: false, result: `No source for D-${job.n}: ${why}. The Jira AC text is in ${file}: quote a line from it verbatim and send the guess again` };
        }
      }
      await this.deps.askDeveloper(job.ticketKey, job.n, why);
      return { ok: false, result: `No source for D-${job.n}: ${why}` };
    }
    if (job.answer === 'keep') {
      await this.deps.confirm(run, [job.n], `Duet: ${found.label}`);
      return { ok: true, result: `Kept D-${job.n} (Duet: ${found.label})` };
    }
    if (job.approvedBy !== 'developer') {
      const scope = guessScope(`${decision.text} ${job.text ?? ''}`);
      const rule = scope !== 'product' && job.quote.source === 'ac' && sharesWords(job.text ?? '', job.quote.text) && this.deps.autoRule ? await this.deps.autoRule(job.ticketKey).catch(() => null) : null;
      if (!rule) {
        await this.deps.askChange(job, found.label);
        return { ok: true, result: `Asked the developer to confirm the change of D-${job.n} (${found.label})` };
      }
      const auto = `D-${job.n}: change to: ${job.text}\nSource (${found.label}): "${job.quote.text}"\nPolicy (${scope} scope): ${rule.rule}\nConfirmed by Duet under that policy; the owner was not asked.`;
      await this.deps.answerTicket(job.ticketKey, auto);
      return { ok: true, result: `Changed D-${job.n} by policy (${scope} scope, ${found.label}): ${rule.rule}` };
    }
    const text = `D-${job.n}: change to: ${job.text}\nSource (${found.label}): "${job.quote.text}"\nConfirmed by the developer in Duet.`;
    await this.deps.answerTicket(job.ticketKey, text);
    return { ok: true, result: `Changed D-${job.n} (developer confirmed, ${found.label})` };
  }
}
