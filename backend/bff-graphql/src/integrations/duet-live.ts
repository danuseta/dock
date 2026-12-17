import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { GitHubAPI } from '../datasources/GitHubAPI';
import { JiraAPI } from '../datasources/JiraAPI';
import { StorageAPI } from '../datasources/StorageAPI';
import { dockMode } from '../mode';
import { StorageService } from '../storage/service';
import { loadAcTrace } from './ac-trace';
import type { LibraryAgent } from './agents';
import { blackboard, defaultBlackboardRoot } from './blackboard';
import { STALE_TEXT, SILENT_TEXT, chatService } from './chat';
import { TAKEN_HARD_TEXT } from './chat-interactions';
import { parsePull, prSide } from './conductor-gates';
import { cancelJob, clearQaLabels, conductor, conductorActive, conductorGates, mergeApprovalsNeeded, qaNote, sentByDock, stopWork, useApprovalsOverride, useMergeAsk, useMyKeys } from './conductor-live';
import { conductorStore } from './conductor-store';
import type { JobInput } from './conductor';
import { confluenceFrom } from './confluence';
import { confluencePageId, developerReferenceLink, firstLink, storageText, textPart } from './sprint-sources';
import { RELEASE_STAGES, decisionGate, ownerPending, stillWorking } from './decision-gate';
import { DiscordDm } from './discord-dm';
import { DiscordPoster } from './discord-post';
import { webhookIdOf } from './review-findings';
import { discordReader } from './discord-reader-live';
import { threadService } from './discord-threads';
import { reporterName } from './dock-issues';
import { DUET_DAILY_KEY, agendaFrom, buildAgenda, readDuetDaily, validateDuetDaily, type Agenda, type DuetDaily } from './duet-agenda';
import { DuetBus } from './duet-bus';
import { DuetGuess, codePaths, stripHtml } from './duet-guess';
import { POLICY_SEEDS, POLICY_TAGS, findRule, matchPolicies, policyActive, policyFacts, ruleFromAnswer, visiblePolicies, type PolicyRule } from './duet-policy';
import { digestBuckets, digestPushDue } from './duet-escalate';
import { liveLedgerConfirm, writeOverride } from './ledger-confirm';
import { Dossiers } from './duet-dossier';
import { duetScore, type ScoreDay } from './duet-score';
import { duetRetro, memoRetro, type Retro } from './duet-retro';
import { readUndo, undoRefusal } from './duet-undo';
import { writeProposal } from './duet-proposals';
import { FSM_TABLE } from './duet-fsm';
import { GuessShows, guessLines, withoutAsked, type PendingGuesses } from './duet-guess-list';
import { guardDuetChat } from './duet-guard';
import { DuetNotify } from './duet-notify';
import {
  applyPlanOps, approvalsLine, bugLine, buggedTickets, findContract, isClosed, isQaResultComment, QA_RESULT_START, staleRun, isDoneStatus, isPastDev, isTodoStatus, mergeOrder, moveItem, openBlockers, ticketOrEpicContract, uatPassed, wibDay, workableToday,
  type BoardTicket, type BugTicket, type MergeTicket, type PlanRow, type PlanTicket, type QaLite, type RevisionEvidence,
} from './duet-plan';
import { conductorJobLines, doneLines, DUET_AUTHORITY, DUET_EVENTS, DUET_GATES, DUET_PROMPT, DUET_PROMPT_VERSION, DUET_PROTOCOL, duetProtocol, shownGuessLines } from './duet-prompt';
import { criticText, delegationGaps, DELEGATION_PROMPT_START, delegationPrompt, isDoneReport, type ToolFetch } from './duet-critic';
import { duetBrain } from './duet-brain';
import { DuetMcp, TOOLS_FETCHED_KEY, firstLine, framed, lastToolsFetchAt, markToolsFetched, mcpWired } from './duet-mcp';
import { crossCheck } from './duet-crosscheck';
import { plannerModel } from './duet-roles';
import { PLAN_KINDS } from './duet-protocol';
import { Reconciler, RECONCILE_MS } from './duet-reconcile';
import { maskSecrets } from './duet-senders';
import { DuetRunner, MAX_COMMENTS_PER_DAY, MAX_POSTS_PER_HOUR, readActions, sessionBusy, type RunnerBoard, type RunnerFacts } from './duet-runner';
import { DuetSenders, type SenderPr } from './duet-senders';
import { DUET_PERSONA_KEY, personaRules, readPersona, validatePersona, type DuetPersona } from './duet-persona';
import { DEFAULT_DUET_SETTINGS, DUET_MEMORY_KEY, DUET_SETTINGS_KEY, readDuetSettings, readMemory, validateDuetSettings, type DuetSettings } from './duet-settings';
import { DuetSources, ownMessage } from './duet-sources';
import { START_DECISIONS_KEY, decideStart, holdDecision, readStartDecisions, sameDecision, storedDecisions, type StartDecision } from './duet-start';
import { duetStore, type DuetMessageRow } from './duet-store';
import { retryBrakeReason, UatReady, uatReadyFacts, type MergedPull, type UatReadyRow } from './duet-uat-ready';
import { impactCheck, pullChangedFiles, recentImpactHits } from './impact-check';
import { discordApiBase } from './mock-base';
import { UAT_BUG_FIX_KEY, readUatBugFix } from './ops-rules';
import { OrchestratorInputError, orchestratorService } from './orchestrator';
import { orchestratorCron } from './orchestrator-cron-live';
import { approvalCount, type ReviewDecision } from './pr-signals';
import { ticketGrader } from './ticket-grade-live';
import { pushService } from './push';
import { createJiraHttp, JiraSprintClient } from './jira-sprint';
import { RUN_ID } from './qa-local';
import { finishedQaRuns, latestQaRun, qaDir, qaEnabled, qaTestedHeads, qaTickets, stopQaRunner } from './qa-local-live';
import { findBinary, isFile, runShell, shellEnv, type ShellDeps } from './duet-ops';
import { prisma } from '../storage/client';
import { historyFlaky, logSignals, partialMissing, qaControlScan, quarantinedTcs, touchMap } from './qa-run-extras';
import { deployGateFor } from './deploy-gate-live';
import { assess, type Risk, type RiskTicket } from './duet-risk';
import { averageMinutes, DEFAULT_QA_MINUTES, remainingMinutes, schedule, type Schedule } from './duet-schedule';
import { memoOf } from './duet-memo';
import { nudgeDrafts, replyDrafts, TeamDrafts, type Draft } from './duet-team';
import { liaison, type UatEnvironment, type UatReport, type UatTicket } from './duet-uat-liaison';
import { LOW_QUOTA_PERCENT, quotaLeft } from './duet-budget';
import { worktrees } from './worktrees-live';
import { CONTRACT_PARENT_KEY, contractTitle } from './sprint-contract';
import { commentText, parseUatComment } from './uat-bug';
import { sprintDashboardService } from './sprint-dashboard';
import { workspaceFiles } from './workspace-files';

const storage = new StorageService();
const storageAPI = new StorageAPI();
const jiraAPI = new JiraAPI();
const github = new GitHubAPI();
const poster = new DiscordPoster();
const SOURCES_CACHE = 'duet-sources';
const TICKETS_TTL_MS = 10 * 60_000;
const CONTRACT_TTL_MS = 30 * 60_000;
const UNAVAILABLE = 'Duet runs on the workspace DOCK only';

const developer = () => reporterName();
const setting = async (key: string) => (await storage.getSettingValues([key])).find((row) => row.key === key)?.value ?? null;
let toolsFetchHydrated = false;
const readPersonaSetting = async (): Promise<DuetPersona> => readPersona(await setting(DUET_PERSONA_KEY));
const duetMemory = async (): Promise<string[]> => [...personaRules(await readPersonaSetting()), ...readMemory(await setting(DUET_MEMORY_KEY))];

const readSettings = async (): Promise<DuetSettings> => {
  if (!toolsFetchHydrated) {
    toolsFetchHydrated = true;
    const at = Number(await setting(TOOLS_FETCHED_KEY));
    if (!lastToolsFetchAt() && at > 0) markToolsFetched(at);
  }
  return readDuetSettings(await setting(DUET_SETTINGS_KEY));
};
export const rememberToolsFetch = (at = Date.now()) => {
  markToolsFetched(at);
  return storage.upsertSetting(TOOLS_FETCHED_KEY, String(at)).catch(() => undefined);
};
const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);

let tickets: any[] = [];
let ticketsAt = 0;
async function myTickets(): Promise<any[]> {
  if (!tickets.length || Date.now() - ticketsAt > TICKETS_TTL_MS) {
    const rows = await jiraAPI.getTickets().catch(() => []);
    if (Array.isArray(rows) && rows.length) {
      tickets = rows;
      ticketsAt = Date.now();
    }
  }
  return tickets;
}
const blockedByKeys = (ticket: any): string[] => (Array.isArray(ticket?.links) ? ticket.links : []).filter((link: any) => link?.relation === 'blockedBy').map((link: any) => String(link.key));

async function runFor(key: string) {
  return (await orchestratorService.list()).find((run) => run.key === key) ?? null;
}

async function acTrace(key: string) {
  const run = await runFor(key).catch(() => null);
  return loadAcTrace(blackboard, key, run ? { ac: run.ac, prBe: run.prBe, prFe: run.prFe } : null);
}

async function jiraCredentials() {
  const settings = await storage.getSettings();
  const value = (key: string) => settings.find((row) => row.key === key)?.value || '';
  const credentials = { domain: value('jiraUrl'), email: value('jiraEmail'), apiToken: value('jiraApiToken') };
  return credentials.domain && credentials.email && credentials.apiToken ? credentials : null;
}

const contracts = new Map<string, { id: string | null; at: number }>();
async function contractPage(sprint: string | null | undefined): Promise<string | null> {
  if (!sprint || sprint === 'No Sprint') return null;
  const known = contracts.get(sprint);
  if (known && Date.now() - known.at < CONTRACT_TTL_MS) return known.id;
  let id: string | null = null;
  try {
    const [credentials, parent] = await Promise.all([jiraCredentials(), setting(CONTRACT_PARENT_KEY)]);
    if (credentials && parent) {
      const client = confluenceFrom(credentials);
      const space = (await client.page(parent))?.spaceKey;
      id = space ? (await client.findPage(space, contractTitle(sprint)))?.id ?? null : null;
    }
  } catch {
    id = null;
  }
  contracts.set(sprint, { id, at: Date.now() });
  return id;
}

const LINK_FIELDS = 'parent,description,comment,customfield_10330,customfield_10331,customfield_10332,customfield_10333,customfield_10337,customfield_10340,customfield_10341';
const issueContracts = new Map<string, { id: string | null; parent: string | null; at: number }>();
async function issueContract(key: string): Promise<{ id: string | null; parent: string | null }> {
  const known = issueContracts.get(key);
  if (known && Date.now() - known.at < CONTRACT_TTL_MS) return known;
  const found: { id: string | null; parent: string | null } = { id: null, parent: null };
  try {
    const credentials = await jiraCredentials();
    if (credentials) {
      const http = createJiraHttp(credentials);
      const client = confluenceFrom(credentials);
      const [issue, remote] = await Promise.all([
        http.get(`/rest/api/3/issue/${encodeURIComponent(key)}`, { fields: LINK_FIELDS }).catch(() => null),
        http.get(`/rest/api/3/issue/${encodeURIComponent(key)}/remotelink`).catch(() => null),
      ]);
      found.parent = typeof issue?.fields?.parent?.key === 'string' ? issue.fields.parent.key : null;
      found.id = await findContract(key, JSON.stringify([issue?.fields ?? null, remote]), { page: (id) => client.page(id), search: (cql) => client.search(cql) });
    }
  } catch {
    found.id = null;
  }
  issueContracts.set(key, { ...found, at: Date.now() });
  return found;
}

async function contractFor(ticket: { key: string; sprintName?: string | null } | null | undefined): Promise<string | null> {
  if (!ticket?.key) return null;
  return (await ticketOrEpicContract(ticket.key, issueContract)) ?? (await contractPage(ticket.sprintName));
}

const blockerStatuses = new Map<string, { status: string | null; at: number }>();
async function blockerStatus(keys: string[]): Promise<Map<string, string | null>> {
  const stale = [...new Set(keys)].filter((key) => Date.now() - (blockerStatuses.get(key)?.at ?? 0) > TICKETS_TTL_MS);
  if (stale.length) {
    const fetched = await jiraClient().then((client) => client?.statusesOf(stale) ?? null).catch(() => null);
    if (fetched) for (const key of stale) blockerStatuses.set(key, { status: fetched.get(key) ?? null, at: Date.now() });
  }
  return new Map(keys.map((key) => [key, blockerStatuses.get(key)?.status ?? null]));
}

async function jiraClient(): Promise<JiraSprintClient | null> {
  const credentials = await jiraCredentials();
  return credentials ? new JiraSprintClient(createJiraHttp(credentials)) : null;
}

/** The developer's tickets Duet and the Conductor may act on: every own ticket except the hands-off ones. */
const myKeys = async () => {
  const handsOff = new Set((await readSettings()).handsOff);
  return new Set((await myTickets()).map((ticket) => String(ticket.key).toUpperCase()).filter((key) => !handsOff.has(key)));
};

const QA_SCAN_TTL_MS = 30_000;
let scanMemo: { at: number; value: ReturnType<typeof qaControlScan> } | null = null;

function qaRunIds(key: string): string[] {
  if (!/^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(key)) return [];
  try {
    return fs.readdirSync(path.join(qaDir(), 'runs', key)).filter((name) => RUN_ID.test(name));
  } catch {
    return [];
  }
}

const POSTED_KEY = 'posted';
const UAT_READY_KEY = 'uat-ready';
const DOCS_SYNC_KEY = 'docs-sync';
async function postedIds(): Promise<string[]> {
  const value = await storage.getCache(SOURCES_CACHE, POSTED_KEY).catch(() => null);
  return Array.isArray(value) ? value.map(String) : [];
}

async function prsWithSignals(key: string): Promise<Array<SenderPr & { repo: string; title: string; reviewDecision: string; approvals?: string[]; headSha: string }>> {
  const prs = (await github.cachedPullRequestsForTicket(key)) ?? [];
  const live = prs.filter((pr) => pr.status === 'open' || pr.status === 'draft');
  const signals = (live.length ? await github.getPullRequestSignals(key, live) : {}) as Record<string, { checks: string; reviewDecision: string; approvals?: string[] }>;
  return prs.map((pr) => ({ url: pr.url, number: pr.number, status: pr.status, repo: pr.repo, title: pr.title, checks: signals[pr.url]?.checks ?? 'none', reviewDecision: signals[pr.url]?.reviewDecision ?? 'none', approvals: signals[pr.url]?.approvals, headSha: pr.headSha }));
}

async function approvalCounts(key: string, prs: Array<{ title: string; reviewDecision: string; approvals?: string[] }>): Promise<(pr: { reviewDecision: string; approvals?: string[] }) => { have: number; needed: number; complete: boolean }> {
  const ticket = (await myTickets()).find((row) => String(row.key) === key);
  const needed = await mergeApprovalsNeeded(key, prs.map((pr) => pr.title), ticket ? { issueType: ticket.issueType ?? null, status: ticket.status ?? null } : undefined);
  return (pr) => approvalCount({ reviewDecision: pr.reviewDecision as ReviewDecision, approvals: pr.approvals }, needed);
}

async function approvalsComplete(key: string, prs: Array<{ title: string; reviewDecision: string; approvals?: string[] }>): Promise<(pr: { reviewDecision: string; approvals?: string[] }) => boolean> {
  const count = await approvalCounts(key, prs);
  return (pr) => count(pr).complete;
}

