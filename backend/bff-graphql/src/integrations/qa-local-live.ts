import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GitHubAPI } from '../datasources/GitHubAPI';
import { JiraAPI } from '../datasources/JiraAPI';
import { dockMode } from '../mode';
import { lessonsFileFor } from './lessons-hook';
import { StorageService } from '../storage/service';
import { orchestratorService } from './orchestrator';
import { orchestratorCron } from './orchestrator-cron-live';
import { chatService } from './chat';
import { QA_PASS } from './conductor-gates';
import { partialMissing } from './qa-run-extras';
import { DUET_SETTINGS_KEY, readDuetSettings } from './duet-settings';
import { conductor, conductorActive, useQaRuns } from './conductor-live';
import { RETENTION_DEFAULTS, retentionPlan } from './qa-video-retention';
import { workspaceResources } from './workspace-resources-live';
import { QA_FIX, QaAuto, RUN_ID, procReaderFrom, runnerPid, isRunVideo, isTicketKey, parseProgress, parseResults, parseTestedHeads, qaLocalRows, qaNotRunRows, readTrigger, runPullRequests, type ProcReader, type QaLocalRow, type QaNotRunRow, type QaRun, type QaTestedHeads } from './qa-local';

const storage = new StorageService();
const github = new GitHubAPI();
const jira = new JiraAPI();
const CACHE = 'qa-local';
const PULL = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/;
export const QA_SETTING = 'qaAutoRun';

/** `~/qa-local`, where `qonflo-qa-local` keeps its tests and run folders. */
export const qaDir = () => process.env.QA_LOCAL_DIR || path.join(os.homedir(), 'qa-local');
/** Where the command may be: the kit's copy first, then the older one inside the data folder. */
export const qaBinPaths = () => [path.join(os.homedir(), '.claude', 'kit', 'qa-local', 'bin', 'qonflo-qa-local'), path.join(qaDir(), 'bin', 'qonflo-qa-local')];
/** QA runs only on a workspace DOCK where the owner installed `qonflo-qa-local`; elsewhere the panel and setting stay hidden. */
export const qaAvailable = () => dockMode() === 'workspace' && qaBinPaths().some((file) => fs.existsSync(file));

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

const read = (file: string) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

const readRun = (dir: string, runId: string): QaRun | null => {
  const progress = read(path.join(dir, runId, 'progress.json'));
  if (progress !== null) return parseProgress(progress, alive);
  const results = read(path.join(dir, runId, 'results.json'));
  return results === null ? null : parseResults(results);
};

const newestProgress = (key: string): string | null => {
  if (!isTicketKey(key)) return null;
  const dir = path.join(qaDir(), 'runs', key);
  try {
    const runId = fs.readdirSync(dir).filter((name) => RUN_ID.test(name)).sort().pop();
    return runId ? read(path.join(dir, runId, 'progress.json')) : null;
  } catch {
    return null;
  }
};

const signalable = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const procReader = procReaderFrom(read);

const livePid = (key: string, proc: ProcReader, since?: Date): number | null => {
  const pid = runnerPid(newestProgress(key), key, proc, since);
  return pid !== null && signalable(pid) ? pid : null;
};

export function stopQaRunner(key: string, since?: Date, proc: ProcReader = procReader): boolean {
  const pid = livePid(key, proc, since);
  if (pid === null) return false;
  try {
    process.kill(pid, 'SIGTERM');
    return true;
  } catch {
    return false;
  }
}

export function finishedQaRuns(key: string, count: number): Array<{ run: QaRun; commit: string | null }> {
  if (!qaAvailable() || !isTicketKey(key)) return [];
  const dir = path.join(qaDir(), 'runs', key);
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((name) => RUN_ID.test(name)).sort().reverse();
  } catch {
    return [];
  }
  const out: Array<{ run: QaRun; commit: string | null }> = [];
  for (const runId of names) {
    const run = readRun(dir, runId);
    if (!run || run.state !== 'done' || run.smoke || partialMissing(key, runId) > 0) continue;
    const heads = qaTestedHeads(key, runId);
    out.push({ run, commit: heads.be || heads.fe ? `${heads.be ?? '-'}:${heads.fe ?? '-'}` : null });
    if (out.length >= count) break;
  }
  return out;
}

