import net from 'node:net';
import { GitHubAPI } from '../datasources/GitHubAPI';
import { JiraAPI } from '../datasources/JiraAPI';
import { dockMode } from '../mode';
import { StorageService } from '../storage/service';
import { chatService } from './chat';
import { Conductor, type ConductorCapacity, type MachineSample, type SessionLite, type StoredJob, cpuGate, machineSample, resumePrompt, serviceEvent, staleApproval } from './conductor';
import { ConductorGates, labelsToClear, pastUatMerged, qaResultLabels } from './conductor-gates';
import { LIMITS_KEY, readLimits, type ConductorLimits } from './conductor-limits';
import { conductorStore, duetActive } from './conductor-store';
import { DUET_SETTINGS_KEY, readDuetSettings } from './duet-settings';
import { deployGateFor } from './deploy-gate-live';
import { isUatFixPost } from './broadcast';
import { threadService } from './discord-threads';
import { isClosed } from './duet-plan';
import { forumTags } from './forum-tags-live';
import { impactCheck, pullChangedFiles } from './impact-check';
import { isDocsPath, isDocsSyncPull } from './merge-state';
import { STATUS_AFTER_MERGE_KEY, readStatusAfterMerge } from './ops-rules';
import { orchestratorService } from './orchestrator';
import { orchestratorCron } from './orchestrator-cron-live';
import { approvalsNeeded } from './pr-followup';
import type { QaRun, QaTestedHeads } from './qa-local';
import { memAvailable, nodeFiles } from './workspace-resources';
import { cgroupRoot, procRoot, workspaceResources } from './workspace-resources-live';

const storage = new StorageService();
const github = new GitHubAPI();
const jira = new JiraAPI();
const SAMPLE_TTL_MS = 30_000;
const ACTIVE_TTL_MS = 10_000;
const GATE_TTL_MS = 3_000;
const INTERRUPTED_MS = 10 * 60 * 1000;
const LOAD_CLEAR_MARGIN = 2;

const probe = (port: number) => new Promise<boolean>((resolve) => {
  const socket = net.connect({ host: '127.0.0.1', port });
  const done = (up: boolean) => { socket.destroy(); resolve(up); };
  socket.setTimeout(1500, () => done(false));
  socket.once('connect', () => done(true));
  socket.once('error', () => done(false));
});

let cachedSample: MachineSample | null = null;
let sampling: Promise<MachineSample> | null = null;
async function readSample(): Promise<MachineSample> {
  const view = await workspaceResources.view().catch(() => null);
  const [mongoUp, redisUp] = await Promise.all([probe(27017), probe(6379)]);
  return machineSample(view, {
    cgroup: nodeFiles.read(`${cgroupRoot}/cpu.stat`) !== null,
    memAvailable: memAvailable(nodeFiles.read(`${procRoot}/meminfo`)),
    mongoUp,
    redisUp,
    at: Date.now(),
  });
}
const sample = (): Promise<MachineSample> => {
  if (cachedSample && Date.now() - cachedSample.at < SAMPLE_TTL_MS) return Promise.resolve(cachedSample);
  if (!sampling) sampling = readSample().then((value) => { cachedSample = value; return value; }).finally(() => { sampling = null; });
  return sampling;
};

let activeAt = 0;
let activeValue = false;
export const conductorActive = async () => {
  if (dockMode() !== 'workspace') return false;
  if (Date.now() - activeAt < ACTIVE_TTL_MS) return activeValue;
  activeValue = await duetActive().catch(() => false);
  activeAt = Date.now();
  return activeValue;
};

const readSessions = async (): Promise<SessionLite[]> => (await storage.getChatSessions('dock', 200)).map((session) => ({
  id: session.id, title: session.title ?? '', ticketKey: session.ticketKey, status: session.status, statusDetail: session.statusDetail,
  mode: session.mode, origin: session.origin, claudeSessionId: session.claudeSessionId, updatedAt: session.updatedAt,
}));

let sessionsCache: { at: number; value: Promise<SessionLite[]> } | null = null;
const sessions = (): Promise<SessionLite[]> => {
  if (sessionsCache && Date.now() - sessionsCache.at < GATE_TTL_MS) return sessionsCache.value;
  const value = readSessions();
  sessionsCache = { at: Date.now(), value };
  value.catch(() => { if (sessionsCache?.value === value) sessionsCache = null; });
  return value;
};