const pullFiles = new Map<string, string[]>();
async function cachedPullFiles(url: string): Promise<string[] | null> {
  const known = pullFiles.get(url);
  if (known) return known;
  const files = await pullChangedFiles(url);
  if (files) pullFiles.set(url, files);
  return files;
}
const UAT_FAILED_TTL_MS = 10 * 60_000;
const uatFailedTimes = new Map<string, { at: number; value: Date | null }>();
async function uatFailedAt(key: string): Promise<Date | null> {
  const hit = uatFailedTimes.get(key);
  if (hit && Date.now() - hit.at < UAT_FAILED_TTL_MS) return hit.value;
  const client = await jiraClient();
  if (!client) return null;
  const times = (await qaResultComments(client, key)).map((comment) => Date.parse(String(comment.created ?? ''))).filter(Number.isFinite);
  const value = times.length ? new Date(Math.max(...times)) : null;
  uatFailedTimes.set(key, { at: Date.now(), value });
  return value;
}
const uatReady = new UatReady({
  uatFailedAt,
  finishedRuns: finishedQaRuns,
  retryBrake: async () => (await readSettings()).retryBrake,
  tickets: async () => (await myTickets()).map((ticket) => ({ key: String(ticket.key), status: ticket.status ?? null })),
  latestRun: (key) => latestQaRun(key),
  lastMergeAt: (key) => conductorGates.lastMergeAt(key),
  testedGap: (key, run) => conductorGates.testedGap(key, run),
  pulls: async (key) => ((await github.cachedPullRequestsForTicket(key)) ?? []).filter((pr) => pr.status === 'merged').map((pr) => pr.url),
  mergedPulls: async (owner, repo): Promise<MergedPull[]> => {
    const client = await github.client();
    if (!client) throw new Error('GitHub token is not configured in Settings');
    const listed = await client.listPulls(`${owner}/${repo}`);
    return (listed.notModified ? [] : listed.pulls)
      .filter((pull: any) => typeof pull?.merged_at === 'string' && parsePull(String(pull.html_url ?? '')))
      .map((pull: any) => ({ url: String(pull.html_url), number: Number(pull.number), repo, mergedAt: String(pull.merged_at) }));
  },
  changedFiles: (url) => cachedPullFiles(url),
});
const UAT_READY_TTL_MS = 60_000;
let uatReadyCache: { at: number; rows: UatReadyRow[] } | null = null;
async function uatReadyRows(fresh: boolean): Promise<UatReadyRow[]> {
  if (!fresh && uatReadyCache && Date.now() - uatReadyCache.at < UAT_READY_TTL_MS) return uatReadyCache.rows;
  const rows = await uatReady.report();
  uatReadyCache = { at: Date.now(), rows };
  return rows;
}

const DOCS_SYNC_TTL_MS = 10 * 60_000;
let docsSyncCache: { at: number; prs: string[] } | null = null;
async function docsSyncPrs(fresh: boolean): Promise<string[]> {
  if (!fresh && docsSyncCache && Date.now() - docsSyncCache.at < DOCS_SYNC_TTL_MS) return docsSyncCache.prs;
  const prs = await github.docsSyncForMe();
  docsSyncCache = { at: Date.now(), prs };
  return prs;
}

const planLine = (item: PlanRow) => `[${item.id}] ${item.position + 1}. ${item.kind}${item.ticketKey ? ` ${item.ticketKey}` : ''}: ${item.title} (${item.state}${item.locked ? ', locked' : ''})`;

async function planTickets(): Promise<{ rows: any[]; plan: PlanTicket[]; waits: Map<string, string> }> {
  const rows = (await myTickets()).filter((ticket) => !isClosed(ticket.status));
  const own = new Map(rows.map((ticket) => [ticket.key, ticket.status]));
  const fetched = await blockerStatus(rows.flatMap(blockedByKeys).filter((key) => !own.has(key)));
  const statusOf = (key: string) => own.get(key) ?? fetched.get(key) ?? null;
  const waits = new Map<string, string>();
  const plan: PlanTicket[] = [];
  for (const ticket of rows) {
    const blockedBy = openBlockers(blockedByKeys(ticket), statusOf);
    for (const key of blockedBy) {
      if (waits.has(key)) continue;
      const open = ((await github.cachedPullRequestsForTicket(key).catch(() => null)) ?? []).filter((pr) => pr.status === 'open' || pr.status === 'draft');
      waits.set(key, open.length ? `waits ${open.map((pr) => `${(prSide(pr.url) ?? pr.repo).toUpperCase()} #${pr.number}`).join(', ')}` : `waits ${key}`);
    }
    plan.push({ key: ticket.key, title: ticket.title, status: ticket.status, sprintState: ticket.sprintState, acceptanceCriteria: ticket.acceptanceCriteria, blockedBy, contract: isPastDev(ticket.status) || !!(await contractFor(ticket)) });
  }
  return { rows, plan, waits };
}

const AC_DIR = () => path.join(os.homedir(), '.local/state/dock/duet-ac');
const QA_DIR = () => path.join(os.homedir(), '.local/state/dock/duet-qa');

/** Writes the ticket's Jira AC text where Duet reads it, rewriting only when it changed; returns the file path. */
const saveAcFile = (key: string, text: string) => saveTextFile(AC_DIR(), key, text);
const saveQaFile = (key: string, text: string) => saveTextFile(QA_DIR(), key, text);

async function saveTextFile(dir: string, key: string, text: string): Promise<string> {
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${key.replace(/[^A-Z0-9-]/gi, '')}.txt`);
  const before = await fs.promises.readFile(file, 'utf8').catch(() => null);
  if (before !== text) await fs.promises.writeFile(file, text, 'utf8');
  return file;
}

/** The developer's builds with guessed decisions still open, each with its Jira AC file; hands-off tickets are left out. */
async function pendingGuesses(rows: any[]): Promise<PendingGuesses[]> {
  const allowed = await myKeys();
  const acOf = new Map(rows.map((ticket) => [String(ticket.key).toUpperCase(), typeof ticket.acceptanceCriteria === 'string' ? ticket.acceptanceCriteria : '']));
  const pending: PendingGuesses[] = [];
  for (const run of await orchestratorService.list()) {
    if (run.kind !== 'build' || !allowed.has(run.key.toUpperCase())) continue;
    const open = ownerPending(run, await decisionGate.confirmed(run.key).catch(() => [])).decisions;
    if (!open.length) continue;
    const ac = acOf.get(run.key.toUpperCase())?.trim();
    pending.push({
      key: run.key,
      stage: run.stage ?? null,
      decisions: run.decisions.filter((decision) => open.includes(decision.n)).map((decision) => ({ n: decision.n, text: decision.text })),
      acFile: ac ? await saveAcFile(run.key, ac).catch(() => null) : null,
    });
  }
  return pending;
}

const guessShows = new GuessShows(duetStore, developer);
const GUESS_BOOT = Date.now().toString(36);
const ASKED_GUESS = /^D-(\d+) of ([A-Z][A-Z0-9]+-\d+):/;

async function askGuessDeveloper(key: string, n: number, why: string): Promise<void> {
  const question = `D-${n} of ${key}: Duet found no source (${why}). Keep or change it?`;
  if ((await duetStore.askedQuestions(developer())).has(question)) return;
  await duetStore.addDecision(developer(), key, question, ['Keep', 'Change']);
}

/** The GUESS Duet still answers: those handed to the developer are left out, and one skipped on two wakes is handed over now. */
async function openGuesses(rows: any[]): Promise<PendingGuesses[]> {
  const asked = new Set([...await duetStore.askedQuestions(developer())].flatMap((question) => {
    const match = ASKED_GUESS.exec(question);
    return match ? [`${match[2]}:${match[1]}`] : [];
  }));
  const { keep, giveUp } = await guessShows.split(withoutAsked(await pendingGuesses(rows), asked));
  for (const item of giveUp) await askGuessDeveloper(item.key, item.n, 'Duet skipped it on two wakes').catch(() => undefined);
  return keep;
}

/** Wakes Duet once per change of the open GUESS list, so the rest is answered without waiting for another event. */
async function nudgeGuesses(): Promise<void> {
  if (!(await conductorActive())) return;
  const open = await openGuesses(await myTickets());
  if (!open.length) return;
  const total = open.reduce((sum, item) => sum + item.decisions.length, 0);
  const signature = createHash('sha1').update(guessShows.signature(open)).digest('hex');
  await duetBus.emit({ source: 'Duet', kind: 'duet.guess-open', summary: `${total} GUESS still open: answer the next ones in "GUESS to answer"`, dedupKey: `guess-open:${GUESS_BOOT}:${signature}` });
}

/** The developer's builds that opened a pull request but stopped before the pr stage: their Ready and Discord post wait on it. */
async function unfinishedBuilds(): Promise<string[]> {
  const allowed = await myKeys();
  return (await orchestratorService.list())
    .filter((run) => run.kind === 'build' && allowed.has(run.key.toUpperCase()) && (run.prBe || run.prFe) && run.stage !== 'blocked' && !RELEASE_STAGES.has(run.stage) && !stillWorking(run))
    .map((run) => `${run.key}: ledger stage ${run.stage}${run.stage === 'evidence' ? ', no demo video yet (the Discord post waits on it)' : ''}`);
}

async function policyFactLines(items: PlanRow[]): Promise<string[]> {
  const rules = await policyRules();
  const now = new Date();
  const hits = items.filter((item) => !item.removed && item.ticketKey).flatMap((item) => matchPolicies(rules, { text: planLine(item), ticketKey: item.ticketKey }, now));
  return policyFacts(hits);
}

async function facts(items: PlanRow[]): Promise<RunnerFacts> {
  const { rows, plan, waits } = await planTickets();
  const { workable, held } = workableToday(plan, (key) => waits.get(key) ?? null);
  const merge: MergeTicket[] = [];
  const qa: Record<string, QaLite | null> = {};
  const approvals = new Map<string, string>();
  for (const ticket of rows) {
    const prs = await prsWithSignals(ticket.key).catch(() => []);
    if (prs.length) {
      const count = await approvalCounts(ticket.key, prs);
      const complete = (pr: (typeof prs)[number]) => count(pr).complete;
      const open = prs.filter((pr) => pr.status === 'open' || pr.status === 'draft');
      if (open.length) approvals.set(ticket.key, approvalsLine(open.map((pr) => ({ side: prSide(pr.url), number: pr.number, ...count(pr) }))));
      merge.push({
        ticketKey: ticket.key,
        prs: prs.filter((pr) => pr.status !== 'closed').map((pr) => ({ url: pr.url, side: prSide(pr.url), number: pr.number, checks: pr.checks, approved: complete(pr), merged: pr.status === 'merged' })),
        blocks: plan.filter((other) => other.blockedBy.includes(ticket.key)).length,
      });
    }
    const run = latestQaRun(ticket.key);
    qa[ticket.key] = run ? { runId: run.runId, verdict: run.verdict, state: run.state, smoke: run.smoke, failed: run.failed, partial: partialMissing(ticket.key, run.runId) > 0 } : null;
  }
  const mine = new Set(rows.map((ticket) => ticket.key));
  const qaComments = (await duetSources.qaCommentSignals().catch(() => [])).filter((comment) => mine.has(comment.key));
  const bugs = buggedTickets(rows, qa, recentImpactHits().filter((hit) => mine.has(hit.key)), qaComments);
  const ready = await uatReadyRows(false).catch(() => null);
  const bugLines: string[] = [];
  for (const bug of bugs) {
    const triage = await duetRunner.triage(bug);
    const text = bug.signal.startsWith('qa:') ? null : await latestQaComment(bug).catch(() => null);
    bugLines.push(bugLine(bug, triage, text ? await saveQaFile(bug.key, text).catch(() => null) : null));
  }
  const heldLines = held.map((ticket) => `${ticket.key}: ${ticket.reason}`);
  for (const ticket of held) {
    const grade = await ticketGrader.grade(ticket.key).catch(() => null);
    const missing = grade?.items.filter((item) => !item.ok).map((item) => item.text) ?? [];
    if (missing.length) heldLines.push(`${ticket.key} grade: ${missing.join(', ')}`);
  }
  const session = await duetStore.session(developer()).catch(() => null);
  const done = session?.lastWakeAt ? doneLines(await duetStore.actions(developer(), 40, session.lastWakeAt).catch(() => [])) : [];
  return {
    done,
    plan: items.filter((item) => !item.removed).sort((a, b) => a.position - b.position).map(planLine),
    workable: workable.map((ticket) => `${ticket.key} ${ticket.title} (${ticket.status})`),
    held: heldLines,
    mergeOrder: mergeOrder(merge).map((step) => `${step.ticketKey} ${step.mergeText}${step.ready ? '' : ` (not ready: CI or approval${approvals.get(step.ticketKey) ? `; approvals ${approvals.get(step.ticketKey)}` : ''})`}`),
    bugged: bugLines,
    uatReady: ready ? uatReadyFacts(ready) : [],
    guesses: await openGuesses(rows).then((open) => guessLines(open)).catch(() => []),
    unfinished: await unfinishedBuilds().catch(() => []),
    bugs,
    policies: await policyFactLines(items).catch(() => []),
    memory: await duetMemory(),
    decisions: (await duetStore.openDecisions(developer()).catch(() => [])).map((item) => `${item.ticketKey ? `${item.ticketKey}: ` : ''}${item.question}`),
    mcp: mcpWired((await readSettings()).duetMcp),
    shell: (await readSettings()).shellOps,
    brain: mcpWired((await readSettings()).duetMcp) && (await duetBrain.available()),
  };
}

const WAIT_SINCE_KEY = 'wait-since';
const REVIEW_SINCE_KEY = 'review-since';
const asSince = (value: unknown): Record<string, string> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, string> : {});
/** When DOCK first saw each key in its state; keys no longer in it are dropped. */
async function sinceMap(cacheKey: string, keys: string[], now: string): Promise<Record<string, string>> {
  const before = asSince(await storage.getCache(SOURCES_CACHE, cacheKey).catch(() => null));
  const after = Object.fromEntries(keys.map((key) => [key, before[key] ?? now]));
  if (JSON.stringify(before) !== JSON.stringify(after)) await storage.upsertCache(SOURCES_CACHE, cacheKey, after, 0).catch(() => undefined);
  return after;
}

async function sprintDeadline(sprint: string | null): Promise<string | null> {
  if (!sprint || sprint === 'No Sprint') return null;
  const found = (await sprintDashboardService.listSprints().catch(() => [])).find((item) => item.name === sprint);
  return found?.endDate ?? null;
}

/** Every ticket of the developer in the active sprint, with the open tickets and PRs it waits on (L2, L15). */
async function board(): Promise<RunnerBoard | null> {
  const all = await myTickets();
  if (!all.length) return null;
  const rows = all.filter((ticket) => String(ticket.sprintState ?? '').toUpperCase() === 'ACTIVE');
  const own = new Map(all.map((ticket) => [String(ticket.key), ticket.status ?? null]));
  const fetched = await blockerStatus(rows.flatMap(blockedByKeys).filter((key) => !own.has(key)));
  const statusOf = (key: string) => (own.has(key) ? own.get(key) : fetched.get(key)) ?? null;
  const prLabels = new Map<string, string[]>();
  const tickets: BoardTicket[] = [];
  const reviewWaits = new Map<string, string[]>();
  const mergeReady = new Map<string, string[]>();
  for (const ticket of rows) {
    const waitKeys = isDoneStatus(ticket.status) ? [] : openBlockers(blockedByKeys(ticket), statusOf);
    const waitsOn: string[] = [];
    for (const key of waitKeys) {
      if (!prLabels.has(key)) {
        const open = ((await github.cachedPullRequestsForTicket(key).catch(() => null)) ?? []).filter((pr) => pr.status === 'open' || pr.status === 'draft');
        prLabels.set(key, open.map((pr) => `${(prSide(pr.url) ?? pr.repo).toUpperCase()} #${pr.number}`));
      }
      waitsOn.push(key, ...(prLabels.get(key) ?? []));
    }
    if (!isDoneStatus(ticket.status) && !isTodoStatus(ticket.status) && !waitKeys.length) {
      const prs = await prsWithSignals(ticket.key).catch(() => []);
      const complete = prs.length ? await approvalsComplete(String(ticket.key), prs).catch(() => (pr: { reviewDecision: string }) => pr.reviewDecision === 'approved') : () => false;
      const open = prs.filter((pr) => pr.status === 'open' || pr.status === 'draft');
      const waiting = open.filter((pr) => !complete(pr)).map((pr) => pr.url);
      if (waiting.length) reviewWaits.set(ticket.key, waiting);
      else if (open.length && open.every((pr) => pr.status === 'open' && pr.checks === 'passing')) mergeReady.set(String(ticket.key), open.map((pr) => pr.url));
    }
    tickets.push({ key: String(ticket.key), title: String(ticket.title ?? ''), status: ticket.status ?? null, labels: Array.isArray(ticket.labels) ? ticket.labels.map(String) : [], waitsOn, waitKeys, teammate: waitKeys.some((key) => !own.has(key)), since: null, reviewWait: null, mergeReady: mergeReady.get(String(ticket.key)) ?? null });
  }
  const now = new Date().toISOString();
  const waitSince = await sinceMap(WAIT_SINCE_KEY, tickets.filter((ticket) => ticket.waitKeys.length).map((ticket) => `${ticket.key}>${ticket.waitKeys.join(',')}`), now);
  const reviewSince = await sinceMap(REVIEW_SINCE_KEY, [...reviewWaits].map(([key, prs]) => `${key}>${prs.join(',')}`), now);
  for (const ticket of tickets) {
    if (ticket.waitKeys.length) ticket.since = waitSince[`${ticket.key}>${ticket.waitKeys.join(',')}`] ?? null;
    const prs = reviewWaits.get(ticket.key);
    if (prs) ticket.reviewWait = { prs, since: reviewSince[`${ticket.key}>${prs.join(',')}`] ?? null };
  }
  const sprint = rows.find((ticket) => ticket.sprintName && ticket.sprintName !== 'No Sprint')?.sprintName ?? null;
  return { tickets, sprint, deadline: await sprintDeadline(sprint) };
}

