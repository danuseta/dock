import { gmVerifiedParty } from '../integrations/guild-master';
import { JiraAPI, JiraTicketLookupError } from '../datasources/JiraAPI';
import { GitHubAPI } from '../datasources/GitHubAPI';
import { DiscordAPI } from '../datasources/DiscordAPI';
import { SettingsInputError, StorageAPI } from '../datasources/StorageAPI';
import { GraphQLError } from 'graphql';
import type { ReviewRound } from '@prisma/client';
import { shouldRequirePin, type AuthContext } from '../auth/session';
import { CalendarUnavailableError, googleCalendarService } from '../integrations/google-calendar';
import { upstreamMonitorService } from '../integrations/upstream-monitor';
import { dockerRuntimeService } from '../integrations/docker-runtime';
import { OrchestratorInputError, attentionItems, normalizeTicketKey, orchestratorService, type Orchestration } from '../integrations/orchestrator';
import { CHAT_MACHINE, chatService } from '../integrations/chat';
import { qaEscalations, retroNumbers, retroProblems, retroTickets, runsInWindow, triageSuggestions } from '../integrations/retro';
import { acceptRetroLine } from '../integrations/retro-apply';
import { StorageService } from '../storage/service';
import { activeSprint, suggestOrder } from '../integrations/sprint-plan';
import { lookupDependencies } from '../integrations/dependency-lookup';
import { sprintPlanner } from '../integrations/sprint-plan-live';
import { lintJiraTicket } from '../integrations/ticket-lint';
import { KamusInputError, readKamus, saveKamus } from '../integrations/kamus';
import { acDriftService, acInService, planSignalService, planningVisuals, sprintDraftService, sprintSourcesService, storyboardReader, testSplitPage, ticketSummaryService } from '../integrations/sprint-draft-live';
import { StoryboardMissing, StoryboardRefused } from '../integrations/storyboard';
import { SPLIT_PAGE_KEY, pageRef } from '../integrations/split-page';
import { PLANNING_FLOW_KEY, PlanningFlowError, parsePlanningFlow, storedPlanningFlow } from '../integrations/planning-flow';
import { SOUS_FLOW_KEY, SousFlowError, flowLines, parseSousFlow, profileFor, storedSousFlow } from '../integrations/sous-flow';
import { setTicketProfile, sousFlowSettings, ticketProfile } from '../integrations/sous-flow-live';
import { sousStartPrompt } from '../integrations/orchestrator-cron';
import { qaGuide } from '../integrations/qa-guide-live';
import type { Checkpoint } from '../integrations/orchestrator';
import { planningChatPrompt, planningChatTitle } from '../integrations/planning-ingest';
import { isSettledStatus, mergeAttention, planAttentionItems, withoutSettledTickets } from '../integrations/attention';
import { discordGateway, discordReader } from '../integrations/discord-reader-live';
import { prReviewView } from '../integrations/pr-review-live';
import { isTeamChannel } from '../integrations/discord-team';
import { ChannelInputError, channelStore, isChannelKind, threadService, withJira } from '../integrations/discord-threads';
import { DiscordReaderError, ROW_VERSION } from '../integrations/discord-reader';
import { HOLD_NEW_SPRINT_KEY, OpsRulesInputError, STATUS_AFTER_MERGE_KEY, UAT_BUG_FIX_KEY, WORKTREE_MERGED_KEY, parseHoldNewSprint, parseStatusAfterMerge, parseUatBugFix, parseWorktreeMerged, readHoldNewSprint, readStatusAfterMerge, readUatBugFix, readWorktreeMerged } from '../integrations/ops-rules';
import { ResourcesInputError } from '../integrations/workspace-resources';
import { workspaceResources } from '../integrations/workspace-resources-live';
import { qaQueueService } from '../integrations/qa-queue-live';
import { worktrees } from '../integrations/worktrees-live';
import { CronInputError, manualRefusal, type OwnerAnswer, type OwnerChange } from '../integrations/orchestrator-cron';
import { orchestratorCron } from '../integrations/orchestrator-cron-live';
import { ticketGrader } from '../integrations/ticket-grade-live';
import { ScoutRunner, readScout } from '../integrations/scout';
import { lessonsFileFor } from '../integrations/lessons-hook';
import { lessonService, evidenceRoot } from '../integrations/lessons-live';
import { LessonInputError } from '../integrations/lessons';
import { importLessons } from '../integrations/lessons-import';
import { blackboard } from '../integrations/blackboard';
import { autoReview, listedAutoReviews } from '../integrations/auto-review-live';
import { PERSONALITIES_KEY, readPersonalities } from '../integrations/auto-review';
import { logStage, ticketLogEntries } from '../integrations/ticket-log';
import { installedSkills } from '../integrations/installed-skills';
import { reviewFindings } from '../integrations/review-findings-live';
import { labelOrder, orderOf, orderSourceOf } from '../integrations/orchestrator-cron';
import { pushService } from '../integrations/push';
import { demoVideos, withTitles } from '../integrations/demo-videos';
import { demoStorage, type DemoStorageInput } from '../integrations/demo-storage';
import { DevServerError, devServers } from '../integrations/dev-servers';
import { WorkspaceFilesError, workspaceFiles } from '../integrations/workspace-files';
import { elevenLabsKeys } from '../integrations/elevenlabs-keys';
import { livePlugins } from '../integrations/plugins';
import { broadcastDeps, sendBroadcast } from '../integrations/broadcast';
import { ReviewApprovalError, approvalRecords, lgtmReview, ownerPassLabel, resetOwnerPassLabel } from '../integrations/review-approval';
import { MAX_ROUND_ATTEMPTS, roundSummary } from '../integrations/review-findings';
import { readImageList } from '../integrations/discord-post';
import { decisionGate } from '../integrations/decision-gate';
import { doctorReports } from '../integrations/doctor';
import { claudeUsage } from '../integrations/claude-usage';
import { claudeAccounts, claudeAccountsState, cycleAvailable } from '../integrations/claude-accounts-live';
import { latestQaRun, qaAuto, qaAvailable, qaEnabled, qaLocalRuns, qaTrigger, QA_SETTING } from '../integrations/qa-local-live';
import { isTicketKey, runPullRequests } from '../integrations/qa-local';
import { deployGateFor } from '../integrations/deploy-gate-live';
import { agentLooks } from '../integrations/agent-looks';
import { agentBridge } from '../integrations/agents-live';
import { kitMergeReports, kitResolveSha, skillPutSha } from '../integrations/kit-merge';
import type { AnswerInput } from '../integrations/chat-interactions';
import { SprintBusyError, SprintInputError, sprintDashboardService } from '../integrations/sprint-dashboard';
import { SprintSourcesInputError } from '../integrations/sprint-sources';
import { dockMode, ownRuns } from '../mode';
import { conductor } from '../integrations/conductor-live';
import { lightConflicts, mergeGateCard } from '../integrations/light-conflict-live';
import { duetService } from '../integrations/duet-live';
import { createDuetResolvers, rateLimitedPin, withDuetEntry } from './duet';
import { buildIssueBody, currentBuild, dockIssueError, draftUrl, issueEnvironment, issueTitle, issuesRepo, reporterName, type IssueDraft } from '../integrations/dock-issues';
import { forumTags } from '../integrations/forum-tags-live';
import { ChangesInputError } from '../integrations/pull-changes';
import { pullChangesService } from '../integrations/pull-changes-live';
import { judgeQueue } from '../integrations/judge-live';
import { JudgeInputError } from '../integrations/judge-queue';
import { JUDGE_SETTINGS_KEY, JudgeSettingsError, parseJudgeSettings, storedJudgeSettings } from '../integrations/judge';

const jiraAPI = new JiraAPI();
const githubAPI = new GitHubAPI();
const discordAPI = new DiscordAPI();
const storageAPI = new StorageAPI();
const storageService = new StorageService();

const roundInfo = (round: ReviewRound) => ({
  id: round.id, status: round.status, summary: `${round.ticketKey}: ${roundSummary(round)}`, threadUrl: round.threadUrl, at: (round.reportedAt ?? round.lastMessageAt).toISOString(),
  mode: round.mode, replyStatus: round.replyStatus, replyAt: round.replyAt?.toISOString() ?? null, replyText: round.replyText, replyMessageId: round.replyMessageId, replyDetail: round.replyDetail,
  replyImages: readImageList(round.replyImages),
});

/** The newest review round of each listed session, from one query. */
async function withReviewRounds<T extends { id: string }>(sessions: T[]) {
  const rounds = await storageService.roundsForSessions(sessions.map((session) => session.id));
  return sessions.map((session) => {
    const round = rounds.get(session.id);
    return {
      ...session,
      reviewRound: round ? roundInfo(round) : null,
    };
  });
}
const isPresent = <T>(value: T | null | undefined): value is T => value != null;

async function discordThreadsView() {
  const [config, status, channels, stored, owner] = await Promise.all([discordReader.config(), discordReader.status(), channelStore.list(), threadService.list(), storageAPI.getDiscordUserId()]);
  // A channel turned off or removed hides its threads now; the next sync drops them. A row of an older shape waits for
  // the sync that builds it again.
  const on = new Set(channels.filter((channel) => channel.enabled).map((channel) => channel.id));
  const rows = stored.filter((row) => on.has(row.channelId) && row.version === ROW_VERSION);
  const keys = [...new Set(rows.flatMap((row) => row.tickets))];
  const tickets = await jiraAPI.getTicketsByKeys(keys);
  const jira = new Map(tickets.filter(isPresent).map((ticket: any) => [String(ticket.key), {
    status: ticket.status ? String(ticket.status) : null,
    assignee: ticket.assignee ? String(ticket.assignee) : null,
    sprint: ticket.sprintState && ticket.sprintState !== 'NONE' ? String(ticket.sprintName) : null,
    sprintActive: ticket.sprintState === 'ACTIVE',
    labels: Array.isArray(ticket.labels) ? ticket.labels.map(String) : [],
  }]));
  const error = status.error ?? discordGateway.error;
  return { configured: Boolean(config), ownerSet: Boolean(owner), live: discordGateway.live, syncedAt: status.syncedAt, error, channels, rows: withJira(await discordReader.freshen(rows), jira, isSettledStatus, new Date(), (id) => autoReview.skipReason(id), await ownerPassLabel()) };
}

function channelKind(kind: string) {
  if (!isChannelKind(kind)) throw new GraphQLError('kind must be bug, uat, pr or follow', { extensions: { code: 'BAD_USER_INPUT' } });
  return kind;
}