let limitsCache: { at: number; value: Promise<ConductorLimits> } | null = null;
const limits = (): Promise<ConductorLimits> => {
  if (limitsCache && Date.now() - limitsCache.at < GATE_TTL_MS) return limitsCache.value;
  const value = storage.getSettingValues([LIMITS_KEY]).then((rows) => readLimits(rows.find((row) => row.key === LIMITS_KEY)?.value));
  limitsCache = { at: Date.now(), value };
  value.catch(() => { if (limitsCache?.value === value) limitsCache = null; });
  return value;
};

let myKeys: () => Promise<Set<string>> = async () => {
  const rows = await jira.getTickets();
  return new Set((Array.isArray(rows) ? rows : []).map((ticket: { key?: unknown }) => String(ticket?.key ?? '').toUpperCase()));
};
/** duet-live hands over the developer's ticket keys (its cached Jira read), since this file may not import it. */
export const useMyKeys = (read: () => Promise<Set<string>>) => { myKeys = read; };

async function ghClient() {
  const client = await github.client();
  if (!client) throw new Error('GitHub token is not configured in Settings');
  return client;
}

let qaRuns: (key: string) => QaRun | null = () => null;
let qaHeads: (key: string, runId: string) => QaTestedHeads = () => ({ be: null, fe: null });
/** qa-local-live hands over its run and tested-commit readers, since this file may not import it. */
export const useQaRuns = (read: (key: string) => QaRun | null, heads: (key: string, runId: string) => QaTestedHeads, runners?: { stop: (key: string, since?: Date) => boolean; live: () => string[] }) => {
  qaRuns = read;
  qaHeads = heads;
  if (runners) {
    stopRunner = runners.stop;
    liveRunners = runners.live;
  }
};
let stopRunner: (key: string, since?: Date) => boolean = () => false;
let liveRunners: () => string[] = () => [];
const contained = new Map<string, boolean>();

type MergeAsk = (op: { type: 'merge'; ticketKey: string; prs: string[]; dependsOn: string[] }, why: string, override: string | null) => Promise<unknown>;
let askMerge: MergeAsk = async () => undefined;
/** duet-live hands over the Duet runner's merge question, since this file may not import it. */
export const useMergeAsk = (ask: MergeAsk) => { askMerge = ask; };

let approvalsOverrideOn: () => Promise<boolean> = async () => false;
export const useApprovalsOverride = (on: () => Promise<boolean>) => { approvalsOverrideOn = on; };

type ConflictLight = (key: string, pr: string) => Promise<{ started: boolean; reason: string | null }>;
let conflictLight: ConflictLight = async () => ({ started: false, reason: null });
export const useConflictLight = (start: ConflictLight) => { conflictLight = start; };

export async function mergeApprovalsNeeded(key: string, prTitles: string[], known?: { issueType?: string | null; status?: string | null }): Promise<number> {
  const ticket = known ?? await jira.getTicket(key).catch(() => null);
  const threads = [...(await threadService.stored().catch(() => new Map())).values()]
    .filter((row) => row.kind === 'pr' && row.tickets.some((item: string) => item.toUpperCase() === key.toUpperCase()))
    .map((row) => String(row.title ?? ''));
  return approvalsNeeded({
    issueTypes: [ticket?.issueType],
    uatFix: isUatFixPost({ threadName: threads.join(' ') }, [{ status: ticket?.status ?? null }]),
    titles: [...threads, ...prTitles],
  });
}