const AGENDA_KEY = 'agenda';
const readDaily = async (): Promise<DuetDaily> => readDuetDaily(await setting(DUET_DAILY_KEY));
const isAgenda = (value: unknown): value is Agenda => !!value && typeof value === 'object' && typeof (value as Agenda).date === 'string' && typeof (value as Agenda).text === 'string' && Array.isArray((value as Agenda).lines);

async function lastAgenda(): Promise<Agenda | null> {
  const value = await storage.getCache(SOURCES_CACHE, AGENDA_KEY).catch(() => null);
  return isAgenda(value) ? value : null;
}

async function agendaToday(template: string): Promise<Agenda> {
  const date = wibDay(new Date());
  const [boardNow, threads, qaJobs, guesses] = await Promise.all([
    board().catch(() => null),
    threadService.stored().then((rows) => [...rows.values()].map((row) => ({ kind: row.kind, state: row.state, title: row.title, url: row.url, tickets: row.tickets }))).catch(() => []),
    conductorStore.listJobs({ kind: 'qa', states: ['queued', 'held', 'running'], limit: 20 }).then((jobs) => jobs.map((job) => ({ ticketKey: job.ticketKey, state: job.state }))).catch(() => []),
    myTickets().then(pendingGuesses).then((list) => list.map((item) => ({ key: item.key, count: item.decisions.length }))).catch(() => []),
  ]);
  return buildAgenda(template, agendaFrom({ date, board: boardNow, threads, qaJobs, guesses }), date);
}

async function startDecisions(): Promise<Map<string, StartDecision>> {
  return readStartDecisions(await storage.getCache(SOURCES_CACHE, START_DECISIONS_KEY).catch(() => null));
}

const saveStartDecisions = (decisions: Map<string, StartDecision>) => storage.upsertCache(SOURCES_CACHE, START_DECISIONS_KEY, storedDecisions(decisions), 0);

/** Duet's "Can it start?" for each To Do ticket it has not decided, or whose answer changed; a developer's hold stays. */
async function decideStarts(rows: Array<{ key: string; waitKeys: string[] }>): Promise<StartDecision[]> {
  const decisions = await startDecisions();
  const open = rows.filter((row) => decisions.get(row.key)?.by !== 'developer');
  if (!open.length) return [];
  const checks = await orchestratorCron.startChecks(open.map((row) => row.key));
  const at = new Date().toISOString();
  const changed: StartDecision[] = [];
  for (const row of open) {
    const check = checks.get(row.key);
    if (!check) continue;
    const next = decideStart(row.key, check, at, row.waitKeys);
    if (sameDecision(decisions.get(row.key), next)) continue;
    decisions.set(row.key, next);
    changed.push(next);
  }
  if (changed.length) await saveStartDecisions(decisions);
  return changed;
}

const acCount = (text: string | null | undefined) => {
  const numbers = [...String(text ?? '').matchAll(/\bAC[- ]?(\d{1,3})\b/gi)].map((match) => Number(match[1]));
  return numbers.length ? Math.max(...numbers) : null;
};

let ownJiraAccount: string | null = null;
async function ownJiraId(client: JiraSprintClient): Promise<string | null> {
  if (!ownJiraAccount) ownJiraAccount = (await client.me().catch(() => null))?.accountId ?? null;
  return ownJiraAccount;
}

export async function qaResultComments(client: JiraSprintClient, key: string) {
  const own = await ownJiraId(client);
  return (await client.comments(key)).filter((comment) => parseUatComment(key, comment) && isQaResultComment({ text: commentText(comment.body), authorId: comment.authorId }, own));
}

const qaCommentTexts = new Map<string, string | null>();
async function latestQaComment(bug: BugTicket): Promise<string | null> {
  const cacheKey = `${bug.key}|${bug.signal}`;
  if (qaCommentTexts.has(cacheKey)) return qaCommentTexts.get(cacheKey) ?? null;
  const client = await jiraClient();
  if (!client) return null;
  const comments = await qaResultComments(client, bug.key);
  const id = bug.signal.startsWith('qa-comment:') ? bug.signal.slice('qa-comment:'.length) : null;
  const comment = (id ? comments.find((item) => item.id === id) : null) ?? comments.at(-1);
  const text = comment ? commentText(comment.body) : null;
  for (const stale of qaCommentTexts.keys()) if (stale.startsWith(`${bug.key}|`)) qaCommentTexts.delete(stale);
  qaCommentTexts.set(cacheKey, text);
  return text;
}

/** The evidence a REVISION triage reads: the local run's failed TCs with their AC, or the UAT QA comment. */
async function triageEvidence(bug: BugTicket): Promise<RevisionEvidence | null> {
  if (bug.signal.startsWith('qa:')) {
    const run = latestQaRun(bug.key);
    if (!run) return null;
    const ticket = (await myTickets()).find((row) => row.key === bug.key);
    const merged = await conductorGates.lastMergeAt(bug.key).catch(() => null);
    const stale = staleRun(run, bug.key, merged, merged ? await conductorGates.testedGap(bug.key, run).catch(() => null) : null);
    const failed = run.tcs.filter((tc) => tc.state === 'failed').map((tc) => tc.id);
    const flaky = (await readSettings()).flakyQuarantine ? quarantinedTcs(bug.key, run.runId) : undefined;
    const prs = ((await github.cachedPullRequestsForTicket(bug.key).catch(() => null)) ?? []).filter((pr) => pr.status !== 'closed');
    const files = (await Promise.all(prs.map((pr) => cachedPullFiles(pr.url).catch(() => null)))).flatMap((list) => list ?? []);
    return {
      run: { runId: run.runId, failed: run.failed, blocked: run.blocked, tcs: run.tcs.map((tc) => ({ id: tc.id, state: tc.state, ac: tc.ac, note: tc.note })) },
      acCount: acCount(ticket?.acceptanceCriteria),
      error: run.error,
      stale,
      logSignals: logSignals(bug.key, run.runId),
      flaky,
      touch: touchMap(bug.key, failed, files),
    };
  }
  if (bug.signal.startsWith('qa-comment:') || bug.signal.startsWith('uat-bug:')) {
    const text = await latestQaComment(bug);
    return text ? { comment: text.slice(0, 2000) } : null;
  }
  return null;
}

/** L14: the Duet session sits on the workspace machine with the Duet- title and the read-only guard, an ingest token exists, the Conductor answers. */
async function health(): Promise<string[]> {
  const problems: string[] = [];
  if (dockMode() !== 'workspace') problems.push(`DOCK runs in ${dockMode()} mode, not workspace`);
  if (!guarded) problems.push('the Duet read-only tool profile (guard) is not installed');
  const session = await duetStore.session(developer()).catch(() => null);
  if (session?.chatSessionId) {
    const chat = await storage.getChatSession(session.chatSessionId).catch(() => null);
    if (!chat) problems.push('the Duet chat session is missing');
    else {
      if (chat.machine !== 'workspace') problems.push(`the Duet session runs on machine ${chat.machine}, not workspace`);
      if (!/^Duet-/.test(chat.title ?? '')) problems.push(`the Duet session title "${chat.title ?? ''}" does not start with Duet-`);
    }
  }
  const tokens = await storage.getIngestTokens().catch(() => null);
  if (!process.env.DOCK_INGEST_TOKEN && !tokens?.length) problems.push('no ingest token: session hooks cannot report to DOCK');
  if (!(await conductor.view().then(() => true, () => false))) problems.push('the Conductor gate does not answer');
  return problems;
}

export const duetBus = new DuetBus({
  store: duetStore,
  developer,
  myKeys,
  myDiscordIds: async () => [await setting('discordUserId'), (await readSettings()).discordUserId].filter((id): id is string => !!id),
  now: () => new Date(),
});

