import { randomUUID } from 'node:crypto';
import { GitHubAPI } from '../datasources/GitHubAPI';
import { StorageService } from '../storage/service';
import { chatService } from './chat';
import { prSide } from './conductor-gates';
import { conductor, mergeApprovalsNeeded, useConflictLight } from './conductor-live';
import { conductorStore } from './conductor-store';
import { liveLedgerConfirm } from './ledger-confirm';
import { LightConflicts, type LightRun } from './light-conflict';
import { LIGHT_KEYS, lightSettings } from './light-runner';
import { orchestratorService } from './orchestrator';
import { approvalCount, type PullRequestSignal } from './pr-signals';
import { eventPush } from './push';

const storage = new StorageService();
const github = new GitHubAPI();
const CACHE = 'light-runs';
const RUNS_KEY = 'conflicts';
const RETRY_AFTER_MS = 24 * 3600 * 1000;

const readRuns = async (): Promise<LightRun[]> => {
  const value = await storage.getCache(CACHE, RUNS_KEY).catch(() => null);
  return Array.isArray(value) ? value as LightRun[] : [];
};

export const lightConflicts = new LightConflicts({
  settings: async () => lightSettings(new Map((await storage.getSettingValues(LIGHT_KEYS)).map((row) => [row.key, row.value]))),
  runs: readRuns,
  save: (runs) => storage.upsertCache(CACHE, RUNS_KEY, runs, 0),
  enqueue: (job) => conductor.enqueue({ kind: 'task', ticketKey: job.ticketKey, payload: { prompt: job.prompt }, dedupKey: job.dedupKey, reason: job.reason }),
  jobSession: async (jobId) => (await conductorStore.getJob(jobId))?.sessionId ?? null,
  message: async (sessionId, contains) => (await storage.getNewestChatMessage(sessionId, 'assistant', contains))?.text ?? null,
  record: (key, detail) => orchestratorService.recordEvent(key, 'LIGHT_RUN', detail),
  ledger: async (args) => {
    const ledger = liveLedgerConfirm(async () => null);
    if (ledger.available()) await ledger.status(args);
  },
  notify: (message) => eventPush.send('needsYou', message),
  now: () => new Date(),
  id: () => randomUUID().slice(0, 8),
});

useConflictLight(async (key, pr) => {
  const last = (await readRuns()).find((run) => run.pr === pr && run.state === 'done');
  if (last && last.result !== 'pushed' && last.endedAt && Date.now() - Date.parse(last.endedAt) < RETRY_AFTER_MS) {
    return { started: false, reason: `the last light run on it was ${last.result}; press Resolve with light runner to try again` };
  }
  return lightConflicts.start(key, pr, 'gate');
});

const turnEndedBefore = chatService.onTurnEnded;
chatService.onTurnEnded = (turn) => {
  turnEndedBefore(turn);
  void lightConflicts.onTurnEnded(turn).catch((error) => console.warn('[LightConflicts] result failed:', error instanceof Error ? error.message : 'unknown error'));
};

export async function mergeGateCard(key: string) {
  const prs = ((await github.cachedPullRequestsForTicket(key)) ?? []).filter((pr) => pr.status !== 'closed');
  const needed = await mergeApprovalsNeeded(key, prs.map((pr) => pr.title));
  const open = prs.filter((pr) => pr.status === 'open' || pr.status === 'draft');
  const signals = (open.length ? await github.getPullRequestSignals(key, open) : {}) as Record<string, PullRequestSignal>;
  const rows = await Promise.all(prs.map(async (pr) => {
    const signal = signals[pr.url] ?? null;
    const conflict = pr.status === 'merged' ? false : (await github.checkConflicts(pr.owner, pr.repo, pr.number).catch(() => null))?.hasConflict ?? null;
    return {
      url: pr.url,
      number: pr.number,
      side: prSide(pr.url),
      status: pr.status,
      checks: signal?.checks ?? null,
      approvals: signal ? approvalCount(signal, needed).have : 0,
      reviewers: signal?.approvals ?? [],
      conflict,
    };
  }));
  return { key, needed, prs: rows, light: await lightConflicts.current(key) };
}