const lockedKeys = (proc: ProcReader): string[] => {
  try {
    return fs.readdirSync(qaDir()).filter((name) => name.startsWith('.run.lock')).flatMap((name) => {
      try {
        const text = read(path.join(qaDir(), name));
        if (text === null) return [];
        const lock = JSON.parse(text) as { key?: unknown; at?: unknown };
        if (typeof lock.key !== 'string' || !isTicketKey(lock.key)) return [];
        const pid = runnerPid(JSON.stringify({ ...lock, state: 'running', startedAt: lock.at }), lock.key, proc);
        return pid !== null && signalable(pid) ? [lock.key] : [];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
};

export function liveQaRunnerKeys(proc: ProcReader = procReader): string[] {
  if (!qaAvailable()) return [];
  try {
    const running = fs.readdirSync(path.join(qaDir(), 'runs'), { withFileTypes: true }).filter((entry) => entry.isDirectory() && isTicketKey(entry.name) && livePid(entry.name, proc) !== null).map((entry) => entry.name);
    return [...new Set([...running, ...lockedKeys(proc)])];
  } catch {
    return [];
  }
}

/**
 * The newest QA run of a ticket, from its `progress.json`, or its `results.json` for a run made before progress existed.
 * A finished smoke run is skipped (it carries no verdict), and a video removed after its sprint is no longer linked.
 */
export function latestQaRun(key: string): QaRun | null {
  if (!qaAvailable() || !isTicketKey(key)) return null;
  const dir = path.join(qaDir(), 'runs', key);
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return null;
  }
  const ids = names.filter((name) => RUN_ID.test(name)).sort().reverse();
  for (const runId of ids) {
    const run = readRun(dir, runId);
    if (!run || (run.smoke && run.state !== 'running')) continue;
    return { ...run, tcs: run.tcs.map((tc) => (tc.video && !fs.existsSync(path.join(dir, runId, tc.video)) ? { ...tc, video: null } : tc)) };
  }
  return null;
}

/** The BE and FE commits a run tested, from its results.json or summary.md. */
export function qaTestedHeads(key: string, runId: string): QaTestedHeads {
  if (!isTicketKey(key) || !RUN_ID.test(runId)) return { be: null, fe: null };
  const dir = path.join(qaDir(), 'runs', key, runId);
  return parseTestedHeads(read(path.join(dir, 'results.json')), read(path.join(dir, 'summary.md')));
}

/**
 * Tickets whose sprints are all closed: their run videos are already reviewed, so the local copies go, with Playwright's
 * pw-output (per-test videos, traces and screenshots, most of a run's size). summary.md, results.json and logs stay.
 */
export function pruneSprintVideos(tickets: Array<{ key: string; sprintStates?: string[] | null }>): number {
  if (!qaAvailable()) return 0;
  let removed = 0;
  for (const ticket of tickets) {
    const states = ticket.sprintStates ?? [];
    if (!isTicketKey(ticket.key) || !states.length || !states.every((state) => state === 'CLOSED')) continue;
    const dir = path.join(qaDir(), 'runs', ticket.key);
    let ids: string[] = [];
    try { ids = fs.readdirSync(dir).filter((name) => RUN_ID.test(name)); } catch { continue; }
    for (const runId of ids) {
      fs.rmSync(path.join(dir, runId, 'pw-output'), { recursive: true, force: true });
      const videos = path.join(dir, runId, 'videos');
      if (!fs.existsSync(videos)) continue;
      removed += fs.readdirSync(videos).filter((file) => file.endsWith('.webm')).length;
      fs.rmSync(videos, { recursive: true, force: true });
    }
  }
  return removed;
}

/** The absolute path of a run's video, or null when the name is not one the panel links to. */
export function qaVideoPath(key: string, runId: string, file: string): string | null {
  if (!qaAvailable() || !isTicketKey(key) || !/^\d{8}T\d{6}Z$/.test(runId) || !isRunVideo(file)) return null;
  const full = path.join(qaDir(), 'runs', key, runId, file);
  return fs.existsSync(full) ? full : null;
}

/**
 * Every ticket's newest local QA run for the QA queue page, plus QA sessions still preparing their first run; RFP, Done
 * and QA-passed UAT TESTED tickets left out. Status and title from the cached Jira ticket, the title else from the ledger.
 */
export async function qaLocalRuns(): Promise<{ rows: QaLocalRow[]; hidden: number; notRun: QaNotRunRow[] }> {
  if (!qaAvailable()) return { rows: [], hidden: 0, notRun: [] };
  let runKeys: string[] = [];
  try {
    runKeys = fs.readdirSync(path.join(qaDir(), 'runs'), { withFileTypes: true }).filter((entry) => entry.isDirectory() && isTicketKey(entry.name)).map((entry) => entry.name);
  } catch { /* no runs folder yet: only preparing sessions can show */ }
  const triggers = new Map((await storage.listCache(CACHE).catch(() => [])).filter((entry) => isTicketKey(entry.key)).map((entry) => [entry.key, readTrigger(entry.value)]));
  const keys = [...new Set([...runKeys, ...triggers.keys()])];
  const ledgers = new Map((await orchestratorService.list().catch(() => [])).map((run) => [run.key, run]));
  const sources = await Promise.all(keys.map(async (key) => {
    let names: string[] = [];
    try { names = fs.readdirSync(path.join(qaDir(), 'runs', key)); } catch { /* an unreadable folder counts no runs */ }
    const trigger = triggers.get(key) ?? null;
    const session = trigger?.sessionId ? await storage.getChatSession(trigger.sessionId).catch(() => null) : null;
    const ticket = await jira.getTicket(key).catch(() => null);
    return {
      key, run: latestQaRun(key), runs: names.filter((name) => RUN_ID.test(name)).length, trigger,
      sessionRunning: session?.status === 'running' || session?.status === 'queued',
      title: ticket?.title ?? ledgers.get(key)?.title ?? null,
      jiraStatus: ticket?.status ?? null,
      jiraLabels: Array.isArray(ticket?.labels) ? ticket.labels.map(String) : [],
      sprint: ticket?.sprintName ?? null,
    };
  }));
  const table = qaLocalRows(sources);
  const shown = new Set(sources.filter((source) => source.run || table.rows.some((row) => row.key === source.key)).map((source) => source.key));
  const mine = await jira.getTickets().catch(() => []);
  const notRun = qaNotRunRows(mine, shown, (key) => {
    const run = ledgers.get(key);
    return run?.kind === 'build' ? { prs: runPullRequests(run).length, openPrs: runPullRequests(run, true).length } : { prs: 0, openPrs: 0 };
  }, new Set(triggers.keys()));
  return { ...table, notRun };
}

/** Removes the local videos of tickets whose sprints are all closed; the count of videos removed. */
export async function qaPruneVideos(): Promise<number> {
  if (!qaAvailable()) return 0;
  let keys: string[] = [];
  try {
    keys = fs.readdirSync(path.join(qaDir(), 'runs'), { withFileTypes: true }).filter((entry) => entry.isDirectory() && isTicketKey(entry.name)).map((entry) => entry.name);
  } catch { return 0; }
  const tickets = await Promise.all(keys.map(async (key) => {
    const ticket = await jira.getTicket(key).catch(() => null);
    return { key, sprintStates: Array.isArray(ticket?.sprintStates) ? ticket.sprintStates.map(String) : null };
  }));
  return pruneSprintVideos(tickets) + await pruneOldRunVideos(keys);
}

/** With Duet on: the videos and pw-output of all but each ticket's newest runs (fewer when the disk is nearly full) and of week-old runs. */
async function pruneOldRunVideos(keys: string[]): Promise<number> {
  if (!(await conductorActive())) return 0;
  const disk = (await workspaceResources.view().catch(() => null))?.disk ?? null;
  const runs = keys.flatMap((key) => {
    const dir = path.join(qaDir(), 'runs', key);
    try {
      return fs.readdirSync(dir).filter((name) => RUN_ID.test(name)).map((runId) => {
        const run = readRun(dir, runId);
        return { key, runId, pass: !!run && run.state === 'done' && !run.smoke && run.verdict === QA_PASS && partialMissing(key, runId) === 0 };
      });
    } catch { return []; }
  });
  let removed = 0;
  for (const { key, runId } of retentionPlan(runs, { keepNewest: RETENTION_DEFAULTS.keepNewest, maxAgeDays: RETENTION_DEFAULTS.maxAgeDays, diskUsedPct: disk && disk.total > 0 ? (disk.used / disk.total) * 100 : null, now: new Date() })) {
    const dir = path.join(qaDir(), 'runs', key, runId);
    fs.rmSync(path.join(dir, 'pw-output'), { recursive: true, force: true });
    const videos = path.join(dir, 'videos');
    if (!fs.existsSync(videos)) continue;
    removed += fs.readdirSync(videos).filter((file) => file.endsWith('.webm')).length;
    fs.rmSync(videos, { recursive: true, force: true });
  }
  return removed;
}

export const qaEnabled = async () => (await storage.getSettingValues([QA_SETTING])).some((row) => row.key === QA_SETTING && row.value === 'true');
export const qaTrigger = async (key: string) => readTrigger(await storage.getCache(CACHE, key));
/** Tickets local QA runs on its own: cron build runs that have pull requests. */
export const qaTickets = async () => (await orchestratorService.list()).filter((run) => run.kind === 'build' && runPullRequests(run).length > 0).map((run) => run.key);

export const qaAuto = new QaAuto({
  available: qaAvailable,
  enabled: qaEnabled,
  machine: async () => (await orchestratorCron.settings()).machine,
  last: qaTrigger,
  save: async (key, trigger) => { await storage.upsertCache(CACHE, key, trigger, 0); },
  open: (key, prompt) => orchestratorCron.openReview(key, prompt, 'QA'),
  now: () => new Date(),
  latest: latestQaRun,
  runDir: (key, runId) => path.join(qaDir(), 'runs', key, runId).replace(/\\/g, '/'),
  head: async (prUrl) => {
    const match = PULL.exec(prUrl);
    const client = match ? await github.client() : null;
    return match && client ? ((await client.getPRStatus(match[1], match[2], Number(match[3])))?.head?.sha ?? null) : null;
  },
  message: (key, prompt) => orchestratorCron.taskMessage(key, prompt),
  tickets: qaTickets,
  openPrs: async (key) => {
    const run = (await orchestratorService.list()).find((item) => item.kind === 'build' && item.key === key);
    return run ? runPullRequests(run, true) : [];
  },
  prOpen: async (prUrl) => {
    const match = PULL.exec(prUrl);
    const client = match ? await github.client() : null;
    if (!match || !client) return null;
    const pr = await client.getPRStatus(match[1], match[2], Number(match[3]));
    return typeof pr?.state === 'string' ? pr.state === 'open' && !pr.merged : null;
  },
  lessonsFile: (key) => lessonsFileFor(key),
  qaBusy: (exceptKey) => conductor.qaFull(exceptKey),
  sandbox: async (key) => {
    const slot = await conductor.qaSlotFor(key);
    if (slot !== null && slot > 1) void qaPruneVideos().catch(() => 0);
    return slot;
  },
  autoHeal: async () => readDuetSettings((await storage.getSettingValues([DUET_SETTINGS_KEY])).find((row) => row.key === DUET_SETTINGS_KEY)?.value ?? null).qaAutoHeal,
  queuedKeys: async () => (await storage.listCache(CACHE).catch(() => []))
    .map((entry) => ({ key: entry.key, trigger: readTrigger(entry.value) }))
    .filter((item) => isTicketKey(item.key) && item.trigger?.queued && !item.trigger.sessionId)
    .sort((a, b) => Date.parse(a.trigger!.at) - Date.parse(b.trigger!.at))
    .map((item) => item.key),
  fixAllowed: async (key, runId) => {
    if (!(await conductorActive())) return true;
    const { duetRunner } = await import('./duet-live');
    return duetRunner.fixAllowed(key, runId);
  },
  viaConductor: async (key, run) => {
    if (!(await conductorActive())) return null;
    const result = await conductor.enqueue({ kind: 'qa', ticketKey: key, payload: { ...run }, reason: `QA ${key}` });
    return result.state !== 'dropped' && result.state !== 'failed';
  },
});

useQaRuns(latestQaRun, qaTestedHeads, { stop: stopQaRunner, live: liveQaRunnerKeys });
conductor.register('qa', async (job) => {
  if (!job.ticketKey) return { ok: false, result: 'a QA run needs a ticket' };
  let payload: Record<string, unknown> = {};
  try {
    const value = JSON.parse(job.payload || '{}');
    if (value && typeof value === 'object') payload = value as Record<string, unknown>;
  } catch { /* no pull requests named: the ones of the last trigger */ }
  const prs = Array.isArray(payload.prs) ? payload.prs.filter((url: unknown): url is string => typeof url === 'string') : [];
  let refused: string | null;
  if (typeof payload.round === 'number') {
    const started = await qaAuto.start(job.ticketKey, prs, payload.round, payload.rerun === true, readTrigger({ fixResult: payload.prior })?.fixResult ?? null, payload.resumed === true, true);
    refused = started ? null : (await qaTrigger(job.ticketKey))?.error ?? 'A QA session for this ticket is already starting';
  } else {
    refused = await qaAuto.runAgain(job.ticketKey, prs, true);
  }
  if (refused) return { ok: false, result: refused };
  const trigger = await qaTrigger(job.ticketKey);
  return { ok: true, result: trigger?.queued ? 'QA queued behind another QA session' : 'QA session started', sessionId: trigger?.sessionId ?? null, ...(trigger?.sessionId && !trigger.queued ? { pending: true } : {}) };
});

const previous = orchestratorService.onLedger;
orchestratorService.onLedger = (run) => {
  previous(run);
  void qaAuto.ledger(run).catch((error) => console.warn('[QaLocal] start failed:', error instanceof Error ? error.message : 'unknown error'));
};

// A Task session ends a QA fix with a QA-FIX line; its result per TC is kept for the QA queue row.
const turnEndedBefore = chatService.onTurnEnded;
chatService.onTurnEnded = (turn) => {
  turnEndedBefore(turn);
  if (!turn.ticketKey || turn.failed || !qaAvailable()) return;
  void storage.getNewestChatMessage(turn.sessionId, 'assistant', `${QA_FIX} `)
    .then((message) => qaAuto.fixReported(turn.ticketKey!, message?.text ?? null))
    .catch((error) => console.warn('[QaLocal] fix result failed:', error instanceof Error ? error.message : 'unknown error'));
};