const discordDm = new DiscordDm({
  token: async () => (await discordReader.config())?.token ?? null,
  request: async (path, token, body) => {
    const response = await fetch(`${discordApiBase()}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  },
});

const recordAction = (input: { source: string; saw: string; did: string; result: string; ticketKey?: string | null; jobId?: string | null }) =>
  duetStore.recordAction({ developer: developer(), ...input });

const DIGEST_PUSH_KEY = 'digest-pushed-at';

async function digestPushTick(now = new Date()): Promise<boolean> {
  const settings = await readSettings();
  if (!settings.escalation) return false;
  const stored = await storage.getCache(SOURCES_CACHE, DIGEST_PUSH_KEY).catch(() => null);
  const parsed = typeof stored === 'string' ? new Date(stored) : null;
  const last = parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
  const pending = await duetStore.countMessages(developer(), { role: 'duet', level: 'important', at: { gt: last ?? wibMidnight(now) } });
  if (!digestPushDue({ last, now, hours: settings.digestHours, pending })) return false;
  await duetNotify.pushDigest(pending);
  await storage.upsertCache(SOURCES_CACHE, DIGEST_PUSH_KEY, now.toISOString(), 0);
  return true;
}

export const duetNotify = new DuetNotify({
  settings: readSettings,
  push: (message) => pushService.send(message),
  dm: (userId, content) => discordDm.send(userId, content),
  record: (saw, did, result, ticketKey) => recordAction({ source: 'Duet', saw, did, result, ticketKey }),
});

const runGit = promisify(execFile);
const gitIn = async (cwd: string, args: string[]) => (await runGit('git', ['-c', `safe.directory=${cwd}`, ...args], { cwd, timeout: 15_000, maxBuffer: 1 << 20 })).stdout.trim();
const QA_TC_LIMIT = 15;
const QA_PREFLIGHT = /preflight|prepar|worktree|fresh/i;
const PR_LIMIT = 6;

const FULL_SHA = /^[0-9a-f]{40}$/;
const mentions = (entry: string, ref: string) => new RegExp(`${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`).test(entry);

async function containsLocally(cwd: string, sha: string): Promise<boolean | null> {
  if (!FULL_SHA.test(sha)) return null;
  try {
    await runGit('git', ['-c', `safe.directory=${cwd}`, 'merge-base', '--is-ancestor', '--end-of-options', sha, 'HEAD'], { cwd, timeout: 15_000 });
    return true;
  } catch (error) {
    return (error as { code?: unknown }).code === 1 ? false : null;
  }
}

export const duetMcp = new DuetMcp({
  enabled: async () => (await readSettings()).duetMcp,
  owns: async (key) => (await myKeys()).has(key),
  ownKeys: async () => [...(await myKeys())],
  jobs: async (key) => {
    const own = await myKeys();
    const since = new Date(Date.now() - 24 * 3600_000);
    const rows = key
      ? await conductorStore.listJobs({ ticketKey: key, since, limit: 20, newestFirst: true })
      : (await conductorStore.listJobs({ states: ['queued', 'held', 'running'], limit: 60, newestFirst: true })).filter((job) => job.ticketKey && own.has(job.ticketKey.toUpperCase()));
    return rows.map((job) => ({ id: job.id, kind: job.kind, ticketKey: job.ticketKey, weight: job.weight, state: job.state, slot: job.slot, holdReason: framed(firstLine(job.holdReason)), result: framed(firstLine(job.result)), attempts: job.attempts, createdAt: iso(job.createdAt), startedAt: iso(job.startedAt), finishedAt: iso(job.finishedAt) }));
  },
  qaRun: async (key, runId) => {
    const run = runId ? [latestQaRun(key), ...finishedQaRuns(key, 10).map((item) => item.run)].find((item) => item?.runId === runId) ?? null : latestQaRun(key);
    if (!run) return null;
    const merged = await conductorGates.lastMergeAt(key).catch(() => null);
    return {
      runId: run.runId, state: run.state, verdict: run.verdict, rule: run.rule, smoke: run.smoke,
      passed: run.passed, failed: run.failed, blocked: run.blocked, startedAt: run.startedAt, finishedAt: run.finishedAt,
      error: framed(firstLine(run.error)),
      preflight: { refused: run.error?.startsWith('Preflight refused:') ? framed(firstLine(run.error)) : null, steps: run.steps.filter((step) => QA_PREFLIGHT.test(`${step.id} ${step.label}`)).map((step) => ({ id: step.id, state: step.state })) },
      testedHead: qaTestedHeads(key, run.runId),
      lastMergeAt: iso(merged),
      notPassed: run.tcs.filter((tc) => tc.state !== 'passed' && tc.state !== 'skipped').slice(0, QA_TC_LIMIT).map((tc) => ({ id: tc.id, kind: tc.state, ac: tc.ac, title: framed(firstLine(tc.title)), error: framed(firstLine(tc.note)) })),
    };
  },
  worktree: async (key) => {
    const list = await worktrees.list(true);
    const pulls = (await github.cachedPullRequestsForTicket(key).catch(() => null)) ?? [];
    const merged = pulls.filter((pr) => pr.status === 'merged');
    const client = merged.length ? await github.client().catch(() => null) : null;
    const shas = new Map<string, string | null>();
    for (const pr of merged.slice(0, PR_LIMIT)) {
      const detail = await client?.getPRStatus(pr.owner, pr.repo, Number(pr.number)).catch(() => null);
      const merge = String(detail?.merge_commit_sha ?? '');
      shas.set(`${pr.repo}#${pr.number}`, FULL_SHA.test(merge) ? merge : null);
    }
    const rows = [];
    for (const row of list.rows.filter((item) => item.ticketKey === key)) {
      let head: { sha: string; subject: string } | null = null;
      try {
        const [sha, subject] = (await gitIn(row.path, ['log', '-1', '--format=%H%x1f%s'])).split('\x1f');
        head = { sha, subject: framed(firstLine(subject)) };
      } catch {
        head = null;
      }
      const sameRepo = merged.filter((pr) => String(pr.repo) === row.repo || row.pulls.some((entry) => mentions(entry, `${pr.repo}#${pr.number}`)));
      rows.push({
        repo: row.repo, path: row.path, branch: row.branch, dirty: row.dirty, head,
        ticketMerged: row.merge,
        mergedPulls: await Promise.all(sameRepo.slice(0, PR_LIMIT).map(async (pr) => {
          const sha = shas.get(`${pr.repo}#${pr.number}`) ?? null;
          return { pr: `${pr.repo}#${pr.number}`, mergeSha: sha, headContains: sha && head ? await containsLocally(row.path, sha) : null };
        })),
      });
    }
    return { ticketKey: key, error: framed(firstLine(list.error)), worktrees: rows };
  },
  prs: async (key) => {
    const prs = await prsWithSignals(key);
    const count = await approvalCounts(key, prs);
    const out = [];
    for (const pr of prs.slice(0, PR_LIMIT)) {
      const parsed = parsePull(pr.url);
      const open = pr.status === 'open' || pr.status === 'draft';
      const conflict = open && parsed ? await github.checkConflicts(parsed.owner, parsed.repo, parsed.number).then((answer) => answer.hasConflict === true).catch(() => null) : null;
      const approvals = open ? count(pr) : null;
      out.push({ url: pr.url, number: pr.number, side: prSide(pr.url), state: pr.status, ci: pr.checks, approvals: approvals ? `${approvals.have}/${approvals.needed}` : null, approved: approvals?.complete ?? null, headSha: pr.headSha, mergeable: conflict === null ? null : !conflict });
    }
    return out;
  },
  jiraThread: async (key) => {
    const client = await jiraClient();
    if (!client) return [];
    const own = await ownJiraId(client);
    return (await client.comments(key)).slice(-5).map((comment) => ({ id: comment.id, created: comment.created, mine: Boolean(own && comment.authorId === own), text: framed(commentText(comment.body).slice(0, 800)) }));
  },
  discordThreads: async (key) => {
    const own = webhookIdOf(String((await storageAPI.getSettings()).discordWebhookUrl || ''));
    return [...(await threadService.stored()).values()].filter((row) => row.tickets.includes(key)).map((row) => ({
      title: framed(String(row.title ?? '').slice(0, 200)), kind: row.kind, state: row.state,
      messages: row.messages.slice(-10).map((message) => ({ author: message.author, mine: ownMessage(message, own), text: framed(String(message.text ?? '').slice(0, 600)) })),
    }));
  },
  qaComments: async (key) => {
    const client = await jiraClient();
    if (!client) return [];
    return (await qaResultComments(client, key)).map((comment) => ({ id: comment.id, created: comment.created, text: framed(commentText(comment.body).slice(0, 800)) }));
  },
  deploy: async (key) => {
    const gate = await deployGateFor(key);
    return { ready: gate.ready, summary: framed(firstLine(gate.summary)), repos: gate.repos.slice(0, PR_LIMIT) };
  },
  dossier: async (key) => {
    const dossier = await new Dossiers(duetStore, developer).read(key);
    return {
      ...dossier,
      triage: dossier.triage && { ...dossier.triage, evidence: framed(dossier.triage.evidence) },
      decisions: dossier.decisions.map((item) => ({ ...item, text: framed(item.text) })),
      attempts: dossier.attempts.map((item) => ({ ...item, what: framed(item.what), result: framed(item.result) })),
    };
  },
  guide: async (key, part, source) => {
    const ticket = await jiraAPI.getTicket(key).catch(() => null);
    const link = developerReferenceLink(ticket?.developerContext);
    const sprint = ticket?.sprintName && ticket.sprintName !== 'No Sprint' ? ticket.sprintName : null;
    const { sprintSourcesService } = await import('./sprint-draft-live');
    const sources = sprint ? await sprintSourcesService.get(sprint).catch(() => null) : null;
    const contract = sources ? firstLink(sources.contract) : null;
    const target = source === 'contract' ? contract : link;
    const id = target ? confluencePageId(target) : null;
    let page: unknown = target ? 'the link names no Confluence page id' : source === 'contract' ? 'the sprint sources have no contract link' : 'the ticket has no Developer Context page';
    if (id) {
      const credentials = await jiraCredentials();
      const body = credentials ? await confluenceFrom(credentials).pageBody(id).catch(() => null) : null;
      const chunk = body ? textPart(storageText(body.storage), part) : null;
      page = body && chunk ? { source, title: body.page.title, version: body.page.version, part: chunk.part, parts: chunk.parts, text: framed(chunk.text) } : 'the page could not be read';
    }
    return {
      developerReference: link,
      contract,
      page,
      sprint,
      sprintSources: sources ? Object.fromEntries(Object.entries(sources).map(([field, value]) => [field, framed(String(value ?? ''))])) : null,
    };
  },
  policy: async (key) => visiblePolicies(await policyRules(), key, await myKeys(), new Date()),
  brain: duetBrain,
});

const fetchTool = (fresh: boolean): ToolFetch => async (tool, args) => {
  const out = await (fresh ? duetMcp.callFresh(tool, args) : duetMcp.call(tool, args));
  if (out.isError) return null;
  try {
    return JSON.parse(out.text) as unknown;
  } catch {
    return null;
  }
};
const toolFetch = fetchTool(false);
const freshFetch = fetchTool(true);

const CRITIQUED_MAX = 200;
const critiqued = new Map<string, string>();
async function criticReply(message: { id: string | number; text: string }): Promise<string> {
  const settings = await readSettings();
  if (!settings.claimCritic || !mcpWired(settings.duetMcp)) return message.text;
  const id = String(message.id);
  const seen = critiqued.get(id);
  if (seen !== undefined) {
    critiqued.delete(id);
    critiqued.set(id, seen);
    return seen;
  }
  const outcome = await criticText(message.text, toolFetch).catch(() => null);
  if (!outcome) return message.text;
  if (critiqued.size >= CRITIQUED_MAX) critiqued.delete(critiqued.keys().next().value as string);
  critiqued.set(id, outcome.text);
  for (const result of outcome.results) {
    const row = await duetStore.addClaim(developer(), { ticketKey: result.ticketKey, text: result.text, evidenceRef: result.evidenceRef }).catch(() => null);
    if (row && result.verdict !== 'unchecked') await duetStore.updateClaim(row.id, { verified: result.verdict === 'ok', critic: result.verdict === 'ok' ? 'ok' : result.verdict === 'corrected' ? 'corrected' : 'rejected' }).catch(() => undefined);
  }
  return outcome.text;
}

async function ownerTyped(sessionId: string): Promise<boolean> {
  const users = (await storage.getChatMessages(sessionId, { afterId: 0 }, 500).catch(() => [])).filter((message) => message.role === 'user');
  let last = 0;
  users.forEach((message, index) => {
    if (message.text.startsWith(DELEGATION_PROMPT_START) || sentByDock(sessionId, message.text)) last = index;
  });
  return users.length > last + 1;
}

const DELEGATION_RESENDS = 2;
const delegationSent = new Map<string, number>();
async function checkDelegation(turn: { sessionId: string; ticketKey: string | null }): Promise<void> {
  const settings = await readSettings();
  if (!turn.ticketKey || !settings.delegationCheck || !mcpWired(settings.duetMcp)) return;
  if (!(await myKeys()).has(turn.ticketKey.toUpperCase())) return;
  const chat = await storage.getChatSession(turn.sessionId).catch(() => null);
  const driven = chat?.origin === 'cron' || (await storage.getNewestChatMessage(turn.sessionId, 'user'))?.text.startsWith(DELEGATION_PROMPT_START);
  if (!driven || (await ownerTyped(turn.sessionId))) return;
  const message = await storage.getNewestChatMessage(turn.sessionId, 'assistant');
  if (!message || !isDoneReport(message.text)) return;
  const sent = delegationSent.get(turn.sessionId) ?? 0;
  if (sent >= DELEGATION_RESENDS) return;
  const gaps = await delegationGaps(turn.ticketKey, toolFetch);
  if (!gaps.length) return;
  delegationSent.set(turn.sessionId, sent + 1);
  if (settings.dryRun) {
    await recordAction({ source: 'Duet', saw: 'Task session said done', did: `Would send ${turn.ticketKey} back`, result: 'dry-run', ticketKey: turn.ticketKey });
    return;
  }
  await chatService.sendMessage(turn.sessionId, delegationPrompt(gaps), await orchestratorService.machines(), { cronSlot: false, mode: 'queue' });
  await duetBus.emit({ source: 'Session', kind: 'delegation.resent', ticketKey: turn.ticketKey, summary: `The Task session said done; DOCK sent it back: ${gaps.join('; ').slice(0, 300)}`, dedupKey: `delegation:${turn.sessionId}:${sent + 1}`, payload: { sessionId: turn.sessionId, quiet: true } });
}

const shellBinaries = new Map<string, string | null>();
const shellBinary = (name: 'git' | 'gh') => {
  if (!shellBinaries.has(name)) shellBinaries.set(name, findBinary(name, process.env.PATH ?? process.env.Path ?? '', process.platform, isFile));
  return shellBinaries.get(name) ?? null;
};
let noHooksDir: string | null = null;
const shellDeps: ShellDeps = {
  worktrees: async () => {
    const own = await myKeys();
    return (await worktrees.list(true)).rows.filter((row) => row.ticketKey && own.has(row.ticketKey.toUpperCase())).map((row) => row.path);
  },
  repos: async () => String((await storageAPI.getSettings()).githubRepos || '').split(',').map((repo) => repo.trim()).filter((repo) => repo.includes('/')),
  myKeys,
  stopRunner: (key) => stopQaRunner(key),
  exec: async (file, args) => {
    const binary = shellBinary(file);
    if (!binary) throw new Error(`${file} was not found on PATH`);
    const token = file === 'gh' ? String((await storageAPI.getSettings()).githubToken || '') : '';
    return (await runGit(binary, args, { timeout: 30_000, maxBuffer: 1 << 20, env: shellEnv(process.env, process.platform, token || undefined) })).stdout;
  },
  query: async (name, key) => (name === 'jobs'
    ? prisma.conductorJob.findMany({ where: { ticketKey: key }, select: { id: true, kind: true, state: true, holdReason: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 20 })
    : prisma.duetEvent.findMany({ where: { developer: developer(), ticketKey: key }, select: { kind: true, summary: true, receivedAt: true }, orderBy: { receivedAt: 'desc' }, take: 20 })),
  hooksDir: () => {
    if (process.platform !== 'win32') return '/dev/null';
    noHooksDir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'dock-nohooks-'));
    if (fs.readdirSync(noHooksDir).length) throw new Error('the empty hooks directory is not empty: the shell is refused');
    return noHooksDir;
  },
  taskLive: async (worktree) => {
    const wanted = worktree.replace(/\\/g, '/').replace(/\/+$/, '');
    const row = (await worktrees.list(true)).rows.find((item) => item.path.replace(/\\/g, '/').replace(/\/+$/, '') === wanted);
    if (!row?.ticketKey) return true;
    return (await conductorStore.listJobs({ kind: 'task', ticketKey: row.ticketKey.toUpperCase(), states: ['queued', 'held', 'running'], limit: 1 })).length > 0;
  },
};

export const duetRunner = new DuetRunner({
  finishedRuns: finishedQaRuns,
  state: duetStore,
  dossier: new Dossiers(duetStore, developer),
  developer,
  now: () => new Date(),
  store: duetStore,
  bus: duetBus,
  myKeys,
  conductor: {
    enqueue: (job) => conductor.enqueue(job as JobInput),
    limits: () => conductor.limits(),
    capacity: () => conductor.capacity(),
    cancel: (jobId) => cancelJob(jobId),
    prioritizeQa: (key) => conductor.prioritizeQa(key),
    jobSession: async (jobId) => (await conductorStore.getJob(jobId))?.sessionId ?? null,
    pendingBuilds: async () => (await conductorStore.listJobs({ kind: 'build', states: ['queued', 'held'] })).length,
    openJobs: async () => (await conductorStore.listJobs({ states: ['queued', 'held', 'running'] })).map((job) => ({ kind: job.kind, ticketKey: job.ticketKey, state: job.state })),
    openBuilds: async () => (await conductorStore.listJobs({ kind: 'build', states: ['queued', 'held', 'running'] })).map((job) => job.ticketKey).filter((key): key is string => !!key),
  },
  stopWork: (key, what) => stopWork(key, what),
  qaNote: (key, text) => qaNote(key, text),
  clearQaLabels: (key) => clearQaLabels(key),
  addLabels: async (key, labels) => { for (const label of labels) await jiraAPI.addLabel(key, label); },
  disablePolicy: (id) => duetStore.setPolicyEnabled(id, false),
  proposeFix: (input, now) => writeProposal(defaultBlackboardRoot(), input, now),
  reviewNow: async (prUrl) => (await import('./auto-review-live')).autoReview.reviewNow(prUrl),
  shell: (cmd) => runShell(cmd, shellDeps),
  quota: async () => {
    const window = chatService.statusSnapshot('workspace').limits?.sevenDay;
    return window ? { usedPercentage: window.usedPercentage, resetsAt: window.resetsAt ? new Date(window.resetsAt) : null } : null;
  },
  announce: (key, text) => duetSenders.announce(key, text),
  conductorSummary: async () => {
    const view = await conductor.view();
    if (!view) return null;
    const slots = view.slots.map((slot) => `${slot.name}: ${slot.holder ?? 'free'}`).join(', ');
    const since = new Date(Date.now() - 3 * 3600_000);
    const jobs = (await conductorStore.listJobs({ since, limit: 40, newestFirst: true }).catch(() => [])).filter((job) => job.state !== 'dropped');
    return [`${view.holding ? `Holding new work: ${view.reason}` : 'Taking new work'} · ${view.limits} · ${view.queue} queued · ${slots}`, ...conductorJobLines(jobs)].join('\n');
  },
  settings: readSettings,
  memory: duetMemory,
  facts,
  createSession: (title, options) => chatService.createSession({ title, machine: 'workspace', origin: 'cron', options }),
  sendMessage: async (sessionId, text, options) => {
    const settings = await readSettings();
    const mcp = mcpWired(settings.duetMcp);
    const sent = mcp || settings.shellOps ? text.replace(DUET_PROTOCOL, duetProtocol(mcp, settings.shellOps)) : text;
    const result = await chatService.sendMessage(sessionId, sent, await orchestratorService.machines(), { cronSlot: false, options });
    await guessShows.count(shownGuessLines(text));
    return result;
  },
  busy: async (sessionId) => sessionBusy((states, since) => storage.countChatMessagesInState(sessionId, states, since), new Date(), (await readSettings()).reliableEvents),
  newestReply: async (sessionId) => {
    const message = await storage.getNewestChatMessage(sessionId, 'assistant');
    return message ? { id: message.id, text: await criticReply(message) } : null;
  },
  sessionDetail: async (sessionId) => (await storage.getChatSession(sessionId))?.statusDetail ?? null,
  notify: (input) => duetNotify.notify(input),
  uatFixFlow: async () => readUatBugFix(await setting(UAT_BUG_FIX_KEY)).enabled,
  qaAutoFix: async (key) => (await qaEnabled()) && (await qaTickets()).includes(key),
  uatReady: (fresh) => uatReadyRows(fresh),
  lastUatReady: async () => {
    const value = await storage.getCache(SOURCES_CACHE, UAT_READY_KEY).catch(() => null);
    return typeof value === 'string' ? value : null;
  },
  saveUatReady: (signature) => storage.upsertCache(SOURCES_CACHE, UAT_READY_KEY, signature, 0),
  docsSync: (fresh) => docsSyncPrs(fresh).catch(() => null),
  lastDocsSync: async () => {
    const value = await storage.getCache(SOURCES_CACHE, DOCS_SYNC_KEY).catch(() => null);
    return typeof value === 'string' ? value : null;
  },
  saveDocsSync: (signature) => storage.upsertCache(SOURCES_CACHE, DOCS_SYNC_KEY, signature, 0),
  board,
  labels: (key) => jiraAPI.labelsNow(key),
  statusNow: (key) => jiraAPI.statusNow(key),
  startProgress: (key) => jiraAPI.transitionTicket(key, 'In Progress'),
  dropHandsOff: async (keys) => {
    const drop = new Set(keys.map((key) => key.toUpperCase()));
    const current = await readSettings();
    await storage.upsertSetting(DUET_SETTINGS_KEY, JSON.stringify({ ...current, handsOff: current.handsOff.filter((key) => !drop.has(key.toUpperCase())) }), 'Duet: model, effort, push and Discord DM');
  },
  crossCheck: async (op) => {
    const mode = (await readSettings()).crossCheck;
    if (mode !== 'rules') return null;
    const rfp = op.type === 'status' && /^ready for production$/i.test(op.target.trim());
    const uatDone = rfp ? await Promise.all([jiraAPI.statusNow(op.ticketKey), jiraAPI.labelsNow(op.ticketKey)]).then(([status, labels]) => uatPassed({ status, labels })).catch(() => false) : false;
    const verdict = await crossCheck(mode, { ...op, ...(op.type === 'status' ? { uatPassed: uatDone } : {}) }, freshFetch).catch(() => null);
    if (!verdict || verdict.ok) return null;
    const row = await duetStore.addClaim(developer(), { ticketKey: op.ticketKey, text: `Cross-check held ${op.type} ${op.ticketKey}: ${verdict.reason}`, evidenceRef: op.type === 'merge' ? 'dock_pr' : 'dock_qa_run' }).catch(() => null);
    if (row) await duetStore.updateClaim(row.id, { verified: false, critic: 'held' }).catch(() => undefined);
    return verdict.reason;
  },
  prBase: async (url) => {
    const pull = parsePull(url);
    return pull ? (await github.pullState(pull.owner, pull.repo, pull.number)).base || null : null;
  },
  triageEvidence,
  latestRun: (key) => latestQaRun(key),
  health,
  daily: readDaily,
  agenda: (template) => agendaToday(template),
  lastAgenda,
  saveAgenda: (agenda) => storage.upsertCache(SOURCES_CACHE, AGENDA_KEY, agenda, 0),
  startDecisions,
  decideStarts,
  newId: () => randomUUID(),
  setTimer: (fn, ms) => setTimeout(fn, ms).unref(),
  clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
});
duetBus.onEvent = (event) => duetRunner.onEvent(event);

