import { approvalCount, type ChecksState, type PullRequestSignal } from './pr-signals';
import type { QaRun, QaTestedHeads } from './qa-local';
import { uatPassed } from './duet-plan';
import { partialMissing } from './qa-run-extras';

export interface GateResult { ok: boolean; reason: string | null; detail?: unknown }
export type ImpactResult = { status: 'pass' | 'hit' | 'unknown'; hits: Array<{ ticketKey: string; files: string[]; acLines: string[] }> };

export interface TicketPull { url: string; status: string; owner: string; repo: string; number: number; title?: string; headBranch?: string }
export interface PullLive { state: 'open' | 'merged' | 'closed'; draft: boolean; headSha: string; mergedAt: string | null; mergeSha?: string | null }

export interface ConductorGatesDeps {
  /** Every pull request of a ticket, read fresh; `complete` is false when one could not be read. */
  ticketPulls(key: string): Promise<{ prs: TicketPull[]; complete: boolean }>;
  /** The GitHub owners of the repositories set in Settings; a merge outside them is refused. */
  owners(): Promise<string[]>;
  pull(owner: string, repo: string, number: number): Promise<PullLive>;
  conflict(owner: string, repo: string, number: number): Promise<boolean>;
  signal(owner: string, repo: string, number: number, headSha: string): Promise<PullRequestSignal>;
  /** The tickets whose BE has to merge first: Jira "is blocked by" and the BE ticket an FE ticket tests. */
  blockers(key: string): Promise<string[]>;
  impact(key: string, prs: string[]): Promise<ImpactResult>;
  latestRun(key: string): QaRun | null;
  /** The BE and FE commits a QA run tested. */
  testedHeads(key: string, runId: string): QaTestedHeads;
  /** Whether commit `head` contains commit `base` in the repository. */
  contains(owner: string, repo: string, base: string, head: string): Promise<boolean>;
  deployed(key: string): Promise<{ ready: boolean; summary: string }>;
  /** Whether a docs-sync pull request of the bot is left out (Settings › Sous flow › Aturan). */
  ignoreDocsSync(): Promise<boolean>;
  isDocsSync(pull: TicketPull): boolean;
  /** A pull request with its author, title, requested reviewers and GitHub's mergeable answer (null while GitHub computes it). */
  docsPull(owner: string, repo: string, number: number): Promise<DocsPull>;
  /** Repo-relative paths a pull request changes; null when GitHub cannot be read. */
  files(owner: string, repo: string, number: number): Promise<string[] | null>;
  isDocsPath(file: string): boolean;
  /** The GitHub login of the token's account: the developer. */
  me(): Promise<string>;
  /** The ticket's Jira labels now; a move back to UAT MERGED needs them. */
  labels?(key: string): Promise<string[]>;
  /** The ticket's Jira status now; a move to UAT CHECK needs it, so a ticket past UAT CHECK is never pulled back. */
  statusNow?(key: string): Promise<string | null>;
  approvalsNeeded?(key: string, pulls: TicketPull[]): Promise<number>;
  partialRun?(key: string, runId: string): number;
}

export interface DocsPull extends PullLive { author: string; title: string; reviewers: string[]; mergeable: boolean | null }

export const DOCS_SYNC_BOT = 'github-actions[bot]';
const DOCS_SYNC_TITLE = /^docs: sync for #(\d+)/i;

