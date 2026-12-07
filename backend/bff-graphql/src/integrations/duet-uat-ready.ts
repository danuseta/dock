import { parsePull, passesForUatCheck, wibStamp } from './conductor-gates';
import type { DuetSayAction } from './duet-protocol';
import { samePath } from './impact-check';
import type { QaRun } from './qa-local';

export interface MergedPull { url: string; number: number; repo: string; mergedAt: string }

export interface UatReadyDeps {
  /** The developer's Jira tickets. */
  tickets(): Promise<Array<{ key: string; status: string | null }>>;
  /** The newest QA run by run folder name, the one the status gate reads. */
  latestRun(key: string): QaRun | null;
  /** The status gate's newest merge time of the ticket's own pull requests. */
  lastMergeAt(key: string): Promise<Date | null>;
  /** The status gate's reason the run's tested commits lack a merged pull request of the ticket, or null. */
  testedGap(key: string, run: QaRun): Promise<string | null>;
  /** The merged pull requests of the ticket. */
  pulls(key: string): Promise<string[]>;
  /** The newest merged pull requests of a repository. */
  mergedPulls(owner: string, repo: string): Promise<MergedPull[]>;
  /** Repo-relative paths a pull request changes; null when GitHub cannot be read. */
  changedFiles(url: string): Promise<string[] | null>;
}

export type UatReadyKind = 'ready' | 'rerun' | 'not-ready';
export interface UatReadyRow { key: string; kind: UatReadyKind; runId: string | null; why: string }

export const UAT_MERGED = 'UAT MERGED';
const RUNNING = new Set(['running', 'preparing', 'waiting']);
/** The FE pair statuses that let a BE ticket following it move: the FE ticket is already at or past UAT CHECK. */
const FE_AHEAD = new Set(['UAT CHECK', 'UAT TESTED', 'READY FOR PRODUCTION', 'DONE']);

const total = (run: QaRun) => run.tcs.length || run.passed + run.failed + run.blocked;
const stamp = (run: QaRun) => {
  const at = Date.parse(run.startedAt ?? '');
  return Number.isFinite(at) ? wibStamp(at) : run.runId;
};
const reasonOf = (run: QaRun) => run.tcs.find((tc) => (tc.state === 'blocked' || tc.state === 'failed') && tc.note)?.note ?? run.error ?? run.rule ?? 'no reason in the run summary';

export class UatReady {
  constructor(private readonly deps: UatReadyDeps) {}

  /** Every UAT MERGED ticket of the developer, sorted by key, with whether it may move to UAT CHECK now. */
  async report(): Promise<UatReadyRow[]> {
    const tickets = await this.deps.tickets();
    const statuses = new Map(tickets.map((ticket) => [ticket.key.toUpperCase(), String(ticket.status ?? '').trim().toUpperCase()]));
    const keys = tickets.filter((ticket) => statuses.get(ticket.key.toUpperCase()) === UAT_MERGED).map((ticket) => ticket.key).sort();
    const merged = new Map<string, Promise<MergedPull[]>>();
    const mergedPulls = (owner: string, repo: string) => {
      const id = `${owner}/${repo}`.toLowerCase();
      if (!merged.has(id)) merged.set(id, this.deps.mergedPulls(owner, repo));
      return merged.get(id)!;
    };
    const rows: UatReadyRow[] = [];
    for (const key of keys) {
      try {
        rows.push(await this.classify(key, mergedPulls, statuses));
      } catch (error) {
        rows.push({ key, kind: 'not-ready', runId: null, why: `readiness check failed: ${error instanceof Error ? error.message : 'unknown error'}` });
      }
    }
    return rows;
  }