export const duetSources = new DuetSources({
  active: conductorActive,
  emit: (input) => duetBus.emit(input),
  cacheGet: (key) => storage.getCache(SOURCES_CACHE, key).catch(() => null),
  cacheSet: (key, value) => storage.upsertCache(SOURCES_CACHE, key, value, 0),
  myTickets: async () => (await myTickets()).map((ticket) => ({ key: ticket.key, status: ticket.status, blockedBy: blockedByKeys(ticket) })),
  setMyTickets: (rows) => {
    if (rows.length) {
      tickets = rows;
      ticketsAt = Date.now();
    }
  },
  session: async (sessionId) => {
    const row = await storage.getChatSession(sessionId);
    return row ? { title: row.title ?? '', ticketKey: row.ticketKey, statusDetail: row.statusDetail } : null;
  },
  lastAssistantText: async (sessionId) => (await storage.getNewestChatMessage(sessionId, 'assistant'))?.text ?? null,
  pullRequests: async (key) => ((await github.cachedPullRequestsForTicket(key)) ?? []).map((pr) => ({ url: pr.url, status: pr.status, number: pr.number, repo: pr.repo })),
  signals: async (key, prs) => {
    const full = ((await github.cachedPullRequestsForTicket(key)) ?? []).filter((pr) => prs.some((item) => item.url === pr.url));
    const signals = (await github.getPullRequestSignals(key, full)) as Record<string, { checks: string; reviewDecision: string; approvals?: string[] }>;
    const needed = await mergeApprovalsNeeded(key, full.map((pr) => pr.title ?? '')).catch(() => undefined);
    return Object.fromEntries(Object.entries(signals).map(([url, signal]) => [url, { ...signal, needed }]));
  },
  qaKeys: async () => (await myTickets()).filter((ticket) => !isClosed(ticket.status)).map((ticket) => ticket.key),
  latestQa: (key) => latestQaRun(key),
  threads: async () => {
    const own = webhookIdOf(String((await storageAPI.getSettings()).discordWebhookUrl || ''));
    return [...(await threadService.stored()).values()].map((row) => ({
      id: row.id, kind: row.kind, title: row.title, state: row.state, tickets: row.tickets, lastMessageId: row.lastMessageId,
      messages: row.messages.map((message) => ({ id: message.id, author: message.author, mine: ownMessage(message, own), text: message.text, mentions: message.mentions.map((mention) => ({ id: mention.id, me: mention.me })) })),
    }));
  },
  postedIds: async () => new Set(await postedIds()),
  qaComments: async (key) => {
    const client = await jiraClient();
    if (!client) throw new Error('Jira credentials are not configured in Settings');
    return (await qaResultComments(client, key)).map((comment) => ({ id: comment.id, created: comment.created }));
  },
  closedTexts: [TAKEN_HARD_TEXT, STALE_TEXT, SILENT_TEXT],
  delegation: checkDelegation,
  team: () => teamMemo(),
  now: () => new Date(),
});

const duetSenders = new DuetSenders({
  addComment: (key, text) => jiraAPI.addComment(key, text),
  pullRequests: (key) => prsWithSignals(key),
  acLines: async (key) => {
    const trace = await acTrace(key).catch(() => null);
    return trace?.readable ? trace.lines.map((line) => ({ label: line.label, covered: line.refs.some((ref) => ref.line !== null) })) : null;
  },
  thread: async (key) => {
    const rows = [...(await threadService.stored()).values()].filter((row) => row.tickets.includes(key));
    const rank = (kind: string) => (kind === 'pr' ? 0 : kind === 'uat' ? 1 : 2);
    rows.sort((a, b) => rank(a.kind) - rank(b.kind) || b.lastActivity.localeCompare(a.lastActivity));
    return rows[0]?.id ?? null;
  },
  webhookUrl: async () => String((await storageAPI.getSettings()).discordWebhookUrl || '') || null,
  post: async (webhookUrl, text, threadId, users) => (await poster.post(webhookUrl, text, { threadId, users })).id,
  qaRunIds: async (key) => qaRunIds(key),
  evidenceFile: async (key, file) => {
    const video = /^runs\/([^/]+)\/(\d{8}T\d{6}Z)\/([^/]+)$/.exec(file.replace(/\\/g, '/'));
    if (video) return video[1] === key && fs.existsSync(path.join(qaDir(), 'runs', key, video[2], video[3]));
    return blackboard.open(key, file).then(() => true, () => false);
  },
  blockingPrs: async (key) => {
    const ticket = (await myTickets()).find((row) => row.key === key);
    const open: string[] = [];
    for (const other of blockedByKeys(ticket)) {
      const prs = (await github.cachedPullRequestsForTicket(other).catch(() => null)) ?? [];
      open.push(...prs.filter((pr) => pr.status === 'open' || pr.status === 'draft').map((pr) => pr.url));
    }
    return open;
  },
  blockedByTeammate: async (key) => (await boardMemo().catch(() => null))?.tickets.some((ticket) => ticket.key === key && ticket.teammate && ticket.waitKeys.length > 0) ?? false,
  posted: async (id) => storage.upsertCache(SOURCES_CACHE, POSTED_KEY, [...(await postedIds()), id].slice(-200), 0),
});

const policyRules = async (): Promise<PolicyRule[]> => {
  await duetStore.seedPolicies(developer(), POLICY_SEEDS.map(({ tag, rule, priority }) => ({ tag, rule, priority })));
  return (await duetStore.policies(developer())).map((row) => ({ id: row.id, scope: row.scope, text: row.rule, priority: row.priority, expiresAt: row.expiresAt, source: row.source, enabled: row.enabled, tag: row.tag }));
};

const policyView = (rule: PolicyRule, now = new Date()) => ({ id: rule.id, scope: rule.scope, text: rule.text, priority: rule.priority, expiresAt: rule.expiresAt?.toISOString() ?? null, source: rule.source, enabled: rule.enabled && policyActive(rule, now), seeded: rule.tag !== '', informational: rule.tag !== '' && rule.tag !== POLICY_TAGS.guessCitesAc });

const duetGuess = new DuetGuess({
  acText: async (key) => (await jiraAPI.getTicket(key))?.acceptanceCriteria ?? null,
  contractText: async (key, ref) => {
    const id = /pages\/(\d+)/.exec(ref)?.[1] ?? /^\d+$/.exec(ref.trim())?.[0];
    const ticket = (await myTickets()).find((row) => row.key === key) ?? (await jiraAPI.getTicket(key).catch(() => null));
    if (!id || ![await contractFor(ticket), await contractPage(ticket?.sprintName)].includes(id)) return null;
    const credentials = await jiraCredentials();
    const body = credentials && id ? await confluenceFrom(credentials).pageBody(id) : null;
    return body ? { text: stripHtml(body.storage), id: body.page.id, version: body.page.version, title: body.page.title } : null;
  },
  artifactText: (key, ref) => blackboard.text(key, ref),
  epicText: async (key) => {
    const parent = (await issueContract(key)).parent;
    const epic = parent ? await jiraAPI.getTicket(parent).catch(() => null) : null;
    return epic ? [epic.acceptanceCriteria, epic.description].filter((part) => typeof part === 'string' && part.trim()).join('\n') || null : null;
  },
  docsText: async (ref) => (await workspaceFiles.file(ref).catch(() => null))?.text ?? null,
  codeText: async (key, file, line) => {
    const folders = await fs.promises.readdir(path.join(os.homedir(), 'projects')).catch(() => [] as string[]);
    for (const candidate of codePaths(file, key, os.homedir(), folders)) {
      const text = (await workspaceFiles.file(candidate).catch(() => null))?.text;
      if (text) return text.split(/\r?\n/).slice(Math.max(0, line - 6), line + 5).join('\n');
    }
    return null;
  },
  run: (key) => runFor(key),
  confirm: (run, ns, auto) => decisionGate.confirm(run as Parameters<typeof decisionGate.confirm>[0], ns, auto),
  answerTicket: async (key, text) => chatService.answerTicket(key, text, await orchestratorService.machines()),
  askDeveloper: (key, n, why) => askGuessDeveloper(key, n, why),
  askChange: (job, source) => duetRunner.confirmGuess({ type: 'guess', ...job }, source),
  autoRule: async () => {
    if (!(await readSettings()).autoGuess) return null;
    const rule = findRule(await policyRules(), POLICY_TAGS.guessCitesAc, new Date());
    return rule ? { id: rule.id, rule: rule.text } : null;
  },
  saveAc: (key, text) => saveAcFile(key, text),
});