export const STATUS_TARGETS = ['UAT MERGED', 'UAT CHECK', 'Ready for Production'] as const;
export const QA_PASS = 'LOLOS';
const SETUP_BLOCK = /^(?:skipped:\s*)?\[(?:AKUN_KEDUA|DATA_PRASYARAT)\]/i;
/** A run that may move a ticket to UAT CHECK: LOLOS, or no failed TC with every blocked TC needing a test account or test data. */
export const passesForUatCheck = (run: { verdict: string | null; failed: number; blocked: number; tcs: Array<{ state: string; note: string | null }> }) => {
  if (run.verdict === QA_PASS) return true;
  const blocked = run.tcs.filter((tc) => tc.state === 'blocked');
  return run.verdict === 'ESCALATED' && run.failed === 0 && blocked.length > 0 && blocked.length === run.blocked && blocked.every((tc) => SETUP_BLOCK.test(tc.note ?? ''));
};
/** The UAT QA bot's label for a ticket that waits on another one: it stays in UAT CHECK. */
export const QA_WAIT_DEPENDENCY = 'QA-WAIT-DEPENDENCY';
/** The Jira statuses Duet may move a ticket to UAT CHECK from; UAT TESTED and later are never moved back. */
const UAT_CHECK_FROM = ['UAT MERGED', 'UAT BUG / Improvement'];
/** The QA result labels a move to UAT CHECK clears, so UAT QA tests the ticket again. */
export const pastUatMerged = (status: string | null | undefined) => /^\s*(uat\s*check|uat\s*tested|ready\s*for\s*production|done)\s*$/i.test(status ?? '');
export const qaResultLabels = (labels: string[]) => labels.filter((label) => label.startsWith('QA-'));
export const labelsToClear = (labels: string[], addedAt: Map<string, number>, runStartedAt: number) => qaResultLabels(labels).filter((label) => (addedAt.get(label) ?? 0) < runStartedAt);
const PULL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#]|$)/;
const WIB_OFFSET_MS = 7 * 3600 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const parsePull = (url: string) => {
  const match = PULL.exec(url);
  if (!match || [match[1], match[2]].some((part) => part.includes('..') || /^\.+$/.test(part))) return null;
  const [owner, repo, number] = [match[1], match[2], Number(match[3])];
  return { url: `https://github.com/${owner}/${repo}/pull/${number}`, owner, repo, number };
};
const sameUrl = (url: string) => parsePull(url)?.url.toLowerCase() ?? null;

const label = (pull: { repo: string; number: number }, side: 'be' | 'fe' | null) => `${side ? side.toUpperCase() : pull.repo} #${pull.number}`;
const isOpen = (status: string) => status === 'open' || status === 'draft';

/** "01 Dec 09:10" in WIB. */
export function wibStamp(time: number): string {
  const date = new Date(time + WIB_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getUTCDate())} ${MONTHS[date.getUTCMonth()]} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

/** BE or FE from a repository name or a pull request link; null when the name says neither, so the merge waits for a person. */
export function prSide(repoOrUrl: string): 'be' | 'fe' | null {
  const pull = parsePull(repoOrUrl);
  if (!pull && /^https?:/i.test(repoOrUrl)) return null;
  const repo = (pull ? pull.repo : repoOrUrl.split('/').pop() ?? '').toLowerCase();
  if (!repo) return null;
  if (/(^|[-_.])(backend|be|api|server)$/.test(repo) || /backend/.test(repo)) return 'be';
  if (/(^|[-_.])(frontend|fe|web|widget|dashboard)$/.test(repo) || /frontend/.test(repo)) return 'fe';
  return null;
}

const checksText = (checks: ChecksState) => (checks === 'none' ? 'no checks' : `CI ${checks}`);

/** The code rules a Duet merge or status move has to pass; a refusal says why in one line. */
export class ConductorGates {
  constructor(private readonly deps: ConductorGatesDeps) {}

  prSide(url: string): 'be' | 'fe' | null {
    return prSide(url);
  }

  /** The newest merge time over the ticket's merged pull requests, or null. */
  async lastMergeAt(key: string): Promise<Date | null> {
    const { prs } = await this.deps.ticketPulls(key);
    let latest: number | null = null;
    for (const pr of prs.filter((item) => item.status === 'merged')) {
      const live = await this.deps.pull(pr.owner, pr.repo, pr.number);
      const at = live.mergedAt ? Date.parse(live.mergedAt) : NaN;
      if (Number.isFinite(at) && (latest === null || at > latest)) latest = at;
    }
    return latest === null ? null : new Date(latest);
  }

  /**
   * Why the BE and FE commits a QA run tested lack a merged pull request of the ticket, as "tested FE 304e0b5d6 lacks #1349";
   * null when they contain every one. A docs-sync pull request is left out like at UAT MERGED. Throws when GitHub cannot tell.
   */
  async readyHold(key: string, prUrls: string[]): Promise<string | null> {
    const run = this.deps.latestRun(key);
    if (!run) return 'no local QA run yet';
    if (run.state === 'running') return `local QA ${run.runId} is still running`;
    if (!passesForUatCheck(run)) return `latest local QA ${run.runId} is ${run.verdict ?? 'without a verdict'}`;
    const heads = this.deps.testedHeads(key, run.runId);
    for (const url of prUrls) {
      const match = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(url);
      const side = prSide(url);
      const tested = side ? heads[side] : null;
      if (!match || !side || !tested || /widget/i.test(match[2])) continue;
      const live = await this.deps.pull(match[1], match[2], Number(match[3]));
      if (live.headSha && !live.headSha.startsWith(tested) && !tested.startsWith(live.headSha)) return `local QA ${run.runId} tested ${side.toUpperCase()} ${tested.slice(0, 9)}, the PR head is ${live.headSha.slice(0, 9)} now`;
    }
    return null;
  }