export const conductorGates = new ConductorGates({
  ticketPulls: (key) => github.freshPullRequestsForTicket(key),
  owners: () => github.repoOwners(),
  pull: async (owner, repo, number) => {
    const pull = await (await ghClient()).getPRStatus(owner, repo, number);
    return {
      state: pull?.merged_at ? 'merged' : pull?.state === 'open' ? 'open' : 'closed',
      draft: pull?.draft === true,
      headSha: String(pull?.head?.sha ?? ''),
      mergedAt: pull?.merged_at ?? null,
      mergeSha: pull?.merged_at && pull?.merge_commit_sha ? String(pull.merge_commit_sha) : null,
    };
  },
  conflict: async (owner, repo, number) => (await github.checkConflicts(owner, repo, number)).hasConflict === true,
  signal: async (owner, repo, number, headSha) => (await ghClient()).getPRSignal(owner, repo, number, headSha),
  blockers: async (key) => {
    const ticket = await jira.getTicket(key);
    const links = Array.isArray(ticket?.links) ? ticket.links : [];
    const pairs = Array.isArray(ticket?.pairLinks) ? ticket.pairLinks : [];
    return [...new Set([
      ...links.filter((link: { relation: string }) => link.relation === 'blockedBy').map((link: { key: string }) => link.key),
      ...pairs.filter((link: { relation: string }) => link.relation === 'tests').map((link: { key: string }) => link.key),
    ])];
  },
  impact: (key, prs) => impactCheck(key, prs),
  latestRun: (key) => qaRuns(key),
  testedHeads: (key, runId) => qaHeads(key, runId),
  contains: async (owner, repo, base, head) => {
    const id = `${owner}/${repo}:${base}...${head}`.toLowerCase();
    const known = contained.get(id);
    if (known !== undefined) return known;
    const answer = await (await ghClient()).commitContains(owner, repo, base, head);
    contained.set(id, answer);
    return answer;
  },
  deployed: async (key) => {
    const gate = await deployGateFor(key);
    return { ready: gate.ready, summary: gate.summary };
  },
  ignoreDocsSync: async () => readStatusAfterMerge((await storage.getSettingValues([STATUS_AFTER_MERGE_KEY]))[0]?.value).ignoreDocsSync,
  isDocsSync: (pull) => isDocsSyncPull(pull),
  docsPull: async (owner, repo, number) => {
    const pull = await (await ghClient()).getPRStatus(owner, repo, number);
    return {
      state: pull?.merged_at ? 'merged' : pull?.state === 'open' ? 'open' : 'closed',
      draft: pull?.draft === true,
      headSha: String(pull?.head?.sha ?? ''),
      mergedAt: pull?.merged_at ?? null,
      author: String(pull?.user?.login ?? ''),
      title: String(pull?.title ?? ''),
      reviewers: (Array.isArray(pull?.requested_reviewers) ? pull.requested_reviewers : []).map((user: { login?: unknown }) => String(user?.login ?? '')).filter(Boolean),
      mergeable: typeof pull?.mergeable === 'boolean' ? pull.mergeable : null,
    };
  },
  files: (owner, repo, number) => pullChangedFiles(`https://github.com/${owner}/${repo}/pull/${number}`),
  isDocsPath: (file) => isDocsPath(file),
  me: () => github.viewerLogin(),
  labels: (key) => jira.labelsNow(key),
  statusNow: (key) => jira.statusNow(key),
  approvalsNeeded: (key, pulls) => mergeApprovalsNeeded(key, pulls.map((pull) => pull.title ?? '')),
});

export const conductor = new Conductor({
  limits,
  saveLimits: async (value) => {
    limitsCache = null;
    return storage.upsertSetting(LIMITS_KEY, JSON.stringify(value), 'Conductor limits: heavy slots, QA sandboxes, load and RAM gates, merge rules');
  },
  sample,
  sessions,
  active: conductorActive,
  ticketClosed: async (key) => isClosed((await jira.getTicket(key))?.status),
  qaTested: (key, since) => {
    const run = qaRuns(key);
    if (!run || run.state === 'running' || !(Date.parse(run.startedAt ?? '') >= since.getTime())) return null;
    const refused = run.state === 'failed' && run.verdict === null && run.error?.startsWith('Preflight refused:') ? run.error : null;
    return { runId: run.runId, ...qaHeads(key, run.runId), refused };
  },
  stopSession: (sessionId) => chatService.stopTurn(sessionId),
  sendToSession: async (sessionId, text) => chatService.sendMessage(sessionId, text, await orchestratorService.machines(), { cronSlot: false, mode: 'queue' }),
  stopQaRunner: (key, since) => stopRunner(key, since),
  limitResume: async () => readDuetSettings((await storage.getSettingValues([DUET_SETTINGS_KEY]))[0]?.value).limitResume,
  liveQaRunners: () => liveRunners(),
  store: conductorStore,
  gates: conductorGates,
  now: () => new Date(),
});

orchestratorCron.duetActive = conductorActive;