const payloadOf = (raw: string): Record<string, any> => {
  try {
    const value = JSON.parse(raw || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
};

conductor.register('jira-comment', async (job) => duetSenders.jiraComment(payloadOf(job.payload)));
conductor.register('discord-post', async (job) => {
  const { ticketKey, text, users, ping } = payloadOf(job.payload);
  const out = await duetSenders.discordPost({ ticketKey, text, users, ping });
  return !out.ok && out.result.startsWith('Held: ') ? { ...out, held: out.result.slice('Held: '.length) } : out;
});
conductor.register('guess', async (job) => {
  const payload = payloadOf(job.payload);
  return duetGuess.run({ ticketKey: String(payload.ticketKey ?? job.ticketKey ?? ''), n: Number(payload.n), answer: payload.answer === 'change' ? 'change' : 'keep', text: payload.text ?? null, quote: payload.quote, approvedBy: payload.approvedBy === 'developer' ? 'developer' : null });
});
conductor.register('notify', async (job) => {
  const payload = payloadOf(job.payload);
  const out = await duetNotify.notify({ level: payload.level ?? 'important', title: String(payload.title ?? 'Duet'), body: String(payload.body ?? ''), actions: payload.actions, ticketKey: job.ticketKey });
  return { ok: true, result: `push ${out.push ? 'sent' : 'skipped'}, DM ${out.dm ? 'sent' : 'skipped'}` };
});
conductor.setTimeline(recordAction, async (event) => (/^conductor\.(job-finished|slot-free)$/.test(event.kind) && !(await readSettings()).reconcile ? null : duetBus.emit(event)));
useMyKeys(myKeys);
useMergeAsk((op, why, override) => duetRunner.askMerge(op, why, override));
useApprovalsOverride(async () => (await readSettings()).ownerOverride === true);

const TEAM_MEMO_MS = 60_000;
const MERGE_MEMO_MS = 5 * 60_000;
const DEPLOY_RETRY_MS = 10 * 60_000;
const LIAISON_MEMO_MS = 5 * 60_000;
const DRAFTS_KEY = 'team-drafts';
const DRAFTS_DONE_KEY = 'team-drafts-done';
const UAT_ENV_KEY = 'uat-environment';
const DEPLOY_STATES = new Set(['uat-merged', 'qa', 'uat-check', 'uat-bug']);
const UAT_STATUS = /uat (merged|check|bug)/i;
const readDrafts = (value: unknown): Draft[] => (Array.isArray(value) ? value.filter((item): item is Draft => !!item && typeof item === 'object' && typeof (item as Draft).id === 'string') : []);

const boardMemo = memoOf(TEAM_MEMO_MS, board);

const mergeSteps = memoOf(MERGE_MEMO_MS, async (): Promise<Map<string, { order: number; ready: boolean }>> => {
  const rows = (await myTickets()).filter((ticket) => !isClosed(ticket.status));
  const merge: MergeTicket[] = [];
  for (const ticket of rows) {
    const prs = await prsWithSignals(ticket.key).catch(() => []);
    if (!prs.length) continue;
    const count = await approvalCounts(ticket.key, prs);
    merge.push({
      ticketKey: ticket.key,
      prs: prs.filter((pr) => pr.status !== 'closed').map((pr) => ({ url: pr.url, side: prSide(pr.url), number: pr.number, checks: pr.checks, approved: count(pr).complete, merged: pr.status === 'merged' })),
      blocks: rows.filter((other) => blockedByKeys(other).includes(ticket.key)).length,
    });
  }
  return new Map(mergeOrder(merge).map((step) => [step.ticketKey, { order: step.order, ready: step.ready }]));
});

const emptyCapacity = (settings: DuetSettings, now: Date): DuetCapacityView => ({ enabled: settings.schedule, offAt: settings.workspaceOffAt, now: now.toISOString(), slots: [], rows: [] });

const capacityMemo = memoOf(TEAM_MEMO_MS, async (): Promise<DuetCapacityView> => {
  const settings = await readSettings();
  const now = new Date();
  if (!settings.schedule || dockMode() !== 'workspace') return emptyCapacity(settings, now);
  const own = new Map((await myTickets()).map((ticket) => [String(ticket.key).toUpperCase(), ticket]));
  const states = [...duetRunner.fsmStates()].filter(([key]) => own.has(key));
  const merge = await mergeSteps().catch(() => new Map<string, { order: number; ready: boolean }>());
  const averages: Record<string, number> = {};
  for (const [key] of states) {
    const minutes = averageMinutes(finishedQaRuns(key, 5).map((item) => item.run));
    if (minutes) averages[key] = minutes;
  }
  const control = await duetService.qaControl();
  const active = control.active ? { key: control.active.key, remainingMinutes: remainingMinutes(averages[control.active.key] ?? DEFAULT_QA_MINUTES, control.active.startedAt ? (now.getTime() - Date.parse(control.active.startedAt)) / 60_000 : 0) } : null;
  const window = chatService.statusSnapshot('workspace').limits?.sevenDay;
  const left = quotaLeft(window ? { usedPercentage: window.usedPercentage, resetsAt: window.resetsAt ? new Date(window.resetsAt) : null } : null, now);
  return {
    enabled: true,
    ...schedule({
      now, offAt: settings.workspaceOffAt, active, queue: control.queue.map((job) => job.key), averages, quotaLow: left !== null && left < LOW_QUOTA_PERCENT,
      tickets: states.map(([key, record]) => ({ key, state: record.state, mergeOrder: merge.get(key)?.order ?? null, mergeReady: merge.get(key)?.ready ?? false, waitsOn: record.state === 'blocked' ? blockedByKeys(own.get(key)) : [] })),
    }),
  };
});

const riskMemo = memoOf(TEAM_MEMO_MS, async (): Promise<DuetRiskView> => {
  const settings = await readSettings();
  if (!settings.riskRadar || dockMode() !== 'workspace') return { enabled: settings.riskRadar, total: 0, done: 0, byStatus: [], atRisk: [] };
  const rows = (await myTickets()).filter((ticket) => String(ticket.sprintState ?? '').toUpperCase() === 'ACTIVE');
  const waits = new Map((await boardMemo().catch(() => null))?.tickets.map((ticket) => [ticket.key, ticket]) ?? []);
  const now = Date.now();
  const tickets: RiskTicket[] = rows.map((ticket) => {
    const key = String(ticket.key);
    const runs = finishedQaRuns(key, 10);
    const since = waits.get(key)?.since ?? null;
    const finished = Date.parse(runs[0]?.run.finishedAt ?? '');
    return {
      key, status: ticket.status ?? null, revisions: runs.filter((item) => /revision/i.test(item.run.verdict ?? '')).length, braked: retryBrakeReason(runs.slice(0, 2)) !== null,
      flaky: historyFlaky(key, runs[0]?.commit ?? null), staleQa: UAT_STATUS.test(String(ticket.status ?? '')) && Number.isFinite(finished) && now - finished > 2 * 24 * 3600_000,
      blockerDays: since ? (now - Date.parse(since)) / (24 * 3600_000) : null, blockedBy: waits.get(key)?.waitKeys.join(', ') || null,
    };
  });
  return { enabled: true, ...assess(tickets) };
});

const openPrOf = async (key: string, prNumber: number) => {
  const pr = (await prsWithSignals(key.toUpperCase())).find((row) => row.number === prNumber && (row.status === 'open' || row.status === 'draft'));
  if (!pr) throw new OrchestratorInputError(`#${prNumber} is not an open pull request of ${key.toUpperCase()}`);
  return pr;
};

const deployMemo = new Map<string, { at: number; sig: string; value: DuetDeployView | null }>();
const deployFlight = new Map<string, Promise<DuetDeployView | null>>();
const mergedSig = async (key: string) => ((await github.cachedPullRequestsForTicket(key).catch(() => null)) ?? []).filter((pr) => pr.status === 'merged').map((pr) => `${pr.url}@${pr.headSha}`).sort().join(',');
async function deployOf(key: string): Promise<DuetDeployView | null> {
  const sig = await mergedSig(key);
  const known = deployMemo.get(key);
  if (known && known.sig === sig && (known.value?.deployed === true || Date.now() - known.at <= (known.value ? DEPLOY_RETRY_MS : TEAM_MEMO_MS))) return known.value;
  const flying = deployFlight.get(key);
  if (flying) return flying;
  const flight = deployGateFor(key).then((gate): DuetDeployView => ({ deployed: gate.ready, sha: (gate.repos.find((repo) => repo.mergeSha)?.mergeSha ?? '').slice(0, 7) || null, summary: gate.summary.slice(0, 200) })).catch(() => null).then((value) => {
    deployMemo.set(key, { at: Date.now(), sig, value });
    return value;
  }).finally(() => { deployFlight.delete(key); });
  deployFlight.set(key, flight);
  return flight;
}

const teamDrafts = new TeamDrafts({
  read: async () => readDrafts(await storage.getCache(SOURCES_CACHE, DRAFTS_KEY).catch(() => null)),
  write: async (drafts) => {
    await storage.upsertCache(SOURCES_CACHE, DRAFTS_KEY, drafts, 0);
  },
  readDone: async () => {
    const value = await storage.getCache(SOURCES_CACHE, DRAFTS_DONE_KEY).catch(() => null);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  },
  writeDone: async (ids) => {
    await storage.upsertCache(SOURCES_CACHE, DRAFTS_DONE_KEY, ids, 0);
  },
  handsOff: async () => new Set((await readSettings()).handsOff.map((key) => key.toUpperCase())),
  active: async () => {
    const session = await duetStore.session(developer());
    return !!session && !session.paused;
  },
  hold: async (draft, auto) => {
    const now = new Date();
    const did = `Queued ${draft.channel === 'jira' ? 'jira-comment' : 'discord-post'} ${draft.ticketKey}`;
    const today = (await duetStore.actionsDid(developer(), did, wibMidnight(now))).filter((row) => !/^dropped/.test(row.result));
    if (today.some((row) => row.saw === `Team draft ${draft.kind}` && row.result.startsWith('sent'))) return `a ${draft.kind} draft for ${draft.ticketKey} was already sent today`;
    if (!auto) return null;
    if (draft.channel === 'jira') return today.length >= MAX_COMMENTS_PER_DAY ? `${MAX_COMMENTS_PER_DAY} Jira comments on ${draft.ticketKey} today already` : null;
    const hour = today.filter((row) => row.at.getTime() > now.getTime() - 3600_000);
    return hour.length >= MAX_POSTS_PER_HOUR ? `${MAX_POSTS_PER_HOUR} Discord posts on ${draft.ticketKey} in the last hour already` : null;
  },
  record: (draft, result) => recordAction({ source: 'Duet', saw: `Team draft ${draft.kind}`, did: `${result.startsWith('dry-run') ? 'Would send' : 'Queued'} ${draft.channel === 'jira' ? 'jira-comment' : 'discord-post'} ${draft.ticketKey}`, result, ticketKey: draft.ticketKey }),
  send: (draft) => (draft.channel === 'jira'
    ? duetSenders.jiraComment({ ticketKey: draft.ticketKey, text: draft.text, evidence: draft.evidence })
    : duetSenders.discordPost({ ticketKey: draft.ticketKey, text: draft.text, blocker: true })),
});

const liaisonMemo = memoOf(LIAISON_MEMO_MS, async (): Promise<UatReport> => {
  const client = await jiraClient();
  if (!client) return { findings: [], environment: null };
  const own = await ownJiraId(client);
  const states = duetRunner.fsmStates();
  const mine = await myKeys();
  const uat: UatTicket[] = [];
  for (const ticket of (await myTickets()).filter((row) => mine.has(String(row.key).toUpperCase()) && UAT_STATUS.test(String(row.status ?? '')))) {
    const key = String(ticket.key);
    const run = finishedQaRuns(key, 1)[0]?.run ?? null;
    const pr = ((await github.cachedPullRequestsForTicket(key).catch(() => null)) ?? []).find((item) => item.status === 'merged' || item.status === 'open');
    const comments = (await client.comments(key).catch(() => [])).map((comment) => ({ id: comment.id, at: comment.created, own: comment.authorId === own && !QA_RESULT_START.test(commentText(comment.body).trim()), text: commentText(comment.body) }));
    const failed = run?.tcs.filter((tc) => tc.state === 'failed' || tc.state === 'blocked') ?? [];
    uat.push({ key, status: ticket.status ?? null, since: states.get(key.toUpperCase())?.since ?? null, comments, deployed: (await deployOf(key))?.deployed === true, evidence: run?.runId ?? pr?.url ?? null, steps: (failed.length ? failed : run?.tcs.slice(0, 3) ?? []).map((tc) => `${tc.id}: ${tc.title}`) });
  }
  return liaison(uat, { now: new Date() });
});

async function raiseEnvironment(environment: UatEnvironment): Promise<void> {
  const signature = `${environment.signature}:${environment.keys.join(',')}:${wibDay(new Date())}`;
  if ((await storage.getCache(SOURCES_CACHE, UAT_ENV_KEY).catch(() => null)) === signature) return;
  await storage.upsertCache(SOURCES_CACHE, UAT_ENV_KEY, signature, 0);
  await duetRunner.say(`UAT looks like an environment problem, not a code bug: ${environment.reason} (${environment.keys.join(', ')}). Check the UAT environment before anyone reruns QA or fixes code.`, 'need-you');
}

const teamMemo = memoOf(TEAM_MEMO_MS, async (): Promise<void> => {
  if (dockMode() !== 'workspace') return;
  const settings = await readSettings();
  const now = new Date();
  const mine = await myKeys();
  const fresh: Draft[] = [];
  const view = await boardMemo().catch(() => null);
  if (view) fresh.push(...nudgeDrafts(view.tickets.filter((ticket) => mine.has(ticket.key.toUpperCase())), now));
  if (settings.uatLiaison) {
    const report = await liaisonMemo();
    fresh.push(...replyDrafts(report.findings, now));
    if (report.environment) await raiseEnvironment(report.environment);
  }
  await teamDrafts.refresh(fresh, settings);
});

export interface DuetStatusView { developer: string; state: string; sessionId: string | null; paused: boolean; since: string | null; unseen: number; needsYou: number; promptVersion: string; actionsToday: number }
export interface DuetPlanItemView extends Omit<PlanRow, 'removed' | 'sessionId' | 'session'> { date: string; session: string | null; sessionId: string | null; updatedAt: string }
export interface DuetPlanView { date: string; items: DuetPlanItemView[]; workable: number; held: string[]; changes: string[]; updatedAt: string | null }
export interface DuetMessageView { id: string; role: string; level: string; text: string; at: string; actions: Array<{ id: string; label: string; primary: boolean; href: string | null }>; resolved: string | null; unseen: boolean; table: { columns: string[]; rows: string[][] } | null; replyTo: DuetQuoteView | null }
export interface DuetQuoteView { id: string; role: string; text: string; at: string }
export interface DuetProgressView { date: string; sprint: string | null; deadline: string | null; total: number; done: number; running: number; todo: number; waiting: number; percent: number; tickets: Array<{ key: string; title: string; status: string | null; bucket: string; next: string; waitsOn: string[] }> }
export interface DuetHealthView { ok: boolean; problems: string[] }
export interface DuetDeployView { deployed: boolean; sha: string | null; summary: string }
export interface DuetPipelineView { key: string; title: string | null; state: string; since: string; reason: string; deploy: DuetDeployView | null }
export interface DuetCapacityView extends Schedule { enabled: boolean }
export interface DuetRiskView extends Risk { enabled: boolean }
export type DuetDraftView = Draft
export interface DuetQaControlView {
  active: { key: string; runId: string; done: number; total: number; startedAt: string | null } | null;
  queue: Array<{ jobId: string; key: string; state: string; position: number; first: boolean; holdReason: string | null }>;
  preflight: { key: string; runId: string; ok: boolean; at: string | null; checks: Array<{ id: string; state: string; detail: string }> } | null;
  heals: Array<{ key: string; tc: string; service: string; at: string | null; ok: boolean }>;
  quarantined: Array<{ key: string; tcs: string[] }>;
  flakyQuarantine: boolean;
}
export interface DuetClaimView { id: string; ticketKey: string | null; text: string; evidenceRef: string | null; verified: boolean; critic: string | null; at: string }
export interface DuetFeedView { id: string; kind: string; ticketKey: string | null; result: string; at: string; undoable: boolean }
export interface DuetActionView { id: string; at: string; source: string; saw: string; did: string; result: string; ticketKey: string | null }
export interface DuetAgendaView extends Agenda { showOnHome: boolean }
export interface DuetStartView { ticketKey: string; answer: string | null; reason: string | null; dependsOn: string | null; dependsOnStatus: string | null; by: string | null; at: string | null }
export interface DuetEventView { id: string; at: string; source: string; kind: string; ticketKey: string | null; summary: string; readAt: string | null }

const wibMidnight = (now: Date) => new Date(`${wibDay(now)}T00:00:00+07:00`);
const requireWorkspace = () => {
  if (dockMode() !== 'workspace') throw new OrchestratorInputError(UNAVAILABLE);
};
const ticketKeyOf = (value: string) => {
  const key = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(key)) throw new OrchestratorInputError('ticketKey must be a Jira key');
  return key;
};

function readTable(raw: string | null | undefined): DuetMessageView['table'] {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && Array.isArray(value.columns) && Array.isArray(value.rows) ? { columns: value.columns.map(String), rows: value.rows.map((row: unknown) => (Array.isArray(row) ? row.map(String) : [])) } : null;
  } catch {
    return null;
  }
}

const MAX_QUOTE = 300;

function quoteView(row: DuetMessageRow | null | undefined): DuetQuoteView | null {
  return row ? { id: row.id, role: row.role, text: row.text.slice(0, MAX_QUOTE), at: row.at.toISOString() } : null;
}

function messageView(row: DuetMessageRow, seenAt: Date | null, replyTo: DuetMessageRow | null = null): DuetMessageView {
  return {
    id: row.id, role: row.role, level: row.level, text: row.text, at: row.at.toISOString(),
    actions: readActions(row.actions).map((action) => ({ id: action.id, label: action.label, primary: action.primary === true, href: action.href ?? null, done: action.done ?? null })),
    resolved: row.resolved, unseen: row.role === 'duet' && (!seenAt || row.at > seenAt), table: readTable(row.table), replyTo: quoteView(replyTo),
  };
}

export async function withQuotes(rows: DuetMessageRow[], seenAt: Date | null, load: (ids: string[]) => Promise<DuetMessageRow[]>): Promise<DuetMessageView[]> {
  const known = new Map(rows.map((row) => [row.id, row]));
  const missing = [...new Set(rows.map((row) => row.replyToId).filter((id): id is string => !!id && !known.has(id)))];
  for (const row of missing.length ? await load(missing).catch(() => []) : []) known.set(row.id, row);
  return rows.map((row) => messageView(row, seenAt, row.replyToId ? known.get(row.replyToId) ?? null : null));
}

const oneView = (row: DuetMessageRow) => withQuotes([row], null, (ids) => duetStore.messagesByIds(row.developer, ids)).then(([view]) => view);

async function ownItem(id: string) {
  const item = await duetStore.planItem(id);
  if (!item || item.developer !== developer()) throw new OrchestratorInputError('Unknown plan item');
  return item;
}

const planEdit = (summary: string, ticketKey: string | null = null) =>
  duetBus.emit({ source: 'You', kind: 'you.plan-edit', ticketKey, summary, dedupKey: `plan-edit:${randomUUID()}` }).catch(() => null);