  async testedGap(key: string, run: QaRun): Promise<string | null> {
    const read = await this.deps.ticketPulls(key);
    if (!read.complete) throw new Error('could not read every pull request');
    const counted = (await this.deps.ignoreDocsSync()) ? read.prs.filter((pr) => !this.deps.isDocsSync(pr)) : read.prs;
    const heads = this.deps.testedHeads(key, run.runId);
    for (const pr of counted.filter((item) => item.status === 'merged')) {
      const side = prSide(pr.url);
      if (!side || /widget/i.test(pr.repo)) continue;
      const tested = heads[side];
      if (!tested) return `QA run does not record the ${side.toUpperCase()} commit it tested`;
      const live = await this.deps.pull(pr.owner, pr.repo, pr.number);
      if (!live.mergeSha) return `no merge commit for ${label(pr, side)}`;
      if (!(await this.deps.contains(pr.owner, pr.repo, live.mergeSha, tested))) return `tested ${side.toUpperCase()} ${tested} lacks #${pr.number}`;
    }
    return null;
  }

  /**
   * Every pull request open, not a draft, without a conflict, CI passing and approved; an FE pull request only once every
   * BE pull request of the ticket, of its blocker tickets and of `dependsOn` is merged or merges first in this job; the impact
   * check passing unless the developer chose Merge anyway. `detail.order` is the merge order: BE first, then FE.
   */
  async mergeGate(key: string, prs: string[], opts: { override?: 'impact' | 'approvals' | null; dependsOn?: string[]; overrideSha?: string | null } = {}): Promise<GateResult> {
    if (!prs.length) return { ok: false, reason: 'no pull request to merge' };
    const pulls = [];
    for (const url of prs) {
      const pull = parsePull(url);
      if (!pull) return { ok: false, reason: `not a pull request link: ${url}` };
      const side = prSide(url);
      if (!side) return { ok: false, reason: `cannot tell whether ${pull.repo} #${pull.number} is BE or FE; say which` };
      pulls.push({ ...pull, side });
    }
    const owners = new Set((await this.deps.owners()).map((owner) => owner.toLowerCase()));
    const outside = pulls.find((pull) => !owners.has(pull.owner.toLowerCase()));
    if (outside) return { ok: false, reason: `${outside.owner}/${outside.repo} is outside the GitHub owners set in Settings` };
    const own = await this.deps.ticketPulls(key);
    if (!own.complete) return { ok: false, reason: `could not read every pull request of ${key}` };
    const listed = new Set(own.prs.map((pr) => sameUrl(pr.url)).filter(Boolean));
    const stranger = pulls.find((pull) => !listed.has(pull.url.toLowerCase()));
    if (stranger) return { ok: false, reason: `${stranger.repo} #${stranger.number} is not a pull request of ${key}` };
    const toMerge: Array<(typeof pulls)[number] & { headSha: string }> = [];
    let needed: number | null = null;
    for (const pull of pulls) {
      const live = await this.deps.pull(pull.owner, pull.repo, pull.number);
      const name = label(pull, pull.side);
      if (live.state === 'merged') continue;
      if (live.state === 'closed') return { ok: false, reason: `${name} is closed` };
      if (live.draft) return { ok: false, reason: `${name} is a draft` };
      if (await this.deps.conflict(pull.owner, pull.repo, pull.number)) return { ok: false, reason: `${name} has a conflict`, detail: { conflict: pull } };
      const signal = await this.deps.signal(pull.owner, pull.repo, pull.number, live.headSha);
      if (signal.checks !== 'passing') return { ok: false, reason: `${checksText(signal.checks)} on ${name}` };
      if (signal.reviewDecision === 'changes_requested') return { ok: false, reason: `${name} is waiting on requested changes` };
      needed ??= this.deps.approvalsNeeded ? await this.deps.approvalsNeeded(key, own.prs) : 1;
      const approvals = approvalCount(signal, needed);
      if (!approvals.complete && !(opts.override === 'approvals' && opts.overrideSha && opts.overrideSha === live.headSha)) {
        const detail = { approvals: { ...approvals, reviewers: signal.approvals ?? [] } };
        return { ok: false, reason: approvals.have ? `${name} has ${approvals.have} / ${approvals.needed} approvals` : `${name} is not approved`, detail };
      }
      toMerge.push({ ...pull, headSha: live.headSha });
    }
    if (toMerge.some((pull) => pull.side === 'fe')) {
      const inJob = new Set(pulls.filter((pull) => pull.side === 'be').map((pull) => pull.url.toLowerCase()));
      const tickets = [key, ...new Set([...(await this.deps.blockers(key)), ...(opts.dependsOn ?? [])].filter((ticket) => ticket !== key))];
      for (const ticket of tickets) {
        const read = await this.deps.ticketPulls(ticket);
        if (!read.complete) return { ok: false, reason: `could not read every pull request of ${ticket}` };
        const waiting = read.prs.find((pr) => isOpen(pr.status) && prSide(pr.url) === 'be' && !this.deps.isDocsSync(pr) && !inJob.has(sameUrl(pr.url) ?? pr.url));
        if (waiting) return { ok: false, reason: `FE waits for BE ${ticket === key ? '' : `${ticket} `}#${waiting.number}` };
      }
    }
    if (toMerge.length) {
      const impact = await this.deps.impact(key, prs);
      if (impact.status === 'unknown') return { ok: false, reason: 'impact check could not run' };
      if (impact.status === 'hit' && opts.override !== 'impact') return { ok: false, reason: `impact ${[...new Set(impact.hits.map((hit) => hit.ticketKey))].join(', ')}`, detail: { impact } };
    }
    const order = [...toMerge.filter((pull) => pull.side === 'be'), ...toMerge.filter((pull) => pull.side === 'fe')];
    return { ok: true, reason: null, detail: { order } };
  }