/** For Duet: the heavy slots it may still fill (total slots minus live manual reviews and running heavy sessions) and whether the QA slot is free. */
export const capacity = (): Promise<ConductorCapacity> => conductor.capacity();
/** For Duet's Undo: drops a queued or held job, or stops the session a started job opened. */
export const cancelJob = (jobId: string): Promise<boolean> => conductor.cancel(jobId);
export const stopWork = (key: string, what: 'qa' | 'task', options?: { anyOrigin?: boolean }) => conductor.stopWork(key, what, options);
export const qaNote = (key: string, text: string) => conductor.qaNote(key, text);
const clearedRuns = new Set<string>();
export async function clearQaLabels(key: string): Promise<{ ok: boolean; reason: string; labels?: string[] }> {
  const gate = await conductorGates.statusGate(key, 'UAT CHECK', true);
  if (!gate.ok) return { ok: false, reason: gate.reason ?? 'the status gate does not pass' };
  const run = qaRuns(key);
  const started = Date.parse(run?.startedAt ?? '');
  if (!run || !Number.isFinite(started)) return { ok: false, reason: `${key} has no QA run with a start time` };
  const once = `${key}:${run.runId}`;
  if (clearedRuns.has(once)) return { ok: false, reason: `the QA labels of ${key} were already cleared for run ${run.runId}` };
  const addedAt = await jira.labelAddedTimes(key);
  const labels = labelsToClear(await jira.labelsNow(key), addedAt, started);
  if (!labels.length) return { ok: false, reason: `${key} has no QA-* label from before run ${run.runId}` };
  await jira.removeLabels(key, labels);
  clearedRuns.add(once);
  await orchestratorService.recordEvent(key, 'JIRA', `Removed ${labels.join(', ')} so UAT QA tests it again`).catch(() => undefined);
  return { ok: true, reason: `removed ${labels.join(', ')}`, labels };
}