  private async classify(key: string, mergedPulls: (owner: string, repo: string) => Promise<MergedPull[]>, statuses: Map<string, string>): Promise<UatReadyRow> {
    const run = this.deps.latestRun(key);
    if (!run) return { key, kind: 'not-ready', runId: null, why: 'no QA run' };
    const notReady = (why: string): UatReadyRow => ({ key, kind: 'not-ready', runId: run.runId, why });
    const when = stamp(run);
    if (RUNNING.has(run.state)) return notReady(`QA run ${when} is still running`);
    if (run.state === 'failed') return notReady(`QA run ${when} was cut off: ${run.error ?? 'no status line'}`);
    if (run.smoke) return notReady(`QA run ${when} is a smoke run`);
    if (!run.verdict) return notReady(`QA run ${when} was cut off: no status line`);
    if (run.verdict === 'REVISION') return notReady(`REVISION ${run.failed}/${total(run)} failed (QA run ${when})`);
    if (!passesForUatCheck(run)) return notReady(`${run.verdict}: ${reasonOf(run)} (QA run ${when})`);
    const fe = run.verdict === 'FOLLOWS_FE' ? run.followsFe?.key.toUpperCase() ?? null : null;
    if (run.verdict === 'FOLLOWS_FE') {
      if (!fe) return notReady(`FOLLOWS_FE without the FE ticket (QA run ${when})`);
      const feStatus = statuses.get(fe);
      if (!feStatus || !FE_AHEAD.has(feStatus)) return notReady(`follows ${fe}, which is ${feStatus ?? 'not one of your tickets'}`);
    }
    const started = Date.parse(run.startedAt ?? '');
    if (!Number.isFinite(started)) return notReady(`QA run ${run.runId} has no start time`);
    const lastMerge = await this.deps.lastMergeAt(key);
    if (!lastMerge) return notReady('no merged pull request');
    const rerun = (why: string): UatReadyRow => ({ key, kind: 'rerun', runId: run.runId, why });
    if (started <= lastMerge.getTime()) return rerun(`QA run ${when} is older than its own merge ${wibStamp(lastMerge.getTime())}`);
    const gap = await this.deps.testedGap(key, run);
    if (gap) return rerun(gap);
    const own = await this.deps.pulls(key);
    const ownUrls = new Set(own.map((url) => url.toLowerCase()));
    const repos = new Map<string, { owner: string; repo: string }>();
    for (const url of own) {
      const pull = parsePull(url);
      if (pull) repos.set(`${pull.owner}/${pull.repo}`.toLowerCase(), pull);
    }
    let ownFiles: string[] | null = null;
    for (const { owner, repo } of repos.values()) {
      const later = (await mergedPulls(owner, repo))
        .filter((pr) => !ownUrls.has(pr.url.toLowerCase()) && Date.parse(pr.mergedAt) > started)
        .sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt));
      for (const pr of later) {
        if (ownFiles === null) {
          const files: string[] = [];
          for (const url of own) {
            const changed = await this.deps.changedFiles(url);
            if (changed === null) return notReady(`could not read the files of ${url}`);
            files.push(...changed);
          }
          ownFiles = files;
        }
        const changed = await this.deps.changedFiles(pr.url);
        if (changed === null) return notReady(`could not read the files of ${pr.repo} #${pr.number}, merged after QA run ${when}`);
        const shared = changed.find((file) => ownFiles!.some((mine) => samePath(mine, file)));
        if (shared) return rerun(`QA run ${when} was before ${pr.repo} #${pr.number} merged ${wibStamp(Date.parse(pr.mergedAt))}, which changed ${shared}`);
      }
    }
    const result = fe ? `follows ${fe} (${statuses.get(fe)})` : run.verdict === 'LOLOS' ? 'LOLOS' : `0 failed, ${run.blocked} blocked on dependency/test account/data/timeout`;
    return { key, kind: 'ready', runId: run.runId, why: `QA ${result} ${run.passed}/${total(run)} ${when}, nothing merged on it after` };
  }
}

/** The set and the run ids: a new message goes out only when this changes. */
export const uatReadySignature = (rows: UatReadyRow[]) => rows.map((row) => `${row.key}:${row.kind}:${row.runId ?? '-'}`).join('|');

export function uatReadyFacts(rows: UatReadyRow[]): string[] {
  const label: Record<UatReadyKind, string> = { ready: 'ready for UAT CHECK', rerun: 'LOLOS but rerun QA first', 'not-ready': 'not ready' };
  return rows.map((row) => `${row.key} ${label[row.kind]}: ${row.why}`);
}

/** The grouped list and DOCK's own buttons: Move per ready ticket, Move all ready, Rerun QA per stale ticket. */
export function uatReadyMessage(rows: UatReadyRow[]): { text: string; actions: DuetSayAction[] } {
  const group = (kind: UatReadyKind) => rows.filter((row) => row.kind === kind);
  const list = (items: UatReadyRow[]) => items.map((row) => `${row.key} (${row.why})`).join('; ');
  const [ready, rerun, notReady] = [group('ready'), group('rerun'), group('not-ready')];
  const text = [
    ready.length ? `Ready to move to UAT CHECK: ${list(ready)}.` : '',
    rerun.length ? `LOLOS but rerun QA first: ${list(rerun)}.` : '',
    notReady.length ? `Not ready: ${list(notReady)}.` : '',
  ].filter(Boolean).join('\n');
  const move = (key: string) => ({ type: 'status' as const, ticketKey: key, target: 'UAT CHECK' as const });
  const actions: DuetSayAction[] = [
    ...ready.map((row) => ({ id: `uat-move-${row.key}`, label: `Move ${row.key} to UAT CHECK`, primary: true, op: move(row.key) })),
    ...(ready.length > 1 ? [{ id: 'uat-move-all', label: 'Move all ready', primary: false, ops: ready.map((row) => move(row.key)) }] : []),
    ...rerun.map((row) => ({ id: `uat-rerun-${row.key}`, label: `Rerun QA ${row.key}`, primary: false, op: { type: 'qa' as const, ticketKey: row.key, prs: [] } })),
  ];
  return { text, actions };
}