  /**
   * A docs-sync pull request of the bot, merged without an approval: opened by github-actions[bot] as "docs: sync for #N",
   * open, not a draft, asking the developer's review, changing only docs files, its source #N merged, no conflict and CI
   * not failing. `detail` is the pull request with the head commit the gate saw.
   */
  async docsSyncGate(url: string): Promise<GateResult> {
    const pull = parsePull(url);
    if (!pull) return { ok: false, reason: `not a pull request link: ${url}` };
    const name = `${pull.repo} #${pull.number}`;
    const owners = new Set((await this.deps.owners()).map((owner) => owner.toLowerCase()));
    if (!owners.has(pull.owner.toLowerCase())) return { ok: false, reason: `${pull.owner}/${pull.repo} is outside the GitHub owners set in Settings` };
    const live = await this.deps.docsPull(pull.owner, pull.repo, pull.number);
    if (live.author.toLowerCase() !== DOCS_SYNC_BOT) return { ok: false, reason: `${name} is not opened by ${DOCS_SYNC_BOT}` };
    const source = DOCS_SYNC_TITLE.exec(live.title);
    if (!source) return { ok: false, reason: `${name} is not titled "docs: sync for #N"` };
    if (live.state === 'merged') return { ok: false, reason: `${name} is already merged` };
    if (live.state === 'closed') return { ok: false, reason: `${name} is closed` };
    if (live.draft) return { ok: false, reason: `${name} is a draft` };
    const me = (await this.deps.me()).toLowerCase();
    if (!me || !live.reviewers.some((login) => login.toLowerCase() === me)) return { ok: false, reason: `${name} does not ask your review` };
    const files = await this.deps.files(pull.owner, pull.repo, pull.number);
    if (files === null) return { ok: false, reason: `could not read the files of ${name}` };
    if (!files.length) return { ok: false, reason: `${name} changes no file` };
    const other = files.find((file) => !this.deps.isDocsPath(file));
    if (other) return { ok: false, reason: `${name} changes ${other}, not a docs file` };
    if ((await this.deps.pull(pull.owner, pull.repo, Number(source[1]))).state !== 'merged') return { ok: false, reason: `source #${source[1]} of ${name} is not merged` };
    if (live.mergeable === false) return { ok: false, reason: `${name} has a conflict` };
    if (live.mergeable !== true) return { ok: false, reason: `GitHub has not decided whether ${name} can merge` };
    const signal = await this.deps.signal(pull.owner, pull.repo, pull.number, live.headSha);
    if (signal.checks === 'failing') return { ok: false, reason: `CI failing on ${name}` };
    return { ok: true, reason: null, detail: { ...pull, headSha: live.headSha } };
  }