const payloadOf = (job: StoredJob): Record<string, unknown> => {
  try {
    const value = JSON.parse(job.payload || '{}');
    return value && typeof value === 'object' ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
};
const DOCK_PROMPTS_MAX = 200;
const dockPrompts = new Map<string, string[]>();
const rememberDockPrompt = (sessionId: string, text: string) => {
  const list = [...(dockPrompts.get(sessionId) ?? []), text.trim()].slice(-5);
  dockPrompts.delete(sessionId);
  dockPrompts.set(sessionId, list);
  if (dockPrompts.size > DOCK_PROMPTS_MAX) dockPrompts.delete(dockPrompts.keys().next().value as string);
};
export const sentByDock = (sessionId: string, text: string) => (dockPrompts.get(sessionId) ?? []).includes(text.trim());
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

conductor.register('task', async (job) => {
  const prompt = payloadOf(job).prompt;
  if (!job.ticketKey || typeof prompt !== 'string' || !prompt.trim()) return { ok: false, result: 'a task needs a ticket and a prompt' };
  const sent = await orchestratorCron.taskMessage(job.ticketKey, prompt);
  rememberDockPrompt(sent.sessionId, prompt);
  return { ok: true, result: sent.opened ? 'opened a Task session' : 'sent to the Task session', sessionId: sent.sessionId };
});

conductor.register('build', async (job) => {
  if (!job.ticketKey) return { ok: false, result: 'a build needs a ticket' };
  const out = await orchestratorCron.startFromQueue(job.ticketKey);
  if (out.state === 'held') return { ok: false, result: out.reason, held: out.reason };
  return { ok: out.state !== 'refused', result: out.reason, sessionId: out.sessionId };
});

conductor.register('resume', async (job) => {
  const payload = payloadOf(job);
  const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : null;
  const prompt = resumePrompt(typeof payload.detail === 'string' ? payload.detail : 'the turn was closed');
  if (!sessionId) return { ok: false, result: 'no session to resume' };
  if (typeof payload.title === 'string' && /^Task-/.test(payload.title) && job.ticketKey) {
    const sent = await orchestratorCron.taskMessage(job.ticketKey, prompt);
    rememberDockPrompt(sent.sessionId, prompt);
    return { ok: true, result: 'resumed the Task session', sessionId: sent.sessionId };
  }
  await chatService.sendMessage(sessionId, prompt, await orchestratorService.machines(), { cronSlot: false, mode: 'queue' });
  return { ok: true, result: 'resumed the QA session', sessionId };
});

conductor.register('merge', async (job) => {
  const payload = payloadOf(job);
  const key = job.ticketKey;
  const prs = strings(payload.prs);
  if (!key) return { ok: false, result: 'a merge needs a ticket' };
  if (!(await myKeys()).has(key.toUpperCase())) return { ok: false, result: `${key} is not assigned to you` };
  const override = payload.override === 'impact' ? 'impact' : null;
  const waived = payload.override === 'approvals' && payload.approvedBy === 'developer' && payload.overrideBy === 'owner-button' && typeof payload.overrideReason === 'string' && payload.overrideReason.trim() !== '' && (await approvalsOverrideOn());
  const gate = await conductorGates.mergeGate(key, prs, { override: waived ? 'approvals' : override, dependsOn: strings(payload.dependsOn), overrideSha: typeof payload.overrideSha === 'string' ? payload.overrideSha : null });
  const conflict = (gate.detail as { conflict?: { url: string } } | undefined)?.conflict;
  if (!gate.ok && conflict) {
    const light = await conflictLight(key, conflict.url).catch(() => null);
    const reason = `${gate.reason}${light?.started ? ': sent to the light runner' : light?.reason ? ` (${light.reason})` : ''}`;
    return { ok: false, result: reason, held: reason };
  }
  if (!gate.ok) return { ok: false, result: gate.reason ?? 'held', held: gate.reason ?? 'held' };
  if (staleApproval(job, payload, new Date())) {
    await askMerge({ type: 'merge', ticketKey: key, prs, dependsOn: strings(payload.dependsOn) }, 'The merge you approved over 2 h ago is ready now. ', override);
    return { ok: false, result: 'approved over 2 h ago: asked the developer again' };
  }
  const order = ((gate.detail as { order?: Array<{ url: string; owner: string; repo: string; number: number; headSha: string }> } | undefined)?.order) ?? [];
  const { mergeMethod } = await conductor.limits();
  const merged: string[] = [];
  for (const pull of order) {
    const answer = await github.mergePullRequest(pull.owner, pull.repo, pull.number, mergeMethod, pull.headSha);
    if (!answer.merged) {
      const reason = `GitHub refused ${pull.repo} #${pull.number}: ${answer.message}`;
      return { ok: false, result: merged.length ? `merged ${merged.join(', ')}; ${reason}` : reason, held: reason };
    }
    merged.push(`${pull.repo} #${pull.number}`);
    await conductor.emitEvent({ source: 'Machine', kind: 'github.merged', ticketKey: key, summary: `Merged ${pull.repo} #${pull.number}`, dedupKey: `merged:${pull.url}` });
  }
  const before = await jira.statusNow(key).catch((error) => {
    console.warn('[Conductor] status read after merge failed:', error instanceof Error ? error.message : 'unknown error');
    return null;
  });
  if (!pastUatMerged(before)) await conductor.enqueue({ kind: 'status', ticketKey: key, payload: { target: 'UAT MERGED' }, reason: `${key} merged` });
  void forumTags.markDone(key);
  return { ok: true, result: merged.length ? `merged ${merged.join(', ')}` : 'every pull request was already merged' };
});

conductor.register('docs-merge', async (job) => {
  const url = String(payloadOf(job).pr ?? '');
  const gate = await conductorGates.docsSyncGate(url);
  if (!gate.ok) return { ok: false, result: gate.reason ?? 'refused' };
  const pull = gate.detail as { url: string; owner: string; repo: string; number: number; headSha: string };
  const { mergeMethod } = await conductor.limits();
  const answer = await github.mergePullRequest(pull.owner, pull.repo, pull.number, mergeMethod, pull.headSha);
  if (!answer.merged) return { ok: false, result: `GitHub refused ${pull.repo} #${pull.number}: ${answer.message}` };
  await conductor.emitEvent({ source: 'Machine', kind: 'github.docs-merged', summary: `Merged docs sync ${pull.repo} #${pull.number}`, dedupKey: `docs-merged:${pull.url}`, payload: { quiet: true } });
  return { ok: true, result: `merged ${pull.repo} #${pull.number}` };
});

conductor.register('status', async (job) => {
  const target = String(payloadOf(job).target ?? '');
  if (!job.ticketKey) return { ok: false, result: 'a status move needs a ticket' };
  if (!(await myKeys()).has(job.ticketKey.toUpperCase())) return { ok: false, result: `${job.ticketKey} is not assigned to you` };
  const gate = await conductorGates.statusGate(job.ticketKey, target);
  if (!gate.ok) return { ok: false, result: gate.reason ?? 'held', held: gate.reason ?? 'held' };
  const moved = await jira.tryTransition(job.ticketKey, target);
  if (moved !== 'moved') return { ok: false, result: moved === 'not-offered' ? `Jira offers no move to ${target}` : `Jira refused the move to ${target}` };
  await orchestratorService.recordEvent(job.ticketKey, 'JIRA', `${target}: moved by Duet through the Conductor status gate`).catch(() => undefined);
  if (target.trim().toUpperCase() !== 'UAT CHECK') return { ok: true, result: `moved to ${target}` };
  try {
    const labels = qaResultLabels(await jira.labelsNow(job.ticketKey));
    if (!labels.length) return { ok: true, result: `moved to ${target}` };
    await jira.removeLabels(job.ticketKey, labels);
    await orchestratorService.recordEvent(job.ticketKey, 'JIRA', `Removed ${labels.join(', ')} so UAT QA tests it again`).catch(() => undefined);
    return { ok: true, result: `moved to ${target}, removed ${labels.join(', ')}` };
  } catch (error) {
    const why = error instanceof Error ? error.message : 'unknown error';
    await orchestratorService.recordEvent(job.ticketKey, 'JIRA', `Could not remove the QA labels: ${why}`).catch(() => undefined);
    return { ok: true, result: `moved to ${target}; could not remove the QA labels: ${why}` };
  }
});

chatService.conductorGate = async (session, message) => {
  const held = await conductor.startGate(session, message);
  if (!held) sessionsCache = null;
  return held;
};

const turnEndedBefore = chatService.onTurnEnded;
chatService.onTurnEnded = (turn) => {
  turnEndedBefore(turn);
  void conductor.onTurnEnded(turn).catch((error) => console.warn('[Conductor] turn end failed:', error instanceof Error ? error.message : 'unknown error'));
};

let timer: NodeJS.Timeout | null = null;
let loadHigh = false;
let servicesDown: string | null = null;

/**
 * The machine ear: heavy and QA jobs a restart cut off go back to the queue at start (other running jobs fail), then every 30 s a sample, a quiet load event when the CPU
 * crosses its ceiling (it clears only under the ceiling minus 2, or a quarter of it in a small cgroup), service events on a change, closed turns resumed and a pump.
 */
export function startConductor(): void {
  if (timer) return;
  const interrupted = () => conductor.failInterrupted(INTERRUPTED_MS).catch((error) => {
    console.warn('[Conductor] restart cleanup failed:', error instanceof Error ? error.message : 'unknown error');
    return 0;
  });
  void conductor.requeueInterrupted().catch((error) => {
    console.warn('[Conductor] requeue after a restart failed:', error instanceof Error ? error.message : 'unknown error');
    return 0;
  }).then(interrupted).then(() => conductor.resumeAfterShutdown()).catch((error) => {
    console.warn('[Conductor] resume after a shutdown failed:', error instanceof Error ? error.message : 'unknown error');
    return 0;
  });
  timer = setInterval(() => {
    void (async () => {
      if (!(await conductorActive())) return;
      await interrupted();
      const reading = await sample();
      const cpu = cpuGate(await conductor.limits(), reading);
      const margin = cpu ? Math.min(LOAD_CLEAR_MARGIN, cpu.ceiling / 4) : 0;
      const high = cpu === null ? loadHigh : loadHigh ? cpu.value >= cpu.ceiling - margin : cpu.value >= cpu.ceiling;
      const label = cpu?.cgroup ? 'CPU cores busy' : 'Load';
      if (cpu && high !== loadHigh) {
        await conductor.emitEvent(high
          ? { source: 'Machine', kind: 'machine.load-high', summary: `${label} ${cpu.value} ≥ ${cpu.ceiling}: new work waits`, dedupKey: `load-high:${reading.at}`, payload: { quiet: true } }
          : { source: 'Machine', kind: 'machine.load-ok', summary: `${label} back under ${Math.round((cpu.ceiling - margin) * 10) / 10}`, dedupKey: `load-ok:${reading.at}`, payload: { quiet: true } });
        loadHigh = high;
      }
      const down = [reading.mongoUp === false ? 'Mongo' : null, reading.redisUp === false ? 'Redis' : null].filter(Boolean).join(' and ') || null;
      if (down !== servicesDown) {
        const event = serviceEvent(servicesDown, down, reading.at);
        if (event) await conductor.emitEvent(event);
        servicesDown = down;
      }
      await conductor.sweep();
    })().catch((error) => console.warn('[Conductor] tick failed:', error instanceof Error ? error.message : 'unknown error'));
  }, SAMPLE_TTL_MS);
  timer.unref();
}