export const duetService = {
  async status(): Promise<DuetStatusView> {
    const name = developer();
    const base = { developer: name, sessionId: null, paused: false, since: null, unseen: 0, needsYou: 0, promptVersion: DUET_PROMPT_VERSION, actionsToday: 0 };
    if (dockMode() !== 'workspace') return { ...base, state: 'unavailable' };
    const session = await duetStore.session(name);
    if (!session) return { ...base, state: 'none' };
    const chat = session.chatSessionId ? await storage.getChatSession(session.chatSessionId).catch(() => null) : null;
    const [unseen, needsYou, actionsToday] = await Promise.all([
      duetStore.countMessages(name, { role: 'duet', ...(session.seenAt ? { at: { gt: session.seenAt } } : {}) }),
      duetStore.countMessages(name, { role: 'duet', level: 'need-you', resolved: null }),
      duetStore.countActions(name, wibMidnight(new Date())),
    ]);
    return {
      ...base, state: session.paused ? 'paused' : 'active', sessionId: session.chatSessionId, paused: session.paused,
      since: iso(chat?.startedAt ?? null), unseen, needsYou, actionsToday,
    };
  },

  async plan(date?: string | null): Promise<DuetPlanView> {
    const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : wibDay(new Date());
    if (dockMode() !== 'workspace') return { date: day, items: [], workable: 0, held: [], changes: [], updatedAt: null };
    const name = developer();
    const [rows, session] = await Promise.all([duetStore.planItems(name, day), duetStore.session(name)]);
    const shown = rows.filter((row) => !row.removed);
    const { plan, waits } = await planTickets().catch(() => ({ plan: [] as PlanTicket[], waits: new Map<string, string>() }));
    const { workable, held } = workableToday(plan, (key) => waits.get(key) ?? null);
    const seenAt = session?.seenAt ?? null;
    const latest = rows.reduce<Date | null>((max, row) => (!max || row.updatedAt > max ? row.updatedAt : max), null);
    return {
      date: day,
      items: shown.map((row) => ({
        id: row.id, date: row.date, position: row.position, kind: row.kind, ticketKey: row.ticketKey, title: row.title, why: row.why, after: row.after,
        weight: row.weight, state: row.state, locked: row.locked, session: row.session, sessionId: row.sessionId, gate: row.gate, mergeOrder: row.mergeOrder,
        mergeText: row.mergeText, updatedBy: row.updatedBy, updatedAt: row.updatedAt.toISOString(),
      })),
      workable: workable.length,
      held: held.map((item) => `${item.key}: ${item.reason}`),
      changes: rows.filter((row) => !seenAt || row.updatedAt > seenAt).map((row) => `${row.updatedBy === 'developer' ? 'You' : 'Duet'} ${row.removed ? 'removed' : 'changed'} ${row.title}`),
      updatedAt: iso(latest),
    };
  },

  async messages(limit?: number | null): Promise<DuetMessageView[]> {
    if (dockMode() !== 'workspace') return [];
    const name = developer();
    const session = await duetStore.session(name);
    return withQuotes(await duetStore.messages(name, Math.min(Math.max(limit ?? 200, 1), 500)), session?.seenAt ?? null, (ids) => duetStore.messagesByIds(name, ids));
  },

  async actions(limit?: number | null): Promise<DuetActionView[]> {
    if (dockMode() !== 'workspace') return [];
    return (await duetStore.actions(developer(), Math.min(Math.max(limit ?? 100, 1), 500))).map((row) => ({
      id: row.id, at: row.at.toISOString(), source: row.source, saw: row.saw, did: row.did, result: row.result, ticketKey: row.ticketKey,
    }));
  },

  async events(limit?: number | null): Promise<DuetEventView[]> {
    if (dockMode() !== 'workspace') return [];
    return (await duetStore.events(developer(), Math.min(Math.max(limit ?? 100, 1), 500))).map((row) => ({
      id: row.id, at: row.receivedAt.toISOString(), source: row.source, kind: row.kind, ticketKey: row.ticketKey, summary: row.summary, readAt: iso(row.readAt),
    }));
  },

  async health(): Promise<DuetHealthView> {
    const problems = await health().catch((error) => [`the health check failed: ${error instanceof Error ? error.message : 'unknown error'}`]);
    return { ok: problems.length === 0, problems };
  },

  async progress(): Promise<DuetProgressView> {
    const date = wibDay(new Date());
    const empty = { date, sprint: null, deadline: null, total: 0, done: 0, running: 0, todo: 0, waiting: 0, percent: 0, tickets: [] };
    if (dockMode() !== 'workspace') return empty;
    const progress = await duetRunner.progress();
    return progress ? { date, ...progress } : empty;
  },

  async score(days?: number | null): Promise<ScoreDay[]> {
    requireWorkspace();
    return duetScore(duetStore.scoreSource(developer()), days ?? 7, new Date());
  },

  async pipeline(): Promise<DuetPipelineView[]> {
    if (dockMode() !== 'workspace') return [];
    const own = new Map((await myTickets()).map((ticket) => [String(ticket.key).toUpperCase(), ticket]));
    const chip = (await readSettings()).schedule;
    return Promise.all([...duetRunner.fsmStates()].filter(([key]) => own.has(key)).map(async ([key, record]) => {
      const ticket = own.get(key);
      const waits = blockedByKeys(ticket);
      const deploy = chip && DEPLOY_STATES.has(record.state) ? await deployOf(key) : null;
      return { key, deploy, title: ticket.title ? String(ticket.title) : null, state: record.state, since: record.since, reason: record.state === 'blocked' && waits.length ? `Waits on ${waits.join(', ')}` : FSM_TABLE[record.state].exit };
    }));
  },

  async capacity(): Promise<DuetCapacityView> {
    if (dockMode() !== 'workspace') return emptyCapacity(DEFAULT_DUET_SETTINGS, new Date());
    return capacityMemo();
  },

  async risk(): Promise<DuetRiskView> {
    if (dockMode() !== 'workspace') return { enabled: true, total: 0, done: 0, byStatus: [], atRisk: [] };
    return riskMemo();
  },

  async drafts(): Promise<DuetDraftView[]> {
    if (dockMode() !== 'workspace') return [];
    return teamDrafts.list();
  },

  async dismissDraft(id: string): Promise<boolean> {
    requireWorkspace();
    const draft = (await teamDrafts.list()).find((item) => item.id === id);
    if (!draft || !(await duetService.ownsTicket(draft.ticketKey))) throw new OrchestratorInputError('Unknown draft');
    await teamDrafts.dismiss(id).catch((error: unknown) => {
      throw new OrchestratorInputError(error instanceof Error ? error.message : 'The dismiss failed');
    });
    return true;
  },

  async sendDraft(id: string): Promise<DuetDraftView> {
    requireWorkspace();
    const draft = (await teamDrafts.list()).find((item) => item.id === id);
    if (!draft || !(await duetService.ownsTicket(draft.ticketKey))) throw new OrchestratorInputError('Unknown draft');
    return teamDrafts.sendOne(id).catch((error: unknown) => {
      throw new OrchestratorInputError(error instanceof Error ? error.message : 'The send failed');
    });
  },

  async qaControl(): Promise<DuetQaControlView> {
    const flakyQuarantine = dockMode() === 'workspace' ? (await readSettings()).flakyQuarantine : true;
    if (dockMode() !== 'workspace') return { active: null, queue: [], preflight: null, heals: [], quarantined: [], flakyQuarantine };
    if (!scanMemo || Date.now() - scanMemo.at > QA_SCAN_TTL_MS) scanMemo = { at: Date.now(), value: qaControlScan(qaDir()) };
    const scan = scanMemo.value;
    const jobs = await conductorStore.listJobs({ kind: 'qa', states: ['queued', 'held'], limit: 50 });
    const queue = jobs.map((job) => ({ job, first: payloadOf(job.payload).first === true })).sort((a, b) => Number(b.first) - Number(a.first) || a.job.createdAt.getTime() - b.job.createdAt.getTime());
    const shown = scan.active ?? scan.latest;
    return {
      active: scan.active ? { key: scan.active.key, runId: scan.active.runId, done: scan.active.tcs.filter((tc) => tc.state !== 'pending' && tc.state !== 'running').length, total: scan.active.tcs.length, startedAt: scan.active.startedAt } : null,
      queue: queue.map(({ job, first }, index) => ({ jobId: job.id, key: job.ticketKey ?? '', state: job.state, position: index + 1, first, holdReason: job.holdReason })),
      preflight: shown?.preflight ? { key: shown.key, runId: shown.runId, ...shown.preflight } : null,
      heals: (shown?.heals ?? []).map((heal) => ({ key: shown!.key, ...heal })),
      quarantined: flakyQuarantine ? scan.quarantined : [],
      flakyQuarantine,
    };
  },

  async qaStop(key: string): Promise<{ ok: boolean; reason: string }> {
    requireWorkspace();
    const stopped = await stopWork(key.toUpperCase(), 'qa', { anyOrigin: true });
    if (!stopped.ok) throw new OrchestratorInputError(stopped.reason);
    return stopped;
  },

  async qaPrioritize(key: string): Promise<{ ok: boolean; reason: string }> {
    requireWorkspace();
    const [job] = await conductorStore.listJobs({ kind: 'qa', ticketKey: key.toUpperCase(), states: ['queued', 'held'], limit: 1 });
    if (!job) throw new OrchestratorInputError(`No QA job of ${key.toUpperCase()} waits in the queue`);
    const payload = payloadOf(job.payload);
    if (payload.first === true) throw new OrchestratorInputError('That QA job is already first');
    if (!(await conductor.prioritizeQa(job.ticketKey ?? key))) throw new OrchestratorInputError('The QA job could not be moved');
    return { ok: true, reason: 'moved first' };
  },

  async policies() {
    requireWorkspace();
    return (await policyRules()).sort((a, b) => b.priority - a.priority || a.text.localeCompare(b.text)).map((rule) => policyView(rule));
  },

  async addPolicy(input: unknown) {
    requireWorkspace();
    const fields = input && typeof input === 'object' ? input as Record<string, unknown> : {};
    const rule = ruleFromAnswer({ text: String(fields.text ?? ''), scope: typeof fields.scope === 'string' ? fields.scope : null, priority: typeof fields.priority === 'number' ? fields.priority : null, expiresAt: typeof fields.expiresAt === 'string' ? fields.expiresAt : null }, new Date());
    const row = await duetStore.addPolicy(developer(), rule.text, rule.scope, 'owner', { priority: rule.priority, expiresAt: rule.expiresAt });
    await duetStore.recordAction({ developer: developer(), source: 'Owner', saw: 'Owner added a policy', did: `Added policy: ${rule.text.slice(0, 120)}`, result: 'done', undo: { kind: 'policy', id: row.id } }).catch(() => undefined);
    return policyView({ id: row.id, scope: row.scope, text: row.rule, priority: row.priority, expiresAt: row.expiresAt, source: row.source, enabled: row.enabled, tag: row.tag });
  },

  async setPolicy(id: string, enabled: boolean) {
    requireWorkspace();
    const known = (await policyRules()).find((rule) => rule.id === id);
    if (!known) throw new OrchestratorInputError('Unknown policy');
    return policyView({ ...known, enabled: (await duetStore.setPolicyEnabled(id, enabled)).enabled });
  },

  async digest() {
    requireWorkspace();
    const [settings, rows] = await Promise.all([readSettings(), duetStore.messages(developer(), 400)]);
    const since = Date.now() - 24 * 3600_000;
    return digestBuckets(rows.filter((row) => row.role === 'duet' && row.level === 'important' && row.at.getTime() >= since), settings.digestHours, wibMidnight(new Date()));
  },

  async overridePreview(key: string, prNumber: number) {
    requireWorkspace();
    const pr = await openPrOf(key, prNumber);
    return { headSha: pr.headSha, title: pr.title };
  },

  async overrideApprovals(key: string, prNumber: number, reason: string, expectedSha: string) {
    requireWorkspace();
    const pr = await openPrOf(key, prNumber);
    if (!pr.headSha) throw new OrchestratorInputError('PR head unknown, refresh and try again');
    if (pr.headSha !== expectedSha) throw new OrchestratorInputError(`#${prNumber} head moved to ${pr.headSha.slice(0, 7)}, refresh and try again`);
    const out = await duetRunner.overrideApprovals({ ticketKey: key, prUrl: pr.url, prNumber, reason, overrideSha: pr.headSha });
    if (out.ok && !out.reason.startsWith('dry-run')) await writeOverride(liveLedgerConfirm((ledger, from) => orchestratorService.ingestLedger(ledger, new Date(), from)), key.toUpperCase(), `Owner override in DOCK: merge of #${prNumber} queued without the approval count at head ${pr.headSha.slice(0, 7)}. Reason: ${maskSecrets(reason.trim()).slice(0, 300)}`).catch(() => undefined);
    return out;
  },

  async ownerOverrideOn(): Promise<boolean> {
    return (await readSettings()).ownerOverride === true;
  },

  async ownsTicket(key: string): Promise<boolean> {
    if (dockMode() !== 'workspace') return false;
    return (await myTickets()).some((ticket) => String(ticket.key).toUpperCase() === key.toUpperCase());
  },

  async dossier(key: string) {
    requireWorkspace();
    return new Dossiers(duetStore, developer).read(key);
  },

  async claims(key?: string | null): Promise<DuetClaimView[]> {
    if (dockMode() !== 'workspace') return [];
    return (await duetStore.claims(developer(), 100, key ? key.toUpperCase() : undefined)).map((row) => ({
      id: row.id, ticketKey: row.ticketKey, text: row.text, evidenceRef: row.evidenceRef, verified: row.verified, critic: row.critic, at: row.createdAt.toISOString(),
    }));
  },

  async feed(limit?: number | null): Promise<DuetFeedView[]> {
    if (dockMode() !== 'workspace') return [];
    const now = new Date();
    const undo = (await readSettings()).undo !== false;
    const jobOpen = async (raw: string | null | undefined) => {
      const spec = readUndo(raw);
      if (spec?.kind !== 'cancel') return true;
      const job = await conductorStore.getJob(spec.jobId).catch(() => null);
      return !!job && ['queued', 'held', 'running'].includes(job.state);
    };
    return Promise.all((await duetStore.actions(developer(), Math.min(Math.max(limit ?? 20, 1), 100))).map(async (row) => ({
      id: row.id, kind: row.did, ticketKey: row.ticketKey, result: row.result, at: row.at.toISOString(), undoable: undo && undoRefusal({ undo: row.undo ?? null, undoneAt: row.undoneAt ?? null, at: row.at }, now) === null && await jobOpen(row.undo),
    })));
  },

  async undoAction(id: string): Promise<{ ok: boolean; reason: string }> {
    requireWorkspace();
    const row = await duetStore.action(id);
    if (row?.ticketKey && !(await duetService.ownsTicket(row.ticketKey))) throw new OrchestratorInputError('Unknown action');
    return duetRunner.undoAction(id);
  },

  async retro(weekStart?: string | null): Promise<Retro> {
    requireWorkspace();
    if (!(await readSettings()).retro) throw new OrchestratorInputError('The weekly retro is off in Settings > Duet');
    const now = new Date();
    const name = developer();
    return memoRetro(`${name}:${weekStart && /^\d{4}-\d{2}-\d{2}$/.test(weekStart) ? weekStart : ''}`, now, () => duetRetro({ score: duetStore.scoreSource(name), actions: (since) => duetStore.retroActions(name, since) }, weekStart, now)).catch((error: unknown) => {
      if (error instanceof RangeError) throw new OrchestratorInputError(error.message);
      throw error;
    });
  },

  async activity(kind: string): Promise<boolean> {
    requireWorkspace();
    if (kind !== 'active' && kind !== 'end') throw new OrchestratorInputError('kind must be active or end');
    return duetRunner.activity(kind);
  },

  async agentInfo() {
    const [settings, limits, status, healthView] = await Promise.all([readSettings(), conductor.limits(), duetService.status(), duetService.health()]);
    return {
      slug: 'duet', model: plannerModel(settings), effort: settings.effort, guardProfile: 'duet-read-only', promptVersion: DUET_PROMPT_VERSION, prompt: DUET_PROMPT,
      events: DUET_EVENTS, gates: DUET_GATES, authority: DUET_AUTHORITY,
      instances: [{ developer: status.developer, state: status.state, detail: status.state === 'active' ? `${status.actionsToday} actions today` : status.state === 'none' ? 'not set up' : status.state }],
      settings, limits, paused: status.paused, health: healthView,
    };
  },

  async start(): Promise<DuetStatusView> {
    requireWorkspace();
    await duetStore.upsertSession(developer(), { paused: false });
    await duetRunner.activity('active');
    await duetRunner.ensureSession();
    return duetService.status();
  },

  async setPaused(paused: boolean): Promise<DuetStatusView> {
    requireWorkspace();
    if (!(await duetStore.session(developer()))) throw new OrchestratorInputError('Duet is not set up yet: open Duet first');
    await duetStore.upsertSession(developer(), { paused });
    if (!paused) await duetRunner.ensureSession();
    return duetService.status();
  },

  settings: readSettings,

  async setSettings(input: unknown): Promise<DuetSettings> {
    const fields = input && typeof input === 'object' ? input as Record<string, unknown> : {};
    const current = await readSettings();
    const settings = validateDuetSettings(input && typeof input === 'object'
      ? { ...fields, dryRun: fields.dryRun ?? current.dryRun, undo: fields.undo ?? current.undo, proposeFix: fields.proposeFix ?? current.proposeFix, retro: fields.retro ?? current.retro, idleMinutes: fields.idleMinutes ?? current.idleMinutes, handsOff: fields.handsOff ?? current.handsOff, autoRfpAfterProof: fields.autoRfpAfterProof ?? current.autoRfpAfterProof, autoStartAnyway: fields.autoStartAnyway ?? current.autoStartAnyway, retryBrake: fields.retryBrake ?? current.retryBrake, flakyQuarantine: fields.flakyQuarantine ?? current.flakyQuarantine, duetMcp: fields.duetMcp ?? current.duetMcp, claimCritic: fields.claimCritic ?? current.claimCritic, delegationCheck: fields.delegationCheck ?? current.delegationCheck, criticModel: fields.criticModel ?? current.criticModel, fsm: fields.fsm ?? current.fsm, reconcile: fields.reconcile ?? current.reconcile, reconcileWeekends: fields.reconcileWeekends ?? current.reconcileWeekends, reliableEvents: fields.reliableEvents ?? current.reliableEvents, turnCap: fields.turnCap ?? current.turnCap, stopOps: fields.stopOps ?? current.stopOps, clearQaLabels: fields.clearQaLabels ?? current.clearQaLabels, qaPriority: fields.qaPriority ?? current.qaPriority, shellOps: fields.shellOps ?? current.shellOps, limitResume: fields.limitResume ?? current.limitResume, quotaPlanner: fields.quotaPlanner ?? current.quotaPlanner, autoGuess: fields.autoGuess ?? current.autoGuess, escalation: fields.escalation ?? current.escalation, needYouQuota: fields.needYouQuota ?? current.needYouQuota, digestHours: fields.digestHours ?? current.digestHours, ownerOverride: fields.ownerOverride ?? current.ownerOverride, qaAutoHeal: fields.qaAutoHeal ?? current.qaAutoHeal, schedule: fields.schedule ?? current.schedule, riskRadar: fields.riskRadar ?? current.riskRadar, workspaceOffAt: fields.workspaceOffAt ?? current.workspaceOffAt, teamNudge: fields.teamNudge ?? current.teamNudge, uatLiaison: fields.uatLiaison ?? current.uatLiaison, uatLiaisonReply: fields.uatLiaisonReply ?? current.uatLiaisonReply, roleSplit: fields.roleSplit ?? current.roleSplit, plannerModel: fields.plannerModel ?? current.plannerModel, crossCheck: fields.crossCheck ?? current.crossCheck }
      : input);
    await storage.upsertSetting(DUET_SETTINGS_KEY, JSON.stringify(settings), 'Duet: model, effort, push and Discord DM');
    return settings;
  },

  daily: readDaily,

  persona: readPersonaSetting,

  async setPersona(input: unknown): Promise<DuetPersona> {
    const persona = validatePersona(input);
    await storage.upsertSetting(DUET_PERSONA_KEY, JSON.stringify(persona), 'Duet: persona name, voice and rules');
    return persona;
  },

  async setDaily(input: unknown): Promise<DuetDaily> {
    const daily = validateDuetDaily(input);
    await storage.upsertSetting(DUET_DAILY_KEY, JSON.stringify(daily), 'Duet: daily session, start hour, work days and agenda template');
    return daily;
  },

  async agenda(): Promise<DuetAgendaView | null> {
    if (dockMode() !== 'workspace') return null;
    const [stored, daily] = await Promise.all([lastAgenda(), readDaily()]);
    return stored && stored.date === wibDay(new Date()) ? { ...stored, showOnHome: daily.showOnHome } : null;
  },

  async previewAgenda(template: string): Promise<DuetAgendaView> {
    requireWorkspace();
    const text = String(template ?? '').trim();
    if (!text) throw new OrchestratorInputError('template is required');
    return { ...(await agendaToday(text.slice(0, 2000))), showOnHome: (await readDaily()).showOnHome };
  },

  async startDecision(ticketKey: string): Promise<DuetStartView | null> {
    if (dockMode() !== 'workspace') return null;
    const key = ticketKeyOf(ticketKey);
    const decision = (await startDecisions()).get(key) ?? null;
    const dependsOnStatus = decision?.dependsOn ? (await blockerStatus([decision.dependsOn]).catch(() => new Map<string, string | null>())).get(decision.dependsOn) ?? null : null;
    return { ticketKey: key, answer: decision?.answer ?? null, reason: decision?.reason ?? null, dependsOn: decision?.dependsOn ?? null, dependsOnStatus, by: decision?.by ?? null, at: decision?.at ?? null };
  },

  async holdStart(ticketKey: string): Promise<DuetStartView | null> {
    requireWorkspace();
    const key = ticketKeyOf(ticketKey);
    const decisions = await startDecisions();
    decisions.set(key, holdDecision(key, decisions.get(key)?.dependsOn ?? null, new Date().toISOString()));
    await saveStartDecisions(decisions);
    await recordAction({ source: 'You', saw: 'Can it start?', did: `Held ${key}`, result: 'cron and a manual start wait', ticketKey: key });
    return duetService.startDecision(key);
  },

  async askStartAgain(ticketKey: string): Promise<DuetStartView | null> {
    requireWorkspace();
    const key = ticketKeyOf(ticketKey);
    const [checks, boardNow, decisions] = await Promise.all([orchestratorCron.startChecks([key]), board().catch(() => null), startDecisions()]);
    const check = checks.get(key) ?? { waitsOn: null, stackedOn: null, how: null };
    const decision = decideStart(key, check, new Date().toISOString(), boardNow?.tickets.find((ticket) => ticket.key === key)?.waitKeys ?? []);
    decisions.set(key, decision);
    await saveStartDecisions(decisions);
    await recordAction({ source: 'Duet', saw: 'Can it start? asked again', did: `Decided ${decision.answer}${decision.dependsOn ? ` on ${decision.dependsOn}` : ''}`, result: decision.reason, ticketKey: key });
    return duetService.startDecision(key);
  },

  async send(text: string, replyToId?: string | null): Promise<DuetMessageView> {
    requireWorkspace();
    return oneView(await duetRunner.send(String(text ?? ''), replyToId ? String(replyToId) : null));
  },

  async answer(messageId: string, actionId: string): Promise<DuetMessageView> {
    requireWorkspace();
    return oneView(await duetRunner.answer(String(messageId), String(actionId)));
  },

  async markSeen(): Promise<boolean> {
    if (dockMode() !== 'workspace' || !(await duetStore.session(developer()))) return false;
    await duetStore.upsertSession(developer(), { seenAt: new Date() });
    return true;
  },

  async movePlanItem(id: string, toIndex: number): Promise<DuetPlanView> {
    requireWorkspace();
    const item = await ownItem(id);
    const rows = await duetStore.planItems(developer(), item.date);
    let moved: PlanRow[];
    try {
      moved = moveItem(rows, id, toIndex);
    } catch (error) {
      throw new OrchestratorInputError(error instanceof Error ? error.message : 'The move was refused');
    }
    await duetStore.savePlan(developer(), item.date, moved);
    await planEdit(`Developer moved ${item.title} to place ${Math.trunc(toIndex) + 1}`, item.ticketKey);
    return duetService.plan(item.date);
  },

  async lockPlanItem(id: string, locked: boolean): Promise<DuetPlanItemView> {
    requireWorkspace();
    const item = await ownItem(id);
    const row = await duetStore.updatePlanItem(id, { locked: locked === true, updatedBy: 'developer' });
    await planEdit(`Developer ${locked ? 'locked' : 'unlocked'} ${item.title}`, item.ticketKey);
    return { ...row, updatedAt: row.updatedAt.toISOString() };
  },

  async addPlanItem(input: unknown): Promise<DuetPlanView> {
    requireWorkspace();
    const value = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const kind = String(value.kind ?? '').trim();
    const title = String(value.title ?? '').trim().slice(0, 300);
    if (!(PLAN_KINDS as readonly string[]).includes(kind)) throw new OrchestratorInputError(`kind must be one of ${PLAN_KINDS.join(', ')}`);
    if (!title) throw new OrchestratorInputError('title is required');
    const ticket = String(value.ticketKey ?? '').trim().toUpperCase();
    if (ticket && !/^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(ticket)) throw new OrchestratorInputError('ticketKey must be a Jira key');
    const day = wibDay(new Date());
    const rows = await duetStore.planItems(developer(), day);
    const applied = applyPlanOps(rows, [{
      op: 'upsert', id: null, ticketKey: ticket || null, kind, title, why: String(value.why ?? '').slice(0, 500),
      weight: value.weight === 'light' ? 'light' : 'heavy', state: 'queued', after: value.after ? String(value.after).slice(0, 200) : null,
      gate: null, mergeOrder: null, mergeText: null,
    }], 'developer', () => randomUUID());
    await duetStore.savePlan(developer(), day, applied.items);
    await planEdit(`Developer added ${title}`, ticket || null);
    return duetService.plan(day);
  },

  async removePlanItem(id: string): Promise<DuetPlanView> {
    requireWorkspace();
    const item = await ownItem(id);
    const applied = applyPlanOps(await duetStore.planItems(developer(), item.date), [{ op: 'remove', id }], 'developer', () => randomUUID());
    await duetStore.savePlan(developer(), item.date, applied.items);
    await planEdit(`Developer removed ${item.title}`, item.ticketKey);
    return duetService.plan(item.date);
  },

  async setPlanItemState(id: string, state: string): Promise<DuetPlanItemView> {
    requireWorkspace();
    if (!['queued', 'blocked', 'done'].includes(state)) throw new OrchestratorInputError('state must be queued, blocked or done');
    const item = await ownItem(id);
    const row = await duetStore.updatePlanItem(id, { state, updatedBy: 'developer' });
    await planEdit(`Developer marked ${item.title} ${state}`, item.ticketKey);
    return { ...row, updatedAt: row.updatedAt.toISOString() };
  },

  libraryEntry(): LibraryAgent & { kind: 'lead' } {
    return {
      slug: 'duet', source: 'custom', kind: 'lead',
      description: 'Lead agent for one developer. Wakes on events, keeps today\'s plan, and runs work through the Conductor and its gates.',
      model: 'opus', tools: ['Read', 'Grep', 'Glob', 'conductor', 'merge-gate', 'status-gate', 'impact-check', 'notify'], guardProfile: 'duet-read-only',
      hasHooks: true, dispatchable: false, locked: { slug: true, tools: true, hooks: true },
    };
  },
};