  /**
   * UAT MERGED once every counted pull request is merged. UAT CHECK and Ready for Production once the newest QA run is a
   * finished LOLOS (not smoke) that started after the last merge and tested commits holding every merged pull request;
   * UAT CHECK also needs the merge deployed to UAT.
   */
  async statusGate(key: string, target: string, inPlace = false): Promise<GateResult> {
    const status = STATUS_TARGETS.find((item) => item.toLowerCase() === String(target ?? '').trim().toLowerCase());
    if (!status) return { ok: false, reason: `${target} is not a status Duet may move to` };
    if (status === 'UAT MERGED') {
      if (this.deps.labels) {
        const labels = await this.deps.labels(key).catch(() => null);
        if (!labels) return { ok: false, reason: `the labels of ${key} could not be read: a move back to UAT MERGED needs them` };
        if (labels.includes(QA_WAIT_DEPENDENCY)) return { ok: false, reason: `${key} has ${QA_WAIT_DEPENDENCY}: it stays in UAT CHECK; push the ticket it waits on instead` };
      }
      const read = await this.deps.ticketPulls(key);
      if (!read.complete) return { ok: false, reason: 'could not read every pull request' };
      const counted = (await this.deps.ignoreDocsSync()) ? read.prs.filter((pr) => !this.deps.isDocsSync(pr)) : read.prs;
      const open = counted.find((pr) => isOpen(pr.status));
      if (open) return { ok: false, reason: `${label(open, prSide(open.url))} is not merged` };
      if (!counted.some((pr) => pr.status === 'merged')) return { ok: false, reason: 'no merged pull request' };
      return { ok: true, reason: null };
    }
    if (status === 'UAT CHECK' && this.deps.statusNow) {
      const now = await this.deps.statusNow(key).catch(() => null);
      if (!now) return { ok: false, reason: `the status of ${key} could not be read: a move to UAT CHECK needs it` };
      if (inPlace) {
        if (now.trim().toLowerCase() !== 'uat check') return { ok: false, reason: `${key} is in ${now}: its QA labels are cleared only in UAT CHECK` };
      } else if (!UAT_CHECK_FROM.some((from) => from.toLowerCase() === now.trim().toLowerCase())) return { ok: false, reason: `${key} is in ${now}: Duet moves to UAT CHECK only from ${UAT_CHECK_FROM.join(' or ')}` };
    }
    if (status === 'Ready for Production' && this.deps.labels && this.deps.statusNow) {
      const [labels, now] = await Promise.all([this.deps.labels(key).catch(() => null), this.deps.statusNow(key).catch(() => null)]);
      if (labels && now && uatPassed({ status: now, labels })) return { ok: true, reason: null };
    }
    const run = this.deps.latestRun(key);
    if (!run) return { ok: false, reason: 'no QA run' };
    if (run.smoke) return { ok: false, reason: 'latest QA run is a smoke run' };
    const missing = (this.deps.partialRun ?? partialMissing)(key, run.runId);
    if (missing) return { ok: false, reason: `latest QA run is a partial run: ${missing} TC without a spec` };
    if (run.state !== 'done') return { ok: false, reason: `latest QA run is ${run.state}` };
    if (!(status === 'UAT CHECK' ? passesForUatCheck(run) : run.verdict === QA_PASS)) return { ok: false, reason: `latest QA run is ${run.verdict ?? 'without a verdict'}` };
    const merged = await this.lastMergeAt(key);
    if (!merged) return { ok: false, reason: 'no merged pull request' };
    const started = Date.parse(run.startedAt ?? '');
    if (!Number.isFinite(started)) return { ok: false, reason: 'latest QA run has no start time' };
    if (started <= merged.getTime()) return { ok: false, reason: `latest QA run ${wibStamp(started)} is older than merge ${wibStamp(merged.getTime())}` };
    const gap = await this.testedGap(key, run);
    if (gap) return { ok: false, reason: `latest QA run ${wibStamp(started)}: ${gap}` };
    if (status === 'UAT CHECK') {
      const deploy = await this.deps.deployed(key);
      if (!deploy.ready) return { ok: false, reason: `not deployed to UAT: ${deploy.summary}` };
    }
    return { ok: true, reason: null };
  }
}