const changesInputError = (error: unknown): never => {
  if (error instanceof ChangesInputError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
  throw error;
};

const discordInputError = (error: unknown): never => {
  if (error instanceof ChannelInputError || error instanceof DiscordReaderError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
  throw error;
};

const retroItemView = (row: { id: string; kind: string; text: string; evidence: string; dest: string; status: string; sessionId: string | null; updatedAt: Date }) => {
  let evidence: string[] = [];
  try { evidence = JSON.parse(row.evidence); } catch { evidence = []; }
  return { ...row, evidence: Array.isArray(evidence) ? evidence.map(String) : [], updatedAt: row.updatedAt.toISOString() };
};

/** The runs of one sprint, read from the sprint dashboard's issue list. */
async function sprintKeyList(sprintId: number) {
  try { return (JSON.parse(await sprintDashboardService.issueEvents(sprintId)) as Array<{ key?: unknown }>).map((issue) => String(issue.key)); } catch { return []; }
}

async function sprintRuns(keys: string[]) {
  const wanted = new Set(keys);
  return (await orchestratorService.list()).filter((run) => wanted.has(run.key));
}

const sprintWindow = (sprint: { startDate: string; endDate: string }) => ({ from: new Date(sprint.startDate), to: new Date(sprint.endDate) });

async function sprintLoad(sprint: { id: number; startDate: string; endDate: string }) {
  const keys = await sprintKeyList(sprint.id);
  const runs = runsInWindow(await sprintRuns(keys), sprintWindow(sprint));
  return { runs, numbers: await sprintRetroNumbers(sprint, runs, keys) };
}

async function sprintRetroNumbers(sprint: { id: number; startDate: string; endDate: string }, runs: Awaited<ReturnType<typeof sprintRuns>>, keys: string[]) {
  const from = new Date(sprint.startDate);
  const to = new Date(sprint.endDate);
  const [blockedWaits, mergeConflicts] = await Promise.all([
    storageService.countEventTickets('DEP_WAIT', keys, from, to),
    storageService.countEventTickets('CONFLICT', keys, from, to, 'detail'),
  ]);
  return retroNumbers(runs, { blockedWaits, mergeConflicts });
}

/** How many teammates' tickets the sprint plan view reads from Jira at once; the rest fall back to the morning snapshot. */
const PLAN_PARENT_LOOKUPS = 60;

async function sprintPlanView() {
  const active = activeSprint(await jiraAPI.getTickets());
  if (!active) return null;
  const [plan, edges, orders, suggested, fileEdges, manual] = await Promise.all([
    storageService.getSprintPlan(active.sprint), storageService.getPlanEdges(active.sprint), storageService.getTicketOrders(), sprintPlanner.suggestedOrder(active.sprint),
    sprintPlanner.fileEdges(active.sprint), storageService.getManualTicketKeys(),
  ]);
  const known = new Map<string, { title?: string; assignee?: string | null; status?: string | null }>(active.tickets.map((ticket: any) => [ticket.key, ticket]));
  const snapshot = new Map<string, { title?: string; assignee?: string | null; status?: string | null }>();
  const sprintId = (await sprintDashboardService.listSprints()).find((item) => item.name === active.sprint)?.id;
  if (sprintId != null) {
    try {
      for (const issue of JSON.parse(await sprintDashboardService.issueEvents(sprintId)) as Array<{ key?: string; summary?: string; assignee?: string | null; status?: string | null }>) {
        if (issue.key && !known.has(issue.key)) snapshot.set(issue.key, { title: issue.summary, assignee: issue.assignee, status: issue.status });
      }
    } catch { /* snapshot unreadable: parents show without a title */ }
  }
  const outside = await lookupDependencies(edges.map((edge) => edge.dependsOnKey).filter((key) => !known.has(key)), (key) => jiraAPI.getTicket(key), Date.now, PLAN_PARENT_LOOKUPS);
  const lookup = (key: string) => known.get(key) ?? outside.get(key) ?? snapshot.get(key) ?? null;
  const pending = new Set(edges.filter((edge) => edge.state === 'pending').map((edge) => edge.ticketKey));
  const edgeViews = edges.map((edge) => {
    const parent = lookup(edge.dependsOnKey);
    return { id: edge.id, ticketKey: edge.ticketKey, dependsOnKey: edge.dependsOnKey, dependsOnTitle: parent?.title ?? null, dependsOnAssignee: parent?.assignee ?? null, dependsOnStatus: parent?.status ?? null, source: edge.source, reason: edge.reason, state: edge.state };
  });
  const rank = (ticket: any) => orderOf(ticket, orders) ?? Number.MAX_SAFE_INTEGER;
  const ordered = [...active.tickets].sort((a: any, b: any) => (rank(a) - rank(b)) || ((Number(a.key.split('-')[1]) || 0) - (Number(b.key.split('-')[1]) || 0)));
  const keys = new Set(ordered.map((ticket: any) => ticket.key));
  const suggestion = suggested.length ? suggestOrder(active.tickets.filter((ticket) => !manual.has(ticket.key)), edges, lookup, suggested).map((row) => ({ ...row, title: lookup(row.key)?.title ?? '' })) : [];
  const suggestedOrder = suggestion.map((row) => row.key);
  let groups: string[][] = [];
  try { groups = JSON.parse(plan?.groups ?? '[]'); } catch { groups = []; }
  return {
    sprint: active.sprint,
    status: plan?.status ?? 'idle',
    error: plan?.error ?? null,
    sessionId: plan?.sessionId ?? null,
    mappedAt: plan?.mappedAt?.toISOString() ?? null,
    groups,
    suggestedOrder,
    suggestion,
    fileEdges: fileEdges.filter((edge) => keys.has(edge.ticketKey)).map((edge) => ({ ...edge, dependsOnTitle: lookup(edge.dependsOnKey)?.title ?? null })),
    tickets: ordered.map((ticket: any, index) => ({
      key: ticket.key,
      title: ticket.title,
      status: ticket.status,
      position: index + 1,
      order: orderOf(ticket, orders),
      orderSource: orderSourceOf(ticket, orders),
      suggestedPosition: suggestedOrder.includes(ticket.key) ? suggestedOrder.indexOf(ticket.key) + 1 : null,
      held: pending.has(ticket.key),
      edges: edgeViews.filter((edge) => edge.ticketKey === ticket.key),
    })),
  };
}

async function retroView(sprintId?: number | null) {
  const sprints = [...await sprintDashboardService.listSprints()].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const sprint = sprintId != null ? sprints.find((item) => item.id === sprintId) : sprints.find((item) => item.state === 'active') ?? sprints[sprints.length - 1];
  if (!sprint) return null;
  const previous = sprints[sprints.indexOf(sprint) - 1] ?? null;
  const escalations = await sprintEscalations(sprint);
  const [{ runs, numbers }, before, items] = await Promise.all([sprintLoad(sprint), previous ? sprintLoad(previous).then((load) => load.numbers) : Promise.resolve(null), storageService.getRetroItems(sprint.name)]);
  return {
    sprint: sprint.name,
    sprintId: sprint.id,
    previous: previous?.name ?? null,
    numbers,
    previousNumbers: before,
    problems: retroProblems(runs),
    tickets: retroTickets(runs),
    items: items.map(retroItemView),
    escalations,
  };
}

/** QA escalations of the whole team by cause, from the sprint dashboard's tickets; the ones Planning did not predict become proposed triage rules. */
async function sprintEscalations(sprint: { id: number; name: string; startDate: string; endDate: string }) {
  let issues: Array<{ key: string; summary?: string; labels?: string[]; events?: Array<{ field: string; at?: string; from?: string | null; to: string | null }> }> = [];
  try { issues = JSON.parse(await sprintDashboardService.issueEvents(sprint.id)); } catch { issues = []; }
  const draft = await storageService.getSprintDraft(sprint.name);
  const predictions = draft ? new Map(draft.tickets.map((ticket) => {
    try { return [ticket.key, ticket.prediction ? String(JSON.parse(ticket.prediction).prediction ?? '') || null : null] as const; } catch { return [ticket.key, null] as const; }
  })) : null;
  const escalations = qaEscalations(Array.isArray(issues) ? issues : [], predictions, sprintWindow(sprint));
  for (const item of triageSuggestions(escalations)) await storageService.upsertRetroSuggestion(sprint.name, item);
  return escalations;
}

/** A new session on the workspace that runs one sous prompt, for the retro draft and for an accepted line. */
async function openSousSession(title: string) {
  requireAgentControls();
  if (!(await orchestratorService.machines()).includes(CHAT_MACHINE)) throw new GraphQLError('The workspace is not connected', { extensions: { code: 'BAD_USER_INPUT' } });
  return chatService.createSession({ title, machine: CHAT_MACHINE }).catch(orchestratorInputError);
}

async function runSousPrompt(title: string, text: string) {
  const session = await openSousSession(title);
  await chatService.sendMessage(session.id, text, await orchestratorService.machines()).catch(orchestratorInputError);
  return session.id;
}

/** The sprint-planner prompt of the Planning chat: the sprint and the epics of its draft. */
async function planningPrompt(sprint: string) {
  const name = sprint.trim();
  if (!name) throw new GraphQLError('sprint is required', { extensions: { code: 'BAD_USER_INPUT' } });
  const draft = await sprintDraftService.view(name).catch(() => null);
  const epics = (draft?.tickets ?? []).map((ticket) => ticket.epic).filter((epic): epic is string => !!epic);
  return planningChatPrompt(name, epics);
}

const judgeError = (error: unknown): never => {
  if (error instanceof JudgeInputError || error instanceof JudgeSettingsError || error instanceof OrchestratorInputError || error instanceof LessonInputError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
  throw error;
};

type JudgeGrades = Awaited<ReturnType<typeof judgeQueue.grades>>;
let judgeBatch: { ids: Set<string>; rows: Promise<JudgeGrades> } | null = null;

/** The Judge row of a listed session; the sessions of one request are read in one query. */
function sessionJudge(sessionId: string) {
  if (!judgeBatch) {
    const ids = new Set<string>();
    judgeBatch = { ids, rows: new Promise<void>((resolve) => setImmediate(resolve)).then(() => { judgeBatch = null; return judgeQueue.grades([...ids]); }) };
  }
  judgeBatch.ids.add(sessionId);
  return judgeBatch.rows.then((rows) => rows.get(sessionId) ?? null);
}

function orchestratorInputError(error: unknown): never {
  if (error instanceof OrchestratorInputError) {
    throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
  }
  throw error;
}

function sprintError(error: unknown): never {
  if (error instanceof SprintInputError || error instanceof SprintBusyError) {
    throw new GraphQLError(error.message, { extensions: { code: error instanceof SprintBusyError ? 'CONFLICT' : 'BAD_USER_INPUT' } });
  }
  throw error;
}

/** Planning errors the page can show: a bad input as is, a Jira answer with its status. */
function planningError(error: unknown): never {
  if (error instanceof SprintInputError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
  const status = (error as any)?.response?.status;
  if (status) throw new GraphQLError(`Jira responded ${status}`, { extensions: { code: 'BAD_GATEWAY' } });
  throw error;
}

/** Saves an uploaded storyboard version, hands it to every draft holding the epic, and returns this sprint's draft. */
async function uploadStoryboard(sprint: string, epic: string, html: string) {
  try {
    const before = await sprintDraftService.view(sprint);
    if (!before) throw new SprintInputError(`No draft for ${sprint}; load it from Jira first`);
    const key = epic.trim().toUpperCase();
    if (!before.tickets.some((ticket) => ticket.epic === key) && !before.storyboards.some((board) => board.epic === key)) throw new SprintInputError(`No ticket of ${sprint} belongs to ${key}`);
    await sprintDraftService.applyStoryboard(await storyboardReader.upload(key, html));
    return (await sprintDraftService.view(sprint))!;
  } catch (error) {
    if (error instanceof StoryboardRefused || error instanceof StoryboardMissing) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
    return planningError(error);
  }
}

const storyboardUrl = (epic: string, version: number | null) => (version ? `/api/storyboard/${encodeURIComponent(epic)}/v${version}.html` : null);

async function qaLocalState(ticketKey?: string | null) {
  if (!qaAvailable()) return { available: false, autoRun: false, trigger: null, run: null };
  const key = (ticketKey ?? '').trim().toUpperCase();
  const known = isTicketKey(key);
  const [autoRun, trigger] = await Promise.all([qaEnabled(), known ? qaTrigger(key) : Promise.resolve(null)]);
  const run = known ? latestQaRun(key) : null;
  return {
    available: true,
    autoRun,
    trigger: trigger ? { at: trigger.at, sessionId: trigger.sessionId, pullRequests: trigger.prs, error: trigger.error, fixRound: trigger.round } : null,
    run: run ? { ...run, testCases: run.tcs } : null,
  };
}

function requireQa(): void {
  if (!qaAvailable()) throw new GraphQLError('qonflo-qa-local is not installed on this DOCK', { extensions: { code: 'BAD_USER_INPUT' } });
}

function requireCron(): void {
  if (dockMode() !== 'workspace') {
    throw new GraphQLError('The cron runs on the workspace DOCK.', { extensions: { code: 'BAD_USER_INPUT' } });
  }
}

/** The owner's click is the confirmation: DOCK mints the one-use nonce the kit's write consumes, bound to exactly that write. */
async function ownerGrant(sha256: string) {
  return { nonce: chatService.gmNonces.mint({ sessionId: null, sha256, values: null, rollback: false }).nonce, key: await chatService.gmKey() };
}

async function requireGuildMaster(pin: string | null | undefined, context: AuthContext, action: string): Promise<void> {
  requireAgents();
  if (!(await hasMasterPin())) throw new GraphQLError(`Set a master PIN in Settings before ${action}`, { extensions: { code: 'BAD_USER_INPUT' } });
  const retryAfter = context.pinRateLimiter.retryAfterSeconds(context.clientKey);
  if (retryAfter > 0) throw new GraphQLError('Too many PIN attempts. Try again later.', { extensions: { code: 'RATE_LIMITED', retryAfter } });
  if (!(await storageAPI.verifyMasterPin(pin ?? ''))) {
    context.pinRateLimiter.recordFailure(context.clientKey);
    throw new GraphQLError('Wrong PIN', { extensions: { code: 'BAD_USER_INPUT' } });
  }
  context.pinRateLimiter.reset(context.clientKey);
}

function requireAgents(): void {
  if (dockMode() !== 'workspace') {
    throw new GraphQLError('Agent files are managed from the workspace DOCK.', { extensions: { code: 'BAD_USER_INPUT' } });
  }
}

// The laptop DOCK on the VPS only monitors its runs; agents are steered from the workspace DOCK.
function requireAgentControls(): void {
  if (dockMode() !== 'workspace') {
    throw new GraphQLError('This DOCK only monitors agents. Act on the workspace DOCK.', { extensions: { code: 'BAD_USER_INPUT' } });
  }
}

const gradeKey = (key: string): string => {
  const trimmed = typeof key === 'string' ? key.trim().toUpperCase() : '';
  if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(trimmed)) throw new GraphQLError('A ticket key is required', { extensions: { code: 'BAD_USER_INPUT' } });
  return trimmed;
};

function requireKamus(): void {
  if (dockMode() !== 'workspace') {
    throw new GraphQLError('The pronunciation list is kept on the workspace DOCK.', { extensions: { code: 'BAD_USER_INPUT' } });
  }
}

function requireDemoVideos(): void {
  if (dockMode() !== 'workspace') {
    throw new GraphQLError('Demo videos are kept from the workspace DOCK.', { extensions: { code: 'BAD_USER_INPUT' } });
  }
}

// A refusal of the bucket or the input is a message for the Demo Video page.
function demoVideoError(error: unknown): never {
  throw new GraphQLError(error instanceof Error ? error.message : 'Demo videos failed', { extensions: { code: 'BAD_USER_INPUT' } });
}

function requireWorkspace(): void {
  if (dockMode() !== 'workspace') {
    throw new GraphQLError('Dev servers run on the workspace DOCK.', { extensions: { code: 'BAD_USER_INPUT' } });
  }
}

function requireWorkspaceFiles(): void {
  if (dockMode() !== 'workspace') {
    throw new GraphQLError('The workspace folders are browsed on the workspace DOCK.', { extensions: { code: 'BAD_USER_INPUT' } });
  }
}

function workspaceFilesError(error: unknown): never {
  if (error instanceof WorkspaceFilesError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
  throw error;
}

function devServerError(error: unknown): never {
  if (error instanceof DevServerError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
  throw error;
}

// A key the laptop DOCK refused, or a peer it could not reach, is a message for the Settings page.
function elevenLabsError(error: unknown): never {
  throw new GraphQLError(error instanceof Error ? error.message : 'ElevenLabs keys failed', { extensions: { code: 'BAD_USER_INPUT' } });
}

const scoutRunner = new ScoutRunner(blackboard, (key, prompt) => orchestratorCron.openReview(key, prompt, 'Scout'), Date.now, lessonsFileFor);

function cronError(error: unknown): never {
  if (error instanceof CronInputError || error instanceof OrchestratorInputError) {
    throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
  }
  throw error;
}

function requireWorktrees(): void {
  if (dockMode() !== 'workspace') {
    throw new GraphQLError('Worktrees are cleaned from the workspace DOCK.', { extensions: { code: 'BAD_USER_INPUT' } });
  }
}

/** Saves one Aturan rule after validation and returns it normalized; an empty value goes back to the defaults. */
async function saveOpsRule<T>(key: string, value: string, parse: (raw: string | null) => T): Promise<string> {
  if (!value.trim()) {
    await storageService.deleteSetting(key);
    return JSON.stringify(parse(null));
  }
  let saved: string;
  try { saved = JSON.stringify(parse(value)); } catch (error) {
    if (error instanceof OpsRulesInputError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
    throw error;
  }
  await storageService.upsertSetting(key, saved);
  return saved;
}

async function hasMasterPin(): Promise<boolean> {
  return storageAPI.hasMasterPin();
}

async function requireUnlocked(context: AuthContext): Promise<void> {
  if (shouldRequirePin(context.request, await hasMasterPin()) && !context.authenticated) {
    throw new GraphQLError('Unlock DOCK to continue', {
      extensions: { code: 'UNAUTHENTICATED' },
    });
  }
}

const duet = createDuetResolvers({ duet: () => duetService, conductor: () => conductor, mode: dockMode, pin: rateLimitedPin(hasMasterPin, (pin) => storageAPI.verifyMasterPin(pin)) });

export const resolvers = {
  Query: {
    authStatus: async (_: unknown, __: unknown, context: AuthContext) => {
      const pinEnabled = shouldRequirePin(context.request, await hasMasterPin());
      return {
        authenticated: !pinEnabled || context.authenticated,
        hasMasterPin: pinEnabled,
      };
    },
    // Public: the page needs it before the PIN to know which navigation to draw.
    dockMode: () => dockMode(),
    dockBuild: () => currentBuild() ?? 'unknown',
    dockIssues: async (_: unknown, { filter }: { filter: 'OPEN' | 'CLOSED' | 'MINE' }) => githubAPI.listDockIssues(filter),
    dockIssue: async (_: unknown, { number }: { number: number }) => githubAPI.getDockIssue(number),
    dockIssueDraftUrl: (_: unknown, draft: IssueDraft) => draftUrl(issuesRepo(), draft, issueEnvironment(draft.page)),
    retro: (_: unknown, { sprintId }: { sprintId?: number | null }) => retroView(sprintId),
    sprintPlan: () => sprintPlanView(),
    planningSprints: () => sprintDraftService.sprints().catch(planningError),
    sprintDraft: (_: unknown, { sprint }: { sprint: string }) => sprintDraftService.view(sprint).catch(planningError),
    sprintDraftVisuals: (_: unknown, { sprint }: { sprint: string }) => planningVisuals.list(sprint).catch(planningError),
    planningChatPrompt: (_: unknown, { sprint }: { sprint: string }) => planningPrompt(sprint),
    sprintPlanSignal: (_: unknown, { sprint }: { sprint: string }) => planSignalService.view(sprint).catch(planningError),
    planningSplitPage: async () => (await storageService.getSettingValues([SPLIT_PAGE_KEY]))[0]?.value || null,
    planningFlow: async () => storedPlanningFlow((await storageService.getSettingValues([PLANNING_FLOW_KEY]))[0]?.value),
    judgeDays: (_: unknown, { sprint }: { sprint?: string | null }) => judgeQueue.days(sprint).catch(judgeError),
    judgeDay: (_: unknown, { day }: { day: string }) => judgeQueue.day(day).catch(judgeError),
    judgeWaiting: () => (dockMode() === 'workspace' ? judgeQueue.waitingDays() : []),
    judgeSettings: async () => JSON.stringify(storedJudgeSettings((await storageService.getSettingValues([JUDGE_SETTINGS_KEY]))[0]?.value)),
    lessons: () => lessonService.overview(),
    checkpoints: (_: unknown, { key }: { key: string }) => orchestratorService.checkpoints(key),
    sousFlow: async () => storedSousFlow((await storageService.getSettingValues([SOUS_FLOW_KEY]))[0]?.value),
    ticketSousFlow: (_: unknown, { key }: { key: string }) => ticketProfile(key),
    mergeGate: (_: unknown, { key }: { key: string }) => {
      let ticket: string;
      try { ticket = normalizeTicketKey(key); } catch { throw new GraphQLError('A valid ticket key is required', { extensions: { code: 'BAD_USER_INPUT' } }); }
      return mergeGateCard(ticket);
    },
    lightRunStats: () => lightConflicts.stats(),
    sousFlowPrompt: async (_: unknown, { profile, key }: { profile: string; key?: string | null }) => {
      const lines = flowLines(profileFor(await sousFlowSettings(), profile).profile);
      return { lines, prompt: sousStartPrompt(key?.trim().toUpperCase() || 'QRD-…', null, lines) };
    },
    opsRules: async () => {
      const rows = new Map((await storageService.getSettingValues([STATUS_AFTER_MERGE_KEY, WORKTREE_MERGED_KEY, HOLD_NEW_SPRINT_KEY, UAT_BUG_FIX_KEY])).map((row) => [row.key, row.value]));
      return {
        statusAfterMerge: JSON.stringify(readStatusAfterMerge(rows.get(STATUS_AFTER_MERGE_KEY))),
        worktreeMerged: JSON.stringify(readWorktreeMerged(rows.get(WORKTREE_MERGED_KEY))),
        holdNewSprint: JSON.stringify(readHoldNewSprint(rows.get(HOLD_NEW_SPRINT_KEY))),
        uatBugFix: JSON.stringify(readUatBugFix(rows.get(UAT_BUG_FIX_KEY))),
      };
    },
    sprintStart: (_: unknown, { sprint }: { sprint?: string | null }) => orchestratorCron.sprintStart(sprint),
    sprintSources: (_: unknown, { sprint }: { sprint: string }) => sprintSourcesService.get(sprint),
    sprintSourcesPreview: async (_: unknown, { sprint, ticketKey }: { sprint: string; ticketKey: string }) => {
      const key = String(ticketKey ?? '').trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) throw new GraphQLError('A ticket key such as QRD-1 is required', { extensions: { code: 'BAD_USER_INPUT' } });
      const { taskSourceLines, ticketGuide } = await import('../integrations/sprint-guide-live');
      const [promptLines, guide] = await Promise.all([taskSourceLines(key, sprint), ticketGuide(key, 1, 'reference', null, sprint)]);
      return { promptLines, guide: JSON.stringify(guide, null, 2) };
    },
    workspaceResources: () => (dockMode() === 'workspace' ? workspaceResources.view() : null),
    qaQueue: () => qaQueueService.queue(),
    qaQueuePosition: (_: unknown, { key }: { key: string }) => qaQueueService.position(key),
    worktrees: () => {
      requireWorktrees();
      return worktrees.list();
    },
    previewSprintDraftPublish: (_: unknown, { sprint }: { sprint: string }) => sprintDraftService.preview(sprint).catch(planningError),
    acIncoming: () => acInService.incoming().catch(planningError),
    sprintDrift: async () => {
      const active = activeSprint(await jiraAPI.getTickets());
      return active ? acDriftService.drift(active.sprint, active.tickets.map((ticket) => ticket.key)).catch(planningError) : null;
    },
    runThinking: async (_: unknown, { key }: { key: string }) => (await orchestratorService.thinking(key).catch(orchestratorInputError)) ?? [],
    runThinkingRaw: (_: unknown, { key, at, until }: { key: string; at: string; until?: string | null }) => orchestratorService.thinkingRaw(key, at, until).catch(orchestratorInputError),
    workspaceDir: async (_: unknown, { path }: { path?: string | null }) => {
      requireWorkspaceFiles();
      return workspaceFiles.dir(path).catch(workspaceFilesError);
    },
    workspaceFile: async (_: unknown, { path }: { path: string }) => {
      requireWorkspaceFiles();
      return workspaceFiles.file(path).catch(workspaceFilesError);
    },
    ownerName: () => reporterName(),
    forumTagStatus: () => forumTags.status(),
    ticketPullRequests: async (_: any, { keys }: { keys: string[] }) => {
      const wanted = [...new Set(keys)].slice(0, 10);
      const tickets = await jiraAPI.getTickets();
      const labels = new Map<string, string[]>(tickets.map((ticket: any) => [String(ticket.key), Array.isArray(ticket.labels) ? ticket.labels.map(String) : []]));
      return Promise.all(wanted.map(async (key) => ({
        key,
        labels: labels.get(key) ?? [],
        pullRequests: await githubAPI.getPullRequestsForTicket(key, { staleWhileRevalidate: true }),
      })));
    },
    dashboard: async () => {
      // Scatter-gather parallel fetching
      const [tickets] = await Promise.all([
        jiraAPI.getTickets(),
      ]);
      
      // Group tickets by status
      const groups: Record<string, any> = {};
      tickets.forEach((ticket: any) => {
        if (!groups[ticket.status]) {
          groups[ticket.status] = [];
        }
        groups[ticket.status].push(ticket);
      });
      
      const statusPriority = [
        'todo', 'to do', 'backlog',
        'in progress', 'in-progress', 'inprogress',
        'pr preview', 'review', 'in review', 'pull request preview',
        'uat merged', 'uat-merged',
        'uat check', 'uat-check', 'testing', 'qa',
        'uat/bugg improvement', 'uat/bug improvement', 'bug improvement', 'improvement',
        'ready for production', 'staging', 'release ready',
        'done/merged', 'done / merged', 'done', 'merged', 'closed'
      ];

      const getStatusRank = (st: string) => {
        const lower = st.toLowerCase().trim();
        const idx = statusPriority.findIndex(s => lower === s || lower.includes(s) || s.includes(lower));
        return idx !== -1 ? idx : 999;
      };

      return Object.keys(groups)
        .sort((a, b) => getStatusRank(a) - getStatusRank(b))
        .map(status => ({
          status,
          // Dashboard cards may request PR badges, but uncached GitHub work
          // must not keep the whole board in a loading state.
          tickets: groups[status].map((ticket: any) => ({ ...ticket, __dashboard: true }))
        }));
    },
    ticketDetail: async (_: any, { key }: { key: string }) => {
      // A free form card lives only in the ledger: Jira has nothing to show.
      if (/^card-/i.test(String(key).trim())) return null;
      try {
        return await jiraAPI.getTicket(key);
      } catch (error) {
        if (error instanceof JiraTicketLookupError) {
          throw new GraphQLError(error.message, {
            extensions: {
              code: 'SERVICE_UNAVAILABLE',
              retryable: true,
              statusCode: error.statusCode,
            },
          });
        }
        throw error;
      }
    },
    ticketSummary: (_: unknown, { key }: { key: string }) => ticketSummaryService.summary(key).catch(planningError),
    ticketReadiness: (_: unknown, { keys, refs }: { keys: string[]; refs?: string[] | null }) => ticketSummaryService.readiness(keys, refs ?? []).catch(planningError),
    ticketGrade: (_: unknown, { key }: { key: string }) => ticketGrader.grade(gradeKey(key)),
    ticketRelationGroup: async (_: any, { ticketKey }: { ticketKey: string }) => {
      return storageAPI.getTicketRelationGroup(ticketKey);
    },
    discordThreads: () => discordThreadsView(),
    prReview: () => prReviewView(),
    ticketChanges: (_: unknown, { ticketKey, tab }: { ticketKey: string; tab?: string | null }) => pullChangesService.changes(ticketKey, tab).catch(changesInputError),
    pullFilePatch: (_: unknown, { ticketKey, url, path }: { ticketKey: string; url: string; path: string }) => pullChangesService.filePatch(ticketKey, url, path).catch(changesInputError),
    pullFileLines: (_: unknown, args: { ticketKey: string; url: string; path: string; ref: string; from: number; to: number }) =>
      pullChangesService.fileLines(args.ticketKey, args.url, args.path, args.ref, args.from, args.to).catch(changesInputError),
    autoReviews: async () => listedAutoReviews(await storageAPI.getAutoReviews()),
    installedSkills: () => installedSkills(),
    reviewRoundsForTicket: async (_: unknown, { key }: { key: string }) => (await storageService.roundsForTicket(key.trim().toUpperCase())).map(roundInfo),
    claudeAccounts: () => claudeAccountsState(),
    kamus: () => readKamus(blackboard),
    qaLocal: (_: unknown, { ticketKey }: { ticketKey?: string | null }) => qaLocalState(ticketKey),
    qaLocalRuns: async () => {
      if (!qaAvailable()) return { available: false, rows: [], hidden: 0, notRun: [] };
      const { rows, hidden, notRun } = await qaLocalRuns();
      return { available: true, hidden, notRun, rows: rows.map((row) => ({ ...row, run: { ...row.run, testCases: row.run.tcs } })) };
    },
    deployGate: (_: unknown, { ticketKey }: { ticketKey: string }) => {
      if (!isTicketKey(ticketKey)) throw new GraphQLError('ticketKey must be a ticket key such as QRD-1292', { extensions: { code: 'BAD_USER_INPUT' } });
      return deployGateFor(ticketKey);
    },
    githubQuota: () => githubAPI.quota(),
    needsAttention: async () => {
      const [agentItems, pullRequestItems] = await Promise.all([
        Promise.all([
          orchestratorService.list().then((runs) => attentionItems(ownRuns(runs))),
          jiraAPI.getTickets().then(async (tickets) => {
            const active = activeSprint(tickets);
            return active ? planAttentionItems([...await storageService.getPendingPlanKeys(active.sprint)].map((ticketKey) => ({ ticketKey }))) : [];
          }),
        ]).then(([runItems, planItems]) => [...runItems, ...planItems]).catch((error) => {
          console.error('[BFF Orchestrator] Failed to load attention items:', error instanceof Error ? error.message : 'unknown error');
          return [];
        }),
        githubAPI.getNeedsAttention(),
      ]);
      const roundItems = await storageService.openReviewRounds(MAX_ROUND_ATTEMPTS).then((rounds) => rounds.map((round) => ({
        id: `review-round-${round.id}`,
        type: round.status === 'reported' ? 'REVIEW_REVISED' : 'REVIEW_ROUND_FAILED',
        message: round.status === 'reported' ? `${round.ticketKey}: ${roundSummary(round)}` : `${round.ticketKey}: review findings did not reach the session`,
        ticketKey: round.ticketKey,
      }))).catch((error) => {
        console.error('[BFF ReviewFindings] Failed to load review rounds:', error instanceof Error ? error.message : 'unknown error');
        return [];
      });
      const items = [...mergeAttention(agentItems, pullRequestItems), ...roundItems];
      await Promise.all(pullRequestItems.filter((item: any) => item.type === 'CONFLICT' && item.ticketKey).map((item: any) =>
        storageService.addOrchestratorEventOnce(item.ticketKey, 'CONFLICT', item.prUrl || null).catch(() => null)));
      const keys = [...new Set(items.map((item) => item.ticketKey).filter(isPresent))];
      const tickets = await jiraAPI.getTicketsByKeys(keys);
      const statusOf = new Map(tickets.filter(isPresent).map((ticket: any) => [String(ticket.key), String(ticket.status)]));
      return withoutSettledTickets(items, statusOf);
    },
    settings: async () => {
      const { storage, voice, storageLocalDir } = await livePlugins();
      return { ...await storageAPI.getPublicSettings(), storagePlugin: storage, voicePlugin: voice, storageLocalDir };
    },
    jiraProjects: async (_: any, { url, email, token }: { url?: string, email?: string, token?: string }) => {
      return await jiraAPI.listProjects(url, email, token);
    },
    githubRepos: async (_: any, { token }: { token?: string }) => {
      return await githubAPI.listRepositories(token);
    },
    quickLinks: async () => storageAPI.getQuickLinks(),
    calendarEvents: async (_: any, args: { timeMin?: string, timeMax?: string, maxResults?: number }) => {
      try {
        return await googleCalendarService.listEvents(args.timeMin, args.timeMax, args.maxResults);
      } catch (error: any) {
        if (error.message === 'Google Calendar is not connected') return [];
        if (error instanceof CalendarUnavailableError) return [];
        console.error('[BFF Calendar] Failed to load events:', error.response?.status || error.message);
        return [];
      }
    },
    monitors: async (_: unknown, { refresh }: { refresh?: boolean }) => {
      return upstreamMonitorService.list(Boolean(refresh));
    },
    dockerRuntime: async (_: unknown, { includeStats }: { includeStats?: boolean }) => {
      return dockerRuntimeService.runtime(Boolean(includeStats));
    },
    orchestrations: async () => ownRuns(await orchestratorService.list()),
    orchestration: async (_: unknown, { key }: { key: string }) => {
      const [run] = ownRuns([await orchestratorService.get(key)].filter(isPresent));
      return run ?? null;
    },
    ticketLog: async (_: unknown, { key }: { key: string }) => {
      const [run] = ownRuns([await orchestratorService.get(key)].filter(isPresent));
      if (!run) return null;
      const [events, tools, reviews, rounds] = await Promise.all([
        storageService.getOrchestratorEvents(run.key),
        storageService.getOrchestratorToolEvents(run.key, 0),
        storageService.getTicketAutoReviews(run.key),
        storageService.roundsForTicket(run.key),
      ]);
      return { key: run.key, stage: logStage(run.stage), entries: ticketLogEntries({ events, tools, run, reviews, rounds, qa: latestQaRun(run.key) }) };
    },
    ingestTokens: async () => orchestratorService.tokens(),
    doctorReports: async () => doctorReports.list(),
    claudeUsage: async (_: unknown, { from, to }: { from: string; to: string }) => claudeUsage.usage(from, to).catch(orchestratorInputError),
    claudeSessionUsage: async (_: unknown, { sessionId }: { sessionId: string }) => {
      const claudeSessionId = (await storageService.getChatSession(sessionId))?.claudeSessionId;
      if (!claudeSessionId) return { available: true, found: false, totalTokens: 0, totalCost: 0, mainTokens: 0, agents: [], error: null };
      return claudeUsage.session(claudeSessionId).catch(orchestratorInputError);
    },
    claudeTicketUsage: async (_: unknown, { key }: { key: string }) => claudeUsage.ticket(await storageService.getTicketClaudeSessionIds(key.trim().toUpperCase())),
    agentLooks: async () => agentLooks.list(),
    libraryAgents: async (_: unknown, { machine }: { machine?: string | null }) => {
      requireAgents();
      return withDuetEntry(await agentBridge.list(machine || CHAT_MACHINE).catch(orchestratorInputError), dockMode(), () => duetService.libraryEntry());
    },
    libraryAgent: async (_: unknown, { slug, machine }: { slug: string; machine?: string | null }) => {
      requireAgents();
      return agentBridge.get(machine || CHAT_MACHINE, slug).catch(orchestratorInputError);
    },
    librarySkillFiles: async (_: unknown, { machine }: { machine?: string | null }) => {
      requireAgents();
      return agentBridge.skillFiles(machine || CHAT_MACHINE).catch(orchestratorInputError);
    },
    librarySkillFile: async (_: unknown, { path, machine }: { path: string; machine?: string | null }) => {
      requireAgents();
      return agentBridge.skillFile(machine || CHAT_MACHINE, path).catch(orchestratorInputError);
    },
    kitMergeReports: async () => {
      requireAgents();
      return kitMergeReports.list();
    },
    kitConflictFile: async (_: unknown, { path }: { path: string }) => {
      requireAgents();
      return agentBridge.kitConflictFile(CHAT_MACHINE, path).catch(orchestratorInputError);
    },
    guildMasterLog: async () => {
      requireAgents();
      return agentBridge.gmLog(CHAT_MACHINE, await chatService.gmKey()).catch(orchestratorInputError);
    },
    guildMasterParty: async (_: unknown, { key }: { key: string }) => {
      requireAgents();
      return gmVerifiedParty(await agentBridge.gmLog(CHAT_MACHINE, await chatService.gmKey()).catch(() => []), normalizeTicketKey(key));
    },
    demoVideos: async () => {
      requireDemoVideos();
      const [result, tickets] = await Promise.all([
        demoVideos.list(await storageAPI.listDemoLinks().catch(demoVideoError)).catch(demoVideoError),
        jiraAPI.getTickets().catch(() => []),
      ]);
      return { ...result, videos: withTitles(result.videos, tickets) };
    },
    demoStorage: async () => demoStorage.view().catch(demoVideoError),
    devServers: async () => { requireWorkspace(); return devServers.list(); },
    devServerLog: async (_: unknown, { name, bytes }: { name: string; bytes?: number | null }) => {
      requireWorkspace();
      try { return devServers.log(name, bytes ?? undefined); } catch (error) { return devServerError(error); }
    },
    elevenLabsKeys: async () => elevenLabsKeys.list().catch(elevenLabsError),
    elevenLabsQuota: async () => elevenLabsKeys.quota().catch(elevenLabsError),
    chatSessions: async (_: unknown, { source, limit }: { source?: string; limit?: number }) => {
      return chatService.sessions(source, limit, CHAT_MACHINE).then(withReviewRounds).catch(orchestratorInputError);
    },
    chatSession: async (_: unknown, { id }: { id: string }) => chatService.session(id, CHAT_MACHINE).then((session) => session && withReviewRounds([session]).then(([first]) => first)),
    chatSessionStates: async (_: unknown, { limit }: { limit?: number }) => chatService.sessionStates(limit, CHAT_MACHINE),
    chatMessages: async (_: unknown, args: { sessionId: string; afterId?: number; beforeId?: number; limit?: number }) => {
      return chatService.messages(args.sessionId, args.afterId, args.beforeId, args.limit)
        .then((rows) => chatService.withAttachments(rows)).catch(orchestratorInputError);
    },
    chatActivity: async (_: unknown, args: { sessionId: string; afterSeq?: number; fromTurnId?: number; beforeTurnId?: number; limit?: number }) => {
      return chatService.activityRows(args.sessionId, args).catch(orchestratorInputError);
    },
    chatSessionWorkers: async (_: unknown, { sessionId }: { sessionId: string }) => chatService.workers(sessionId),
    chatActivityDetail: async (_: unknown, { sessionId, id }: { sessionId: string; id: number }) => chatService.activityDetail(sessionId, id),
    chatSearch: async (_: unknown, { query, limit }: { query: string; limit?: number }) => chatService.search(query, limit, CHAT_MACHINE),
    chatBridge: async () => chatService.bridge(),
    chatMachines: async () => chatService.machinesWithInfo(await orchestratorService.machines()),
    chatCommands: async (_: unknown, { machine, query, limit }: { machine: string; query?: string | null; limit?: number | null }) => {
      return chatService.commands(machine, query, limit, await orchestratorService.machines()).catch(orchestratorInputError);
    },
    chatMachineOptions: async (_: unknown, { machine }: { machine: string }) => {
      return chatService.machineOptions(machine, await orchestratorService.machines()).catch(orchestratorInputError);
    },
    chatStatus: async (_: unknown, { machine }: { machine?: string | null }) => chatService.statusSnapshot(machine ?? undefined),
    chatBalloons: async () => chatService.balloons(),
    sprintList: async () => sprintDashboardService.listSprints(),
    sprintDashboard: async (_: unknown, { sprintId }: { sprintId?: number | null }) => sprintDashboardService.getDashboard(sprintId),
    sprintTrend: async () => sprintDashboardService.trend(),
    sprintIssueEvents: async (_: unknown, { sprintId }: { sprintId: number }) => sprintDashboardService.issueEvents(sprintId),
    sprintDashboardSettings: async () => sprintDashboardService.getSettings(),
    orchestratorCronSettings: async () => orchestratorCron.getSettings(),
    orchestratorCronStatus: async () => JSON.stringify(await orchestratorCron.status()),
    pushPublicKey: async () => pushService.publicKey(),
    dockerContainerLogs: async (_: unknown, { id, tail }: { id: string; tail?: number }) => {
      try {
        return await dockerRuntimeService.logs(id, tail);
      } catch (error) {
        if (error instanceof Error && error.message === 'Invalid container ID') {
          throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
        }
        console.error('[BFF Docker] Failed to load logs:', error instanceof Error ? error.message : 'unknown error');
        throw new GraphQLError('Container logs are unavailable', { extensions: { code: 'SERVICE_UNAVAILABLE' } });
      }
    },
    ...duet.Query,
  },
  
  Ticket: {
    labels: (parent: any) => Array.isArray(parent.labels) ? parent.labels : [],
    blockedBy: (parent: any) => (Array.isArray(parent.links) ? parent.links : []).filter((link: any) => link?.relation === 'blockedBy').map((link: any) => String(link.key)),
    testedThrough: (parent: any) => (Array.isArray(parent.pairLinks) ? parent.pairLinks : []).filter((link: any) => link?.relation === 'testedBy').map((link: any) => String(link.key)),
    workOrder: async (parent: any) => (await storageAPI.ticketOrders()).get(parent.key) ?? labelOrder(parent.labels),
    workOrderSource: async (parent: any) => ((await storageAPI.ticketOrders()).has(parent.key) ? 'dock' : labelOrder(parent.labels) === null ? null : 'label'),
    workManual: async (parent: any) => (await storageAPI.manualTickets()).has(parent.key),
    lint: (parent: any) => lintJiraTicket(parent),
    pullRequests: async (parent: any) => {
      return await githubAPI.getPullRequestsForTicket(parent.key, {
        staleWhileRevalidate: parent.__dashboard === true,
      });
    },
    demoLink: async (parent: any) => {
      return await storageAPI.getDemoLink(parent.key);
    },
    orchestration: async (parent: any) => {
      const [run] = ownRuns([await orchestratorService.get(parent.key).catch(() => null)].filter(isPresent));
      return run ?? null;
    },
  },

  Orchestration: {
    approved: async (parent: { key: string }) => approvalRecords.approved(parent.key).catch(() => false),
    confirmedDecisions: async (parent: { key: string }) => decisionGate.confirmed(parent.key).catch(() => []),
    autoConfirmedDecisions: async (parent: { key: string }) => decisionGate.autoConfirmed(parent.key).catch(() => []),
    events: async (parent: { key: string }) => orchestratorService.events(parent.key),
    timeline: async (parent: { key: string }) => orchestratorService.timeline(parent.key),
    members: async (parent: { key: string }) => orchestratorService.members(parent.key).catch(() => []),
  },

  TicketRelationGroup: {
    tickets: async (parent: { ticketKeys: string[] }) => {
      const tickets = await Promise.all(parent.ticketKeys.map((key) => jiraAPI.getTicket(key)));
      return tickets.filter(Boolean);
    },
  },

  MonitorTarget: {
    lastCheckedAt: (parent: any) => parent.lastCheckedAt?.toISOString?.() || parent.lastCheckedAt || null,
  },

  Settings: {
    googleCalendarError: () => googleCalendarService.lastError(),
  },

  Mutation: {
    retroBuild: async (_: unknown, { sprintId }: { sprintId: number }) => {
      const sprint = (await sprintDashboardService.listSprints()).find((item) => item.id === sprintId);
      if (!sprint) throw new GraphQLError('Unknown sprint', { extensions: { code: 'BAD_USER_INPUT' } });
      return runSousPrompt(`Retro-${sprint.name}`, `Pakai skill sous: retro ${sprint.name}`);
    },
    sprintPlanMap: () => {
      requireAgentControls();
      return sprintPlanner.map().catch(orchestratorInputError);
    },
    sprintPlanEdgeAction: async (_: unknown, { id, action }: { id: string; action: string }) => {
      requireAgentControls();
      const active = activeSprint(await jiraAPI.getTickets());
      if (!active) throw new GraphQLError('No active sprint', { extensions: { code: 'BAD_USER_INPUT' } });
      const edge = await sprintPlanner.decide(active.sprint, id, action).catch(orchestratorInputError);
      const parent: any = await jiraAPI.getTicket(edge.dependsOnKey).catch(() => null);
      return { id: edge.id, ticketKey: edge.ticketKey, dependsOnKey: edge.dependsOnKey, dependsOnTitle: parent?.title ?? null, dependsOnAssignee: parent?.assignee ?? null, dependsOnStatus: parent?.status ?? null, source: edge.source, reason: edge.reason, state: edge.state };
    },
    loadSprintDraft: (_: unknown, { sprintId }: { sprintId: number }) => sprintDraftService.load(sprintId, reporterName()).catch(planningError),
    updateSprintDraftTicket: (_: unknown, { sprint, key, ...change }: { sprint: string; key: string; dev?: string | null; wave?: number | null; sp?: number | null; ac?: string[] | null }) => (
      sprintDraftService.updateTicket(sprint, key, change).catch(planningError)
    ),
    decideSprintDraft: (_: unknown, { sprint, id, action, note }: { sprint: string; id: string; action: string; note?: string | null }) => (
      sprintDraftService.decide(sprint, id, action, note ?? null, reporterName()).catch(planningError)
    ),
    refreshSprintDraftQa: (_: unknown, { sprint }: { sprint: string }) => sprintDraftService.refreshQa(sprint).catch(planningError),
    runScout: (_: unknown, { key }: { key: string }) => {
      let ticket: string;
      try { ticket = normalizeTicketKey(key); } catch { throw new GraphQLError('A valid ticket key is required', { extensions: { code: 'BAD_USER_INPUT' } }); }
      return scoutRunner.run(ticket).catch(cronError);
    },
    checkSprintStoryboards: (_: unknown, { sprint }: { sprint: string }) => sprintDraftService.checkStoryboards(sprint).catch(planningError),
    uploadSprintStoryboard: (_: unknown, { sprint, epic, html }: { sprint: string; epic: string; html: string }) => uploadStoryboard(sprint, epic, html),
    setSprintDraftTcs: (_: unknown, { sprint, key, tcs }: { sprint: string; key: string; tcs: unknown[] }) => sprintDraftService.setTcs(sprint, key, tcs).catch(planningError),
    moveSprintDraftCards: (_: unknown, { sprint, keys, to }: { sprint: string; keys: string[]; to: string }) => sprintDraftService.moveCards(sprint, keys, to).catch(planningError),
    saveSprintDraftNewTicket: (_: unknown, { sprint, id, input }: { sprint: string; id?: string | null; input: Record<string, unknown> }) => (
      sprintDraftService.saveNewTicket(sprint, id ?? null, { ...input }).then((saved) => saved.view).catch(planningError)
    ),
    removeSprintDraftNewTicket: (_: unknown, { sprint, id }: { sprint: string; id: string }) => sprintDraftService.removeNewTicket(sprint, id).catch(planningError),
    createSprintDraftNewTickets: (_: unknown, { sprint, ids, flag }: { sprint: string; ids?: string[] | null; flag?: { reason: string } | null }) => sprintDraftService.createNewTicketsOnly(sprint, ids ?? null, flag ?? undefined).catch(planningError),
    saveSprintDraftRevision: (_: unknown, { sprint, key, input }: { sprint: string; key: string; input: Record<string, unknown> }) => (
      sprintDraftService.saveRevision(sprint, key, { ...input }, 'manual').then((saved) => saved.view).catch(planningError)
    ),
    applySprintDraftRevision: (_: unknown, { sprint, key, flag }: { sprint: string; key: string; flag?: { reason: string } | null }) => sprintDraftService.applyRevision(sprint, key, reporterName(), flag ?? undefined).catch(planningError),
    discardSprintDraftRevision: (_: unknown, { sprint, key }: { sprint: string; key: string }) => sprintDraftService.discardRevision(sprint, key).catch(planningError),
    answerSprintDraftQuestion: (_: unknown, { sprint, id, answered, text }: { sprint: string; id: string; answered: boolean; text?: string | null }) => (
      sprintDraftService.answer(sprint, id, answered, reporterName(), text ?? null).catch(planningError)
    ),
    saveSprintDraftVisual: (_: unknown, { sprint, id }: { sprint: string; id: string }) => planningVisuals.save(sprint, id).catch(planningError),
    dropSprintDraftVisual: (_: unknown, { sprint, id }: { sprint: string; id: string }) => planningVisuals.drop(sprint, id).catch(planningError),
    publishSprintDraft: (_: unknown, { sprint }: { sprint: string }) => sprintDraftService.publish(sprint, reporterName()).catch(planningError),
    setJudgeCall: (_: unknown, { findingId, call, note }: { findingId: string; call: string; note?: string | null }) => { requireAgentControls(); return judgeQueue.setCall(findingId, call, note ?? null).catch(judgeError); },
    confirmJudgeDay: (_: unknown, { day, note }: { day: string; note?: string | null }) => { requireAgentControls(); return judgeQueue.confirmDay(day, note ?? null).catch(judgeError); },
    judgeNow: () => { requireAgentControls(); return judgeQueue.judgeNow().catch(judgeError); },
    judgeSprint: (_: unknown, { sprint }: { sprint: string }) => { requireAgentControls(); return judgeQueue.requestSprint(sprint).catch(judgeError); },
    judgeAgain: (_: unknown, { sessionId }: { sessionId: string }) => { requireAgentControls(); return judgeQueue.judgeAgain(sessionId).catch(judgeError); },
    editLesson: (_: unknown, { id, text, textId }: { id: string; text: string; textId?: string | null }) => { requireAgentControls(); return lessonService.edit(id, text, textId).catch(judgeError); },
    retargetLesson: (_: unknown, { id, kind, name }: { id: string; kind: string; name: string }) => { requireAgentControls(); return lessonService.retarget(id, kind, name).catch(judgeError); },
    deleteLesson: (_: unknown, { id }: { id: string }) => { requireAgentControls(); return lessonService.remove(id).catch(judgeError); },
    approveLessonCode: (_: unknown, { id }: { id: string }) => { requireAgentControls(); return lessonService.approveCard(id).catch(judgeError); },
    importLessons: (_: unknown, { sprints }: { sprints: string[] }) => { requireAgentControls(); return importLessons({ evidence: evidenceRoot(), sprints, service: lessonService }).catch(judgeError); },
    setJudgeSettings: async (_: unknown, { settings }: { settings: string }) => {
      requireAgentControls();
      let saved: string;
      try { saved = JSON.stringify(parseJudgeSettings(settings)); } catch (error) { return judgeError(error); }
      await storageService.upsertSetting(JUDGE_SETTINGS_KEY, saved, 'Settings › Judge');
      return saved;
    },
    setPlanningFlow: async (_: unknown, { flow }: { flow: string }) => {
      if (!flow.trim()) {
        await storageService.deleteSetting(PLANNING_FLOW_KEY);
        return null;
      }
      let saved: string;
      try { saved = JSON.stringify(parsePlanningFlow(flow)); } catch (error) {
        if (error instanceof PlanningFlowError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
        throw error;
      }
      await storageService.upsertSetting(PLANNING_FLOW_KEY, saved);
      return saved;
    },
    setPlanningSplitPage: async (_: unknown, { page }: { page: string }) => {
      const value = page.trim();
      if (!value) {
        await storageService.deleteSetting(SPLIT_PAGE_KEY);
        return null;
      }
      if (!pageRef(value)) throw new GraphQLError('The split page must be a page id, a page URL or a title', { extensions: { code: 'BAD_USER_INPUT' } });
      await storageService.upsertSetting(SPLIT_PAGE_KEY, value);
      return value;
    },
    testPlanningSplitPage: (_: unknown, { page }: { page: string }) => testSplitPage(page),
    useSprintDraftSplit: (_: unknown, { sprint, key }: { sprint: string; key: string }) => sprintDraftService.useSplit(sprint, key).catch(planningError),
    keepSprintDraftSplit: (_: unknown, { sprint, key }: { sprint: string; key: string }) => sprintDraftService.keepSplit(sprint, key).catch(planningError),
    setSousFlow: async (_: unknown, { flow }: { flow: string }) => {
      if (!flow.trim()) {
        await storageService.deleteSetting(SOUS_FLOW_KEY);
        return storedSousFlow(null);
      }
      let saved: string;
      try { saved = JSON.stringify(parseSousFlow(flow)); } catch (error) {
        if (error instanceof SousFlowError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
        throw error;
      }
      await storageService.upsertSetting(SOUS_FLOW_KEY, saved);
      return saved;
    },
    setStatusAfterMerge: (_: unknown, { value }: { value: string }) => saveOpsRule(STATUS_AFTER_MERGE_KEY, value, parseStatusAfterMerge),
    setWorktreeMerged: (_: unknown, { value }: { value: string }) => saveOpsRule(WORKTREE_MERGED_KEY, value, parseWorktreeMerged),
    setHoldNewSprint: (_: unknown, { value }: { value: string }) => saveOpsRule(HOLD_NEW_SPRINT_KEY, value, parseHoldNewSprint),
    setUatBugFix: (_: unknown, { value }: { value: string }) => saveOpsRule(UAT_BUG_FIX_KEY, value, parseUatBugFix),
    setSprintSources: (_: unknown, { sprint, value }: { sprint: string; value: string }) => sprintSourcesService.save(sprint, value).catch((error) => {
      if (error instanceof SprintSourcesInputError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
      throw error;
    }),
    startSprintWork: (_: unknown, { sprint }: { sprint: string }) => {
      requireAgentControls();
      return orchestratorCron.startSprintWork(sprint).catch((error) => {
        if (error instanceof CronInputError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
        throw error;
      });
    },
    stopWorktreeServers: (_: unknown, { ticketKey }: { ticketKey: string }) => {
      if (dockMode() !== 'workspace') throw new GraphQLError('Worktree servers are stopped from the workspace DOCK.', { extensions: { code: 'BAD_USER_INPUT' } });
      return workspaceResources.stopWorktreeServers(ticketKey).catch((error) => {
        if (error instanceof ResourcesInputError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
        throw error;
      });
    },
    cancelAutoReviewPost: (_: unknown, { id }: { id: string }) => autoReview.cancelPost(id),
    editAutoReviewPost: (_: unknown, { id, text }: { id: string; text: string }) => autoReview.editPost(id, text),
    keepAutoReviewBlocker: (_: unknown, { id }: { id: string }) => autoReview.keepBlocker(id),
    acceptAutoReviewArgument: (_: unknown, { id }: { id: string }) => autoReview.acceptArgument(id),
    cancelReviewReplyPost: (_: unknown, { id }: { id: string }) => reviewFindings.cancelReply(id),
    editReviewReplyPost: (_: unknown, { id, text }: { id: string; text: string }) => reviewFindings.editReply(id, text),
    cleanWorktrees: (_: unknown, { paths }: { paths: string[] }) => {
      requireWorktrees();
      return worktrees.clean(paths.slice(0, 50));
    },
    setTicketSousFlow: async (_: unknown, { key, profile }: { key: string; profile?: string | null }) => {
      let ticket: string;
      try { ticket = normalizeTicketKey(key); } catch { throw new GraphQLError('A valid ticket key is required', { extensions: { code: 'BAD_USER_INPUT' } }); }
      const name = profile?.trim() || null;
      if (name && !(await sousFlowSettings()).profiles[name]) throw new GraphQLError(`No Sous flow profile named ${name}`, { extensions: { code: 'BAD_USER_INPUT' } });
      return setTicketProfile(ticket, name);
    },
    writeQaGuide: async (_: unknown, { key }: { key: string }) => {
      let ticket: string;
      try { ticket = normalizeTicketKey(key); } catch { throw new GraphQLError('A valid ticket key is required', { extensions: { code: 'BAD_USER_INPUT' } }); }
      try {
        return await qaGuide.write(ticket);
      } catch (error) {
        const status = (error as any)?.response?.status;
        throw new GraphQLError(status ? `Jira responded ${status}` : error instanceof Error ? error.message : 'The QA guide could not be written', { extensions: { code: status ? 'BAD_GATEWAY' : 'BAD_USER_INPUT' } });
      }
    },
    resolveConflictWithLight: async (_: unknown, { key, pr }: { key: string; pr: string }) => {
      let ticket: string;
      try { ticket = normalizeTicketKey(key); } catch { throw new GraphQLError('A valid ticket key is required', { extensions: { code: 'BAD_USER_INPUT' } }); }
      const own = ((await githubAPI.cachedPullRequestsForTicket(ticket)) ?? []).find((item) => item.url.toLowerCase() === pr.trim().toLowerCase());
      if (!own) throw new GraphQLError(`${pr} is not a pull request of ${ticket}`, { extensions: { code: 'BAD_USER_INPUT' } });
      const out = await lightConflicts.start(ticket, own.url, 'owner');
      return { started: out.started, reason: out.reason };
    },
    openPlanningChat: async (_: unknown, { sprint }: { sprint: string }) => {
      const name = sprint.trim();
      if (!name) throw new GraphQLError('sprint is required', { extensions: { code: 'BAD_USER_INPUT' } });
      return (await openSousSession(planningChatTitle(name))).id;
    },
    acInAction: (_: unknown, { to, id, action, reason }: { to: string; id: string; action: string; reason?: string | null }) => (
      acInService.act(to.trim().toUpperCase(), id, action, reason ?? null, reporterName()).catch(planningError)
    ),
    sprintDriftAction: async (_: unknown, { id, action, note }: { id: string; action: string; note?: string | null }) => {
      const active = activeSprint(await jiraAPI.getTickets());
      if (!active) throw new GraphQLError('No active sprint has a ticket of yours', { extensions: { code: 'BAD_USER_INPUT' } });
      return acDriftService.act(active.sprint, active.tickets.map((ticket) => ticket.key), id, action, note ?? null, reporterName()).catch(planningError);
    },
    retroItemAction: async (_: unknown, { id, action, text }: { id: string; action: string; text?: string | null }) => {
      const item = await storageService.getRetroItem(id);
      if (!item) throw new GraphQLError('No such retro line', { extensions: { code: 'BAD_USER_INPUT' } });
      if (action === 'edit') {
        const next = (text ?? '').trim();
        if (!next) throw new GraphQLError('The line needs text', { extensions: { code: 'BAD_USER_INPUT' } });
        return retroItemView(await storageService.updateRetroItem(id, { text: next.slice(0, 1000) }));
      }
      if (action === 'close' || action === 'reopen') return retroItemView(await storageService.updateRetroItem(id, { status: action === 'close' ? 'closed' : 'open' }));
      if (action !== 'accept') throw new GraphQLError('action must be accept, close, reopen or edit', { extensions: { code: 'BAD_USER_INPUT' } });
      return retroItemView(await acceptRetroLine(item, { update: (lineId, data) => storageService.updateRetroItem(lineId, data), run: (title, prompt) => runSousPrompt(title, prompt) }));
    },
    workspaceMkdir: async (_: unknown, { path }: { path: string }) => {
      requireWorkspaceFiles();
      return workspaceFiles.mkdir(path).catch(workspaceFilesError);
    },
    workspaceRename: async (_: unknown, { from, to }: { from: string; to: string }) => {
      requireWorkspaceFiles();
      return workspaceFiles.rename(from, to).catch(workspaceFilesError);
    },
    workspaceDelete: async (_: unknown, { path }: { path: string }) => {
      requireWorkspaceFiles();
      return workspaceFiles.remove(path).catch(workspaceFilesError);
    },
    lockSession: async (_: unknown, __: unknown, context: AuthContext) => {
      context.sessions.clear(context.request, context.response);
      return true;
    },
    saveDemoLink: async (_: any, { ticketKey, url }: { ticketKey: string, url: string }) => {
      return await storageAPI.saveDemoLink(ticketKey, url);
    },
    sendToDiscord: async (_: any, args: { ticketKey: string, customMessage?: string, threadId?: string, threadName?: string, notes?: string }) => {
      return sendBroadcast(broadcastDeps, args);
    },
    setTicketDependency: async (_: unknown, { ticketKey, dependsOnKey }: { ticketKey: string; dependsOnKey: string }) => {
      const [ticket, dependency] = await Promise.all([jiraAPI.getTicket(ticketKey), jiraAPI.getTicket(dependsOnKey)]);
      if (!ticket || !dependency) {
        throw new GraphQLError('Both Jira tickets must exist and be accessible', { extensions: { code: 'BAD_USER_INPUT' } });
      }
      try {
        return await storageAPI.setTicketDependency(ticket.key, dependency.key);
      } catch (error) {
        throw new GraphQLError(error instanceof Error ? error.message : 'Invalid ticket dependency', { extensions: { code: 'BAD_USER_INPUT' } });
      }
    },
    setTicketWorkOrder: async (_: unknown, { ticketKey, position }: { ticketKey: string; position: number }) => {
      requireAgentControls();
      await storageAPI.setTicketOrder(ticketKey, position).catch((error) => {
        throw new GraphQLError(error instanceof Error ? error.message : 'Invalid work order', { extensions: { code: 'BAD_USER_INPUT' } });
      });
      return true;
    },
    clearTicketWorkOrder: async (_: unknown, { ticketKey }: { ticketKey: string }) => {
      requireAgentControls();
      await storageAPI.clearTicketOrder(ticketKey);
      return true;
    },
    setTicketManual: async (_: unknown, { ticketKey, manual }: { ticketKey: string; manual: boolean }) => {
      requireAgentControls();
      await storageAPI.setTicketManual(ticketKey, manual).catch((error) => {
        throw new GraphQLError(error instanceof Error ? error.message : 'Invalid ticket', { extensions: { code: 'BAD_USER_INPUT' } });
      });
      return true;
    },
    gradeTicketAgain: (_: unknown, { key }: { key: string }) => {
      requireAgentControls();
      return ticketGrader.grade(gradeKey(key), true);
    },
    startTicketAnyway: (_: unknown, { key }: { key: string }) => {
      requireAgentControls();
      return ticketGrader.startAnyway(gradeKey(key));
    },
    clearTicketDependency: async (_: unknown, { ticketKey }: { ticketKey: string }) => {
      try {
        return await storageAPI.clearTicketDependency(ticketKey);
      } catch (error) {
        throw new GraphQLError(error instanceof Error ? error.message : 'Invalid ticket dependency', { extensions: { code: 'BAD_USER_INPUT' } });
      }
    },
    updateSettings: async (_: any, { input }: { input: any }) => {
      let saved: boolean;
      try { saved = await storageAPI.updateSettings(input); } catch (error) {
        if (error instanceof SettingsInputError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
        throw error;
      }
      resetOwnerPassLabel();
      return saved;
    },
    updateReviewPersonalities: async (_: unknown, { personalities, pin }: { personalities: string; pin: string }, context: AuthContext) => {
      await requireGuildMaster(pin, context, 'editing the guild personalities');
      if (!readPersonalities(personalities)) throw new GraphQLError('Each personality needs a unique name of up to 40 characters and a description of up to 200', { extensions: { code: 'BAD_USER_INPUT' } });
      return storageAPI.updateSettings({ [PERSONALITIES_KEY]: personalities });
    },
    validateJira: async (_: any, { url, email, token }: { url?: string, email?: string, token?: string }) => {
      return await jiraAPI.validateJira(url, email, token);
    },
    validateGitHub: async (_: any, { token }: { token?: string }) => {
      return await githubAPI.validateGitHub(token);
    },
    testDiscordReader: () => discordReader.test(),
    refreshDiscord: async () => {
      await discordReader.sync();
      return discordThreadsView();
    },
    dismissDiscordThread: (_: unknown, { id, lastActivity }: { id: string; lastActivity: string }) => threadService.dismiss(id, lastActivity),
    addDiscordChannel: async (_: unknown, { input, kind }: { input: string; kind: string }) => {
      await discordReader.addChannel(input, channelKind(kind)).catch(discordInputError);
      await discordReader.sync();
      return discordThreadsView();
    },
    updateDiscordChannel: async (_: unknown, { id, kind, enabled }: { id: string; kind: string; enabled: boolean }) => {
      const channel = (await channelStore.list()).find((entry) => entry.id === id);
      if (!channel) throw new GraphQLError('That channel is not followed', { extensions: { code: 'BAD_USER_INPUT' } });
      await channelStore.save({ ...channel, kind: channelKind(kind), enabled });
      await discordReader.sync();
      return discordThreadsView();
    },
    removeDiscordChannel: async (_: unknown, { id }: { id: string }) => {
      if (isTeamChannel(await channelStore.list(), id)) {
        throw new GraphQLError('This channel comes with the workspace. Switch it off instead.', { extensions: { code: 'BAD_USER_INPUT' } });
      }
      await channelStore.remove(id);
      await discordReader.sync();
      return discordThreadsView();
    },
    validateDiscord: async (_: any, { webhookUrl }: { webhookUrl?: string }) => {
      return await discordAPI.validateDiscord(webhookUrl);
    },
    setMasterPin: async (_: any, { pin }: { pin: string }, context: AuthContext) => {
      await requireUnlocked(context);
      const changed = await storageAPI.setMasterPin(pin);
      if (changed) {
        context.sessions.clearAll();
        context.sessions.create(context.response);
      }
      return changed;
    },
    changeMasterPin: async (_: any, { oldPin, newPin }: { oldPin: string, newPin: string }, context: AuthContext) => {
      const changed = await storageAPI.changeMasterPin(oldPin, newPin);
      if (changed) {
        context.sessions.clearAll();
        context.sessions.create(context.response);
      }
      return changed;
    },
    verifyMasterPin: async (_: any, { pin }: { pin: string }, context: AuthContext) => {
      const retryAfter = context.pinRateLimiter.retryAfterSeconds(context.clientKey);
      if (retryAfter > 0) {
        throw new GraphQLError('Too many PIN attempts. Try again later.', {
          extensions: { code: 'RATE_LIMITED', retryAfter },
        });
      }

      const valid = await storageAPI.verifyMasterPin(pin);
      if (!valid) {
        context.pinRateLimiter.recordFailure(context.clientKey);
        return false;
      }

      context.pinRateLimiter.reset(context.clientKey);
      context.sessions.create(context.response);
      return true;
    },
    removeMasterPin: async (_: any, { oldPin }: { oldPin: string }, context: AuthContext) => {
      const removed = await storageAPI.removeMasterPin(oldPin);
      if (removed) {
        context.sessions.clearAll();
        context.sessions.clear(context.request, context.response);
      }
      return removed;
    },
    refreshData: async () => {
      const result = await jiraAPI.refreshTickets();
      return result !== false;
    },
    checkConflicts: async (_: any, { owner, repo, pullNumber }: { owner: string, repo: string, pullNumber: number }) => {
      return await githubAPI.checkConflicts(owner, repo, pullNumber);
    },
    addQuickLink: async (_: any, { input }: { input: { title: string, url: string, color?: string } }) => {
      return storageAPI.addQuickLink(input);
    },
    removeQuickLink: async (_: any, { id }: { id: string }) => storageAPI.removeQuickLink(id),
    disconnectGoogleCalendar: async () => {
      await googleCalendarService.disconnect();
      return true;
    },
    addMonitor: async (_: unknown, { input }: { input: any }) => upstreamMonitorService.add(input),
    updateMonitor: async (_: unknown, { id, input }: { id: string, input: any }) => upstreamMonitorService.update(id, input),
    removeMonitor: async (_: unknown, { id }: { id: string }) => upstreamMonitorService.remove(id),
    checkMonitors: async () => upstreamMonitorService.checkAll(),
    createIngestToken: async (_: unknown, { name, machine }: { name: string; machine?: string | null }) => {
      return orchestratorService.createToken(name, machine).catch(orchestratorInputError);
    },
    revokeIngestToken: async (_: unknown, { id }: { id: string }) => orchestratorService.revokeToken(id),
    deleteDemoVideo: async (_: unknown, { ticketKey }: { ticketKey: string }) => { requireDemoVideos(); return demoVideos.remove(ticketKey).catch(demoVideoError); },
    saveDemoStorage: async (_: unknown, { input }: { input: DemoStorageInput }) => demoStorage.save(input).catch(demoVideoError),
    clearDemoStorage: async () => demoStorage.clear().catch(demoVideoError),
    startDevServer: async (_: unknown, { name }: { name: string }) => { requireWorkspace(); return devServers.start(name).catch(devServerError); },
    stopDevServer: async (_: unknown, { name }: { name: string }) => { requireWorkspace(); return devServers.stop(name).catch(devServerError); },
    restartDevServer: async (_: unknown, { name }: { name: string }) => { requireWorkspace(); return devServers.restart(name).catch(devServerError); },
    startAllDevServers: async () => { requireWorkspace(); return devServers.startAll().catch(devServerError); },
    stopAllDevServers: async () => { requireWorkspace(); return devServers.stopAll().catch(devServerError); },
    stopWorktreeServer: async (_: unknown, { port }: { port: number }) => { requireWorkspace(); return devServers.stopWorktree(port).catch(devServerError); },
    addElevenLabsKey: async (_: unknown, { name, key }: { name: string; key: string }) => elevenLabsKeys.add(name, key).then(() => true).catch(elevenLabsError),
    removeElevenLabsKey: async (_: unknown, { name }: { name: string }) => elevenLabsKeys.remove(name).catch(elevenLabsError),
    unparkElevenLabsKey: async (_: unknown, { name }: { name: string }) => elevenLabsKeys.park(name, null).then(() => true).catch(elevenLabsError),
    dismissOrchestration: async (_: unknown, { key }: { key: string }) => {
      requireAgentControls();
      return orchestratorService.dismiss(key, dockMode()).catch(orchestratorInputError);
    },
    createChatSession: async (_: unknown, { pin, ...args }: { title?: string; ticketKey?: string; forkFrom?: string; machine?: string | null; mode?: string | null; pin?: string | null }, context: AuthContext) => {
      if (args.mode === 'gm') await requireGuildMaster(pin, context, 'opening Guild Master');
      if (args.machine && args.machine !== CHAT_MACHINE) {
        throw new GraphQLError(`Chat sessions run on ${CHAT_MACHINE} only`, { extensions: { code: 'BAD_USER_INPUT' } });
      }
      if (!(await orchestratorService.machines()).includes(CHAT_MACHINE)) {
        throw new GraphQLError('Unknown machine', { extensions: { code: 'BAD_USER_INPUT' } });
      }
      const check = args.ticketKey && !args.forkFrom
        ? await Promise.resolve().then(() => orchestratorCron.manualCheck(normalizeTicketKey(args.ticketKey!))).catch(() => null)
        : null;
      const refused = check ? manualRefusal(check) : null;
      if (refused) throw new GraphQLError(refused, { extensions: { code: 'BAD_USER_INPUT' } });
      const session = await chatService.createSession({ ...args, machine: CHAT_MACHINE }).catch(orchestratorInputError);
      return { ...session, waitsOn: check?.waitsOn ?? null };
    },
    sendChatMessage: async (
      _: unknown,
      { sessionId, text, attachmentIds, options, mode }: { sessionId: string; text: string; attachmentIds?: string[] | null; options?: unknown; mode?: string | null },
    ) => {
      return chatService.sendMessage(sessionId, text, await orchestratorService.machines(), { attachmentIds, options, mode }).catch(orchestratorInputError);
    },
    answerTicket: async (_: unknown, { ticketKey, text, issue }: { ticketKey: string; text: string; issue?: number | null }) => {
      requireAgentControls();
      // A sous ticket gets a new session on its machine; a ticket on the older flow keeps the answer in its own session.
      const sous = await Promise.resolve().then(() => orchestratorCron.sousRun(normalizeTicketKey(ticketKey))).catch(() => null);
      if (sous) {
        const answered = await orchestratorCron.answer(sous.key, text, issue).catch(cronError);
        await orchestratorService.recordEvent(sous.key, 'OWNER_REPLY', answered ? `I-${answered}: new session` : 'new session');
        return true;
      }
      await chatService.answerTicket(ticketKey, text, await orchestratorService.machines()).catch(orchestratorInputError);
      return true;
    },
    submitDecisions: async (
      _: unknown,
      { ticketKey, answers, changes, confirms }: { ticketKey: string; answers: OwnerAnswer[]; changes: OwnerChange[]; confirms: number[] },
    ) => {
      requireAgentControls();
      const key = await Promise.resolve().then(() => normalizeTicketKey(ticketKey)).catch(cronError);
      const run = await orchestratorService.get(key);
      if (!run) throw new GraphQLError('No run for this ticket', { extensions: { code: 'BAD_USER_INPUT' } });
      const confirmed = confirms.length
        ? await decisionGate.confirm(run, confirms).catch((error: Error) => { throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } }); })
        : await decisionGate.confirmed(key);
      await decisionGate.settle(run);
      if (answers.length || changes.length) {
        await orchestratorCron.submit(key, answers, changes).catch(cronError);
        const sent = [...answers.map((answer) => `I-${answer.issue}`), ...changes.map((change) => `D-${change.n}`)].join(', ');
        await orchestratorService.recordEvent(key, 'OWNER_REPLY', `${sent}: new session`);
      }
      return confirmed;
    },
    useClaudeAccount: async (_: unknown, { name }: { name: string }) => {
      if (!cycleAvailable()) throw new GraphQLError('This machine has no /cycle', { extensions: { code: 'BAD_USER_INPUT' } });
      try {
        return { available: true, ...(await claudeAccounts.use(name)) };
      } catch (error) {
        throw new GraphQLError(error instanceof Error ? error.message : 'The switch failed', { extensions: { code: 'BAD_USER_INPUT' } });
      }
    },
    refreshClaudeUsage: async () => {
      if (!cycleAvailable()) throw new GraphQLError('This machine has no /cycle', { extensions: { code: 'BAD_USER_INPUT' } });
      try {
        return { available: true, ...(await claudeAccounts.refresh()) };
      } catch (error) {
        throw new GraphQLError(error instanceof Error ? error.message : 'The usage probe failed', { extensions: { code: 'BAD_USER_INPUT' } });
      }
    },
    qaRunAgain: async (_: unknown, { ticketKey }: { ticketKey: string }) => {
      requireQa();
      const key = ticketKey.trim().toUpperCase();
      const run = isTicketKey(key) ? await orchestratorService.get(key) : null;
      const refused = await qaAuto.runAgain(key, run ? runPullRequests(run) : []);
      if (refused) throw new GraphQLError(refused, { extensions: { code: 'BAD_USER_INPUT' } });
      return qaLocalState(key);
    },
    qaSendFix: async (_: unknown, { ticketKey, force }: { ticketKey: string; force?: boolean | null }) => {
      requireQa();
      const key = ticketKey.trim().toUpperCase();
      const refused = await qaAuto.sendFix(key, force === true);
      if (refused) throw new GraphQLError(refused, { extensions: { code: 'BAD_USER_INPUT' } });
      return qaLocalState(key);
    },
    runQa: async (_: unknown, { ticketKey }: { ticketKey: string }) => {
      requireQa();
      const key = ticketKey.trim().toUpperCase();
      if (!isTicketKey(key)) throw new GraphQLError('Not a ticket key', { extensions: { code: 'BAD_USER_INPUT' } });
      const run = await orchestratorService.get(key);
      const started = await qaAuto.start(key, run ? runPullRequests(run) : []);
      if (!started) {
        const trigger = await qaTrigger(key);
        throw new GraphQLError(trigger?.error ?? 'A QA session for this ticket is already starting', { extensions: { code: 'BAD_USER_INPUT' } });
      }
      return qaLocalState(key);
    },
    saveKamus: async (_: unknown, { sections, intro }: { sections: Array<{ title: string; rows: Array<{ written: string; spoken: string }> }>; intro: string }) => {
      requireKamus();
      try {
        return await saveKamus(blackboard, { sections, intro });
      } catch (error) {
        if (error instanceof KamusInputError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
        throw error;
      }
    },
    setQaAutoRun: async (_: unknown, { on }: { on: boolean }) => {
      requireQa();
      await storageService.upsertSetting(QA_SETTING, String(on));
      return qaLocalState(null);
    },
    setClaudeRotation: async (_: unknown, rule: { enabled: boolean; fiveHour: number; sevenDay: number; backToMain: boolean }) => {
      try {
        return { available: cycleAvailable(), ...(await claudeAccounts.setRotation(rule)) };
      } catch (error) {
        throw new GraphQLError(error instanceof Error ? error.message : 'The rotation was not saved', { extensions: { code: 'BAD_USER_INPUT' } });
      }
    },
    approveReview: async (_: unknown, { ticketKey }: { ticketKey: string }) => {
      try {
        return await lgtmReview(ticketKey);
      } catch (error) {
        if (error instanceof ReviewApprovalError) throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
        throw error;
      }
    },
    answerChatInteraction: async (
      _: unknown,
      args: { sessionId: string; id: number; decision: string; answers?: AnswerInput[] | null; note?: string | null },
    ) => {
      return chatService.answerInteraction(args.sessionId, args.id, args.decision, args.answers, args.note).catch(orchestratorInputError);
    },
    stopChatTurn: async (_: unknown, { sessionId }: { sessionId: string }) => chatService.stopTurn(sessionId).catch(orchestratorInputError),
    requestDoctorRun: async (_: unknown, { machine }: { machine: string }) => {
      return chatService.requestDoctor(machine, await orchestratorService.machines()).catch(orchestratorInputError);
    },
    saveAgentLook: async (_: unknown, { input }: { input: unknown }) => agentLooks.save(input).catch(orchestratorInputError),
    previewLibraryAgent: async (_: unknown, { input, machine }: { input: unknown; machine?: string | null }) => {
      requireAgents();
      return agentBridge.preview(machine || CHAT_MACHINE, input).catch(orchestratorInputError);
    },
    saveLibraryAgent: async (_: unknown, { input, machine }: { input: unknown; machine?: string | null }) => {
      requireAgents();
      return agentBridge.put(machine || CHAT_MACHINE, input).catch(orchestratorInputError);
    },
    previewLibrarySkillFile: async (_: unknown, { path, text, machine }: { path: string; text: string; machine?: string | null }) => {
      requireAgents();
      return agentBridge.previewSkillFile(machine || CHAT_MACHINE, path, text).catch(orchestratorInputError);
    },
    // Skill writes are Guild Master writes: they run on the chat machine, with a nonce, a backup and a manager log entry.
    saveLibrarySkillFile: async (_: unknown, { path, text }: { path: string; text: string }) => {
      requireAgents();
      return agentBridge.saveSkillFile(CHAT_MACHINE, path, text, ownerGrant, skillPutSha).catch(orchestratorInputError);
    },
    resolveKitConflict: async (_: unknown, { path, action, text }: { path: string; action: string; text?: string | null }) => {
      requireAgents();
      const result = await agentBridge.resolveKitConflict(CHAT_MACHINE, path, action, text ?? null, ownerGrant, kitResolveSha).catch(orchestratorInputError);
      if (result.report) await kitMergeReports.ingest(result.report, CHAT_MACHINE);
      return result;
    },
    deleteLibraryAgent: async (_: unknown, { slug, machine }: { slug: string; machine?: string | null }) => {
      requireAgents();
      const result = await agentBridge.delete(machine || CHAT_MACHINE, slug).catch(orchestratorInputError);
      if (result.ok) await agentLooks.remove(slug);
      return result;
    },
    askGuildMaster: async (_: unknown, { sessionId }: { sessionId: string }) => {
      requireAgents();
      const session = await chatService.session(sessionId).catch(orchestratorInputError);
      const run = session?.ticketKey ? await orchestratorService.get(normalizeTicketKey(session.ticketKey)).catch(() => null) : null;
      return chatService.askGuildMaster(sessionId, await orchestratorService.machines(), run ? { stage: run.stage, verdict: run.verdict ?? null } : null).catch(orchestratorInputError);
    },
    guildMasterRollback: async (_: unknown, { id }: { id: number }) => {
      requireAgents();
      // The owner's click is the confirmation: DOCK mints the nonce the kit's write consumes, bound to the settings the backup restores.
      const grant = async () => {
        const entry = (await agentBridge.gmLog(CHAT_MACHINE)).find((row) => row.id === id);
        return { nonce: chatService.gmNonces.mint({ sessionId: null, sha256: `rollback:${id}`, values: entry?.restoreValues ?? null, target: entry?.type === 'cron' ? 'cron' : 'settings', rollback: true }).nonce, key: await chatService.gmKey() };
      };
      return agentBridge.gmRollback(CHAT_MACHINE, id, grant).catch(orchestratorInputError);
    },
    renameChatSession: async (_: unknown, { id, title }: { id: string; title: string }) => {
      return chatService.renameSession(id, title).catch(orchestratorInputError);
    },
    setChatSessionOptions: async (_: unknown, { id, options }: { id: string; options: unknown }) => {
      return chatService.setSessionOptions(id, options).catch(orchestratorInputError);
    },
    deleteChatSession: async (_: unknown, { id }: { id: string }) => chatService.deleteSession(id),
    refreshSprintDashboard: async (_: unknown, { sprintId }: { sprintId: number }) => {
      try { return sprintDashboardService.startRefresh(sprintId); } catch (error) { return sprintError(error); }
    },
    backfillSprintDashboards: async (_: unknown, { count }: { count: number }) => {
      try { return sprintDashboardService.startBackfill(count); } catch (error) { return sprintError(error); }
    },
    updateSprintDashboardSettings: async (_: unknown, { boardId, config }: { boardId: string; config: string }) => {
      await sprintDashboardService.updateSettings(boardId, config).catch(sprintError);
      return true;
    },
    updateOrchestratorCronSettings: async (_: unknown, { config }: { config: string }) => {
      requireCron();
      await orchestratorCron.updateSettings(config).catch(cronError);
      return true;
    },
    runOrchestratorCronNow: async () => {
      requireCron();
      return JSON.stringify(await orchestratorCron.runFill(true));
    },
    confirmOrchestration: async (_: unknown, { key }: { key: string }) => {
      requireCron();
      await orchestratorCron.confirm(key).catch(cronError);
      return true;
    },
    stopAllAgents: async () => { requireAgentControls(); return orchestratorCron.stopAll(); },
    subscribePush: async (_: unknown, input: { endpoint: string; p256dh: string; auth: string }) => {
      await pushService.subscribe(input).catch(cronError);
      return true;
    },
    unsubscribePush: async (_: unknown, { endpoint }: { endpoint: string }) => {
      await pushService.unsubscribe(endpoint);
      return true;
    },
    sendTestPush: async () => pushService.send({ title: 'DOCK', body: 'Notifications work on this device.', url: '/' }),
    reportDockIssue: async (_: unknown, draft: IssueDraft) => {
      const title = issueTitle(draft.title);
      if (!title || !draft.happened.trim()) throw new GraphQLError('Title and what happened are required', { extensions: { code: 'BAD_USER_INPUT' } });
      return githubAPI.createDockIssue(title, buildIssueBody(draft, issueEnvironment(draft.page))).catch((error: any) => {
        throw dockIssueError(error);
      });
    },
    ...duet.Mutation,
  },
  WorkspaceResources: duet.WorkspaceResources,
  ChatSession: {
    judge: (session: { id: string }) => sessionJudge(session.id),
    gmProposal: (session: { id: string; mode?: string }) => (session.mode === 'gm' ? chatService.gmProposal(session.id) : null),
    pending: async (session: { id: string; status: string; machine: string }) => chatService.pending(session.id, session.status, session.machine),
    settled: async (session: { id: string; status: string; machine: string }) => chatService.settled(session.id, session.status, session.machine),
  },
  DiscordChannel: {
    team: (channel: { team?: boolean }) => Boolean(channel.team),
  },
  SprintDraftTicket: {
    scout: (ticket: { key: string }) => readScout(blackboard, ticket.key),
    scoutRunning: (ticket: { key: string }) => scoutRunner.running(ticket.key),
  },
  SprintDraftQuestion: {
    options: (question: { options?: string[] }) => question.options ?? [],
  },
  SprintStoryboard: {
    scenarios: (board: { scenarios?: unknown[] }) => board.scenarios ?? [],
    htmlUrl: (board: { epic: string; version: number | null; error: string | null }) => storyboardUrl(board.epic, board.version),
    previousHtmlUrl: (board: { epic: string; previous: number | null }) => storyboardUrl(board.epic, board.previous),
    none: (board: { none?: boolean }) => !!board.none,
  },
  ChatMessage: {
    attachments: (message: { attachments?: unknown[] }) => message.attachments ?? [],
  },
  SessionJudge: {
    findings: (judge: { sessionId: string }) => judgeQueue.findings(judge.sessionId),
  },
  Checkpoint: {
    untestable: (checkpoint: Checkpoint) => checkpoint.notes.untestable,
    missingData: (checkpoint: Checkpoint) => checkpoint.notes.missingData,
  },
};

export const protectedQueries = [
  'kamus',
  'dashboard', 'ticketPullRequests', 'ticketDetail', 'ticketRelationGroup', 'needsAttention', 'githubQuota', 'discordThreads', 'prReview', 'ticketChanges', 'pullFilePatch', 'pullFileLines', 'autoReviews', 'installedSkills', 'reviewRoundsForTicket', 'claudeAccounts', 'qaLocal', 'qaLocalRuns', 'deployGate', 'jiraProjects', 'githubRepos', 'quickLinks', 'calendarEvents', 'monitors',
  'dockerRuntime', 'dockerContainerLogs', 'orchestrations', 'orchestration', 'ticketLog', 'ingestTokens', 'elevenLabsKeys', 'elevenLabsQuota', 'devServers', 'devServerLog', 'demoVideos', 'demoStorage',
  'chatSessions', 'chatSession', 'chatSessionStates', 'chatMessages', 'chatActivity', 'chatSessionWorkers', 'chatActivityDetail', 'chatSearch', 'chatBridge', 'chatMachines', 'chatStatus', 'chatBalloons',
  'chatCommands', 'chatMachineOptions', 'doctorReports', 'claudeUsage', 'claudeSessionUsage', 'claudeTicketUsage', 'agentLooks', 'libraryAgents', 'libraryAgent', 'librarySkillFiles', 'librarySkillFile', 'kitMergeReports', 'kitConflictFile', 'guildMasterLog', 'guildMasterParty',
  'sprintList', 'sprintDashboard', 'sprintTrend', 'sprintDashboardSettings', 'sprintIssueEvents', 'orchestratorCronSettings', 'orchestratorCronStatus', 'pushPublicKey', 'ownerName', 'forumTagStatus',
  'dockBuild', 'dockIssues', 'dockIssue', 'dockIssueDraftUrl', 'workspaceDir', 'workspaceFile', 'runThinking', 'runThinkingRaw', 'retro', 'sprintPlan',
  'planningSprints', 'sprintDraft', 'sprintDraftVisuals', 'planningChatPrompt', 'sprintPlanSignal', 'planningFlow', 'planningSplitPage', 'previewSprintDraftPublish', 'sprintDrift', 'acIncoming', 'ticketSummary', 'ticketReadiness', 'ticketGrade',
  'checkpoints', 'sousFlow', 'ticketSousFlow', 'mergeGate', 'lightRunStats', 'sousFlowPrompt', 'opsRules', 'sprintStart', 'sprintSources', 'sprintSourcesPreview', 'workspaceResources', 'qaQueue', 'qaQueuePosition', 'worktrees',
  'judgeDays', 'judgeDay', 'judgeWaiting', 'judgeSettings', 'lessons',
  'duetStatus', 'duetPlan', 'duetMessages', 'duetActions', 'duetEvents', 'duetAgent', 'duetProgress', 'duetScore', 'duetPipeline', 'duetCapacity', 'duetRisk', 'duetDrafts', 'duetDossier', 'duetClaims', 'duetFeed', 'duetRetro', 'duetPolicies', 'duetDigest', 'duetOverridePreview', 'duetQaControl', 'duetHealth', 'conductorStatus',
  'duetDaily', 'duetAgenda', 'previewDuetAgenda', 'duetStartDecision', 'duetPersona',
] as const;
export const protectedMutations = [
  'saveKamus',
  'retroBuild',
  'sprintPlanMap',
  'sprintPlanEdgeAction',
  'loadSprintDraft',
  'updateSprintDraftTicket',
  'decideSprintDraft',
  'saveSprintDraftNewTicket',
  'removeSprintDraftNewTicket',
  'createSprintDraftNewTickets',
  'saveSprintDraftRevision',
  'applySprintDraftRevision',
  'discardSprintDraftRevision',
  'saveSprintDraftVisual',
  'dropSprintDraftVisual',
  'refreshSprintDraftQa',
  'setPlanningFlow',
  'setPlanningSplitPage',
  'testPlanningSplitPage',
  'useSprintDraftSplit',
  'keepSprintDraftSplit',
  'setJudgeCall',
  'editLesson',
  'retargetLesson',
  'deleteLesson',
  'approveLessonCode',
  'importLessons',
  'confirmJudgeDay',
  'judgeNow',
  'judgeSprint',
  'judgeAgain',
  'setJudgeSettings',
  'setSousFlow',
  'setTicketSousFlow',
  'writeQaGuide',
  'resolveConflictWithLight',
  'setStatusAfterMerge',
  'setWorktreeMerged',
  'setHoldNewSprint',
  'setUatBugFix',
  'startSprintWork',
  'setSprintSources',
  'stopWorktreeServers',
  'cancelAutoReviewPost',
  'editAutoReviewPost',
  'keepAutoReviewBlocker',
  'acceptAutoReviewArgument',
  'cancelReviewReplyPost',
  'editReviewReplyPost',
  'cleanWorktrees',
  'checkSprintStoryboards',
  'runScout',
  'uploadSprintStoryboard',
  'answerSprintDraftQuestion',
  'setSprintDraftTcs',
  'moveSprintDraftCards',
  'publishSprintDraft',
  'sprintDriftAction',
  'acInAction',
  'openPlanningChat',
  'retroItemAction',
  'workspaceMkdir',
  'workspaceRename',
  'workspaceDelete',
  'saveDemoLink',
  'sendToDiscord',
  'setTicketDependency',
  'clearTicketDependency',
  'setTicketWorkOrder',
  'clearTicketWorkOrder',
  'setTicketManual',
  'gradeTicketAgain',
  'startTicketAnyway',
  'updateSettings',
  'updateReviewPersonalities',
  'validateJira',
  'validateGitHub',
  'validateDiscord',
  'testDiscordReader',
  'refreshDiscord',
  'dismissDiscordThread',
  'addDiscordChannel',
  'updateDiscordChannel',
  'removeDiscordChannel',
  'changeMasterPin',
  'removeMasterPin',
  'refreshData',
  'checkConflicts',
  'addQuickLink',
  'removeQuickLink',
  'disconnectGoogleCalendar',
  'addMonitor',
  'updateMonitor',
  'removeMonitor',
  'checkMonitors',
  'createIngestToken',
  'useClaudeAccount',
  'refreshClaudeUsage',
  'runQa', 'qaRunAgain', 'qaSendFix',
  'setQaAutoRun',
  'setClaudeRotation',
  'revokeIngestToken',
  'deleteDemoVideo',
  'saveDemoStorage',
  'clearDemoStorage',
  'startDevServer',
  'stopDevServer',
  'restartDevServer',
  'startAllDevServers',
  'stopAllDevServers',
  'stopWorktreeServer',
  'addElevenLabsKey',
  'removeElevenLabsKey',
  'unparkElevenLabsKey',
  'dismissOrchestration',
  'createChatSession',
  'askGuildMaster',
  'guildMasterRollback',
  'sendChatMessage',
  'answerTicket',
  'submitDecisions',
  'approveReview',
  'answerChatInteraction',
  'stopChatTurn',
  'renameChatSession',
  'requestDoctorRun',
  'saveAgentLook',
  'previewLibraryAgent',
  'saveLibraryAgent',
  'deleteLibraryAgent',
  'previewLibrarySkillFile',
  'saveLibrarySkillFile',
  'resolveKitConflict',
  'setChatSessionOptions',
  'deleteChatSession',
  'refreshSprintDashboard',
  'backfillSprintDashboards',
  'updateSprintDashboardSettings',
  'updateOrchestratorCronSettings',
  'runOrchestratorCronNow',
  'confirmOrchestration',
  'stopAllAgents',
  'subscribePush',
  'unsubscribePush',
  'sendTestPush',
  'reportDockIssue',
  'startDuet',
  'setDuetPaused',
  'setDuetSettings',
  'sendDuetMessage',
  'answerDuet',
  'markDuetSeen',
  'duetActivity',
  'movePlanItem',
  'lockPlanItem',
  'addPlanItem',
  'removePlanItem',
  'setPlanItemState',
  'setConductorLimits',
  'setDuetDaily',
  'setDuetPersona',
  'holdDuetStart',
  'askDuetStartAgain',
  'duetQaStop',
  'duetUndoAction',
  'duetQaPrioritize',
  'duetSendDraft',
  'duetDismissDraft',
  'duetAddPolicy',
  'duetSetPolicy',
  'duetOverrideApprovals',
] as const;

for (const field of protectedQueries) {
  const resolver: any = resolvers.Query[field];
  (resolvers.Query as Record<string, any>)[field] = async (...args: any[]) => {
    await requireUnlocked(args[2] as AuthContext);
    return resolver(...args);
  };
}

for (const field of protectedMutations) {
  const resolver: any = resolvers.Mutation[field];
  (resolvers.Mutation as Record<string, any>)[field] = async (...args: any[]) => {
    await requireUnlocked(args[2] as AuthContext);
    return resolver(...args);
  };
}