export const duetReconciler = new Reconciler({
  now: () => new Date(),
  settings: readSettings,
  session: async () => duetStore.session(developer()),
  board: () => duetRunner.boardNow(),
  flow: (board) => duetRunner.runFlow(board),
  planItems: (day) => duetStore.planItems(developer(), day),
  openJobs: async () => (await conductorStore.listJobs({ states: ['queued', 'held', 'running'] })).map((job) => ({ kind: job.kind, ticketKey: job.ticketKey, state: job.state })),
  capacity: () => conductor.capacity(),
  qaKeys: async () => ((await qaEnabled()) ? qaTickets() : []),
  qaJobKeysSince: async (since) => (await conductorStore.listJobs({ kind: 'qa', since, limit: 200 })).map((job) => job.ticketKey).filter((key): key is string => !!key),
  lastRunAt: (key) => {
    const at = Date.parse(latestQaRun(key)?.startedAt ?? '');
    return Number.isFinite(at) ? new Date(at) : null;
  },
  braked: (key) => retryBrakeReason(finishedQaRuns(key, 2)) !== null,
  enqueue: (job) => conductor.enqueue(job as JobInput),
  nudge: () => conductor.pump(),
  record: (did, result, ticketKey, jobId) => recordAction({ source: 'Duet', saw: 'Duet reconcile', did: result.startsWith('dry-run') ? did.replace(/^Queued /, 'Would queue ') : did, result, ticketKey, jobId }),
  note: (signal, summary, ticketKey) => duetBus.emit({ source: 'Duet', kind: 'duet.reconcile-diff', ticketKey, summary, dedupKey: signal, payload: { quiet: true } }),
});

const timers: NodeJS.Timeout[] = [];
let started = false;
let guarded = false;

export function startDuet(): void {
  if (started || dockMode() !== 'workspace') return;
  started = true;
  policyRules().catch(() => undefined);
  duetRunner.ready = duetRunner.restore().catch(() => undefined);
  guessShows.ready = guessShows.restore().catch(() => undefined);
  guardDuetChat(chatService, {
    title: async (sessionId) => (await storage.getChatSession(sessionId).catch(() => null))?.title ?? null,
    refused: (sessionId, what, stopped) => (stopped
      ? duetRunner.discardTurn(sessionId, what)
      : duetRunner.refuseRequest(sessionId, what)),
    refuseAsk: () => new OrchestratorInputError('Duet sessions are read-only: DOCK refuses every permission and plan request'),
    allowAsk: async (sessionId, id) => (mcpWired((await readSettings()).duetMcp) ? chatService.answerInteraction(sessionId, id, 'allow', null, null) : chatService.answerInteraction(sessionId, id, 'deny', null, null)),
  });
  guarded = true;
  const turnEndedBefore = chatService.onTurnEnded;
  chatService.onTurnEnded = (turn) => {
    turnEndedBefore(turn);
    void duetSources.turnEnded(turn).catch(() => undefined);
    void duetRunner.afterTurn(turn).catch((error) => console.warn('[Duet] turn end failed:', error instanceof Error ? error.message : 'unknown error'));
  };
  const ledgerBefore = orchestratorService.onLedger;
  orchestratorService.onLedger = (run) => {
    ledgerBefore(run);
    void duetSources.ledger({ key: run.key, prBe: run.prBe, prFe: run.prFe, decisions: run.decisions }).catch(() => undefined);
  };
  const recordEvent = orchestratorService.recordEvent.bind(orchestratorService);
  orchestratorService.recordEvent = async (key, kind, detail, maxDetail) => {
    const stored = await recordEvent(key, kind, detail, maxDetail);
    void duetSources.orchestratorEvent(key, kind, detail).catch(() => undefined);
    return stored;
  };
  timers.push(
    setInterval(() => {
      void duetSources.githubTick().then(async () => {
        if (await conductorActive()) await duetRunner.proposeDocsSync();
      }).catch((error) => console.warn('[Duet] docs-sync pass failed:', error instanceof Error ? error.message : 'unknown error'));
    }, 2 * 60_000),
    setInterval(() => { void duetSources.qaTick(); }, 60_000),
    setInterval(() => { void nudgeGuesses().catch((error) => console.warn('[Duet] GUESS nudge failed:', error instanceof Error ? error.message : 'unknown error')); }, 2 * 60_000),
    setInterval(() => { void duetSources.discordTick(); }, 60_000),
    setInterval(() => { void duetReconciler.tick().catch((error) => console.warn('[Duet] reconcile failed:', error instanceof Error ? error.message : 'unknown error')); }, RECONCILE_MS),
    setInterval(() => { void digestPushTick().catch((error) => console.warn('[Duet] digest push failed:', error instanceof Error ? error.message : 'unknown error')); }, 60_000),
    setInterval(() => { void duetRunner.dailyTick().catch((error) => console.warn('[Duet] daily session failed:', error instanceof Error ? error.message : 'unknown error')); }, 60_000),
  );
  for (const timer of timers) timer.unref();
  void duetRunner.armReminder();
  void duetRunner.dailyTick()
    .catch((error) => console.warn('[Duet] daily session failed:', error instanceof Error ? error.message : 'unknown error'))
    .then(() => duetRunner.ensureSession())
    .catch((error) => console.warn('[Duet] start failed:', error instanceof Error ? error.message : 'unknown error'));
}

export { impactCheck };
