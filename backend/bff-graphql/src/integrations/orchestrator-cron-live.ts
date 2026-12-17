import { GitHubAPI } from '../datasources/GitHubAPI';
import { JiraAPI } from '../datasources/JiraAPI';
import { ownerReplySession } from '../datasources/StorageAPI';
import { StorageService } from '../storage/service';
import { STOPPED_QUEUED_TEXT, STOPPED_TEXT, chatService } from './chat';
import { ledgerPeer } from './ledger-peer';
import { DEFAULT_MACHINE, orchestratorService } from './orchestrator';
import { CRON_CACHE, OrchestratorCron, PLAN_ORDER_BASE, allMergedToDevelop } from './orchestrator-cron';
import { activeSprint } from './sprint-plan';
import { cronDryRun } from './plan-publish';
import { sprintPlanner } from './sprint-plan-live';
import { isTaskTitle } from './session-titles';
import { eventPush, pushService } from './push';
import { askNotice, runDoneNotice, turnDoneNotice } from './push-notices';
import { kitConflictNotice, kitMergeReports } from './kit-merge';
import { ticketFlowLines } from './sous-flow-live';
import { lessonsFileFor, ownerChanged } from './lessons-hook';
import { ticketReadinessLine } from './ticket-readiness-live';
import { developerReferenceLine, sprintSourcesLine } from './sprint-sources';
import { ticketGrader } from './ticket-grade-live';
import { START_DECISIONS_KEY, readStartDecisions } from './duet-start';
import { DUET_SETTINGS_KEY, readDuetSettings } from './duet-settings';

const storage = new StorageService();
const jira = new JiraAPI();
const github = new GitHubAPI();
const SESSIONS_LOOKED_AT = 200;
const activeSprintName = async () => activeSprint(await jira.getTickets())?.sprint ?? null;
const DEAD_START_LOOKBACK_MS = 2 * 24 * 3600 * 1000;
const PLAN_ORDER_TTL_MS = 60_000;
let planOrderCache: { at: number; value: Map<string, number> } | null = null;

async function draftPlanOrder(): Promise<Map<string, number>> {
  if (planOrderCache && Date.now() - planOrderCache.at < PLAN_ORDER_TTL_MS) return planOrderCache.value;
  const value = new Map<string, number>();
  try {
    const sprint = await activeSprintName();
    const { sprintDraftService } = await import('./sprint-draft-live');
    const view = sprint ? await sprintDraftService.view(sprint) : null;
    const number = (key: string) => Number(key.split('-')[1]) || 0;
    const ordered = [...(view?.tickets ?? [])].filter((ticket) => !ticket.merged)
      .sort((a, b) => (a.start - b.start) || ((a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER)) || (number(a.key) - number(b.key)));
    ordered.forEach((ticket, index) => value.set(ticket.key, PLAN_ORDER_BASE + index + 1));
  } catch {
    return planOrderCache?.value ?? value;
  }
  planOrderCache = { at: Date.now(), value };
  return value;
}

async function dockOrder(): Promise<Map<string, number>> {
  const [own, plan] = await Promise.all([storage.getTicketOrders(), draftPlanOrder()]);
  return new Map([...plan, ...own]);
}

async function startsAnyway(key: string): Promise<boolean> {
  const value = (await storage.getSettings()).find((setting) => setting.key === DUET_SETTINGS_KEY)?.value ?? null;
  if (!readDuetSettings(value).autoStartAnyway) return false;
  return Boolean(activeSprint(await jira.getTickets())?.tickets.some((ticket) => ticket.key === key));
}

/** The cron wired to the real storage, Jira, chat and orchestrator services. */
export const orchestratorCron = new OrchestratorCron({
  now: () => new Date(),
  settingValue: async (key) => (await storage.getSettings()).find((setting) => setting.key === key)?.value ?? null,
  saveSetting: (key, value, description) => storage.upsertSetting(key, value, description),
  cacheGet: (key) => storage.getCache(CRON_CACHE, key),
  cacheSet: (key, value) => storage.upsertCache(CRON_CACHE, key, value, 0),
  cacheDelete: (key) => storage.deleteCache(CRON_CACHE, key),
  tickets: () => jira.getTickets(),
  ticket: (key) => jira.getTicket(key),
  moveTicket: (key, statusName) => jira.transitionTicket(key, statusName),
  mergedToDevelop: async (key) => allMergedToDevelop(await github.getPullRequestsForTicket(key)),
  dependencies: async () => {
    const sprint = await activeSprintName();
    return [...await storage.getTicketDependencies(), ...(sprint ? await storage.getAcceptedPlanEdges(sprint) : [])];
  },
  heldKeys: async () => {
    const sprint = await activeSprintName();
    return sprint ? storage.getPendingPlanKeys(sprint) : new Set<string>();
  },
  planWatch: (tickets) => sprintPlanner.watch(tickets),
  recordWait: (key, dependsOn) => storage.addOrchestratorEventOnce(key, 'DEP_WAIT', dependsOn),
  dockOrder,
  manualKeys: () => storage.getManualTicketKeys(),
  slots: (machine) => storage.countCronSlots(machine),
  machines: () => orchestratorService.machines(),
  online: (machine) => chatService.bridge(machine).online,
  limitsUsed: (machine) => {
    const limits = chatService.statusSnapshot(machine).limits;
    return { fiveHour: limits?.fiveHour ?? null, sevenDay: limits?.sevenDay ?? null };
  },
  // A ticket the laptop works on lives in the peer DOCK; an unreachable peer leaves only the local runs.
  takenKeys: async () => {
    const [local, peerRuns] = await Promise.all([storage.getOrchestratorRuns(), ledgerPeer ? ledgerPeer.runs() : []]);
    return [...local, ...peerRuns].map((run) => run.key);
  },
  deadStarts: () => storage.getDeadCronStartKeys(new Date(Date.now() - DEAD_START_LOOKBACK_MS)),
  runs: () => orchestratorService.list(),
  saveRun: (ledger, machine) => orchestratorService.ingestLedger(ledger, new Date(), machine),
  sousFlowLines: (key) => ticketFlowLines(key),
  lessonsFile: (key) => lessonsFileFor(key),
  ownerChanged: (key, changes) => ownerChanged(key, changes),
  readinessLine: (key) => ticketReadinessLine(key),
  sprintSourcesLine: async (key) => {
    const ticket = await jira.getTicket(key);
    const reference = developerReferenceLine(ticket?.developerContext);
    const sprint = ticket?.sprintName;
    const { sprintSourcesService } = await import('./sprint-draft-live');
    const sources = sprint && sprint !== 'No Sprint' ? sprintSourcesLine(sprint, await sprintSourcesService.get(sprint)) : null;
    return [reference, sources].filter(Boolean).join('\n') || null;
  },
  gradeHeld: async (key) => {
    if (!(await ticketGrader.held(key))) return false;
    if (!(await startsAnyway(key).catch(() => false))) return true;
    await ticketGrader.startAnyway(key);
    return false;
  },
  startDecisions: async () => readStartDecisions(await storage.getCache('duet-sources', START_DECISIONS_KEY)),
  park: async (key, waiting) => {
    const row = await storage.getOrchestratorRunWithLedger(key);
    if (!row) return;
    let ledger: Record<string, unknown> = {};
    try { ledger = JSON.parse(row.ledgerRaw || row.payload); } catch { /* an unreadable ledger is parked with the row's own fields */ }
    const now = new Date();
    return orchestratorService.ingestLedger({ ...ledger, key, title: ledger.title ?? row.title, stage: ledger.stage ?? row.stage, waiting, updatedAt: now.toISOString() }, now, row.machine ?? DEFAULT_MACHINE);
  },
  cronSessions: async (keys) => new Map([...(await storage.getCronSessionStates(keys))].map(([key, session]) => [key, {
    id: session.id,
    status: session.status,
    stopped: session.statusDetail === STOPPED_TEXT || session.statusDetail === STOPPED_QUEUED_TEXT,
    otherActive: session.otherActive,
  }])),
  openSession: (input) => chatService.createSession(input),
  machineOptions: (machine, options) => chatService.machineTurnOptions(machine, options),
  deleteSession: (sessionId) => chatService.deleteSession(sessionId),
  ownerSessionBusy: async (key) => (await chatService.sessions('dock', SESSIONS_LOOKED_AT))
    .some((session) => session.ticketKey === key && isTaskTitle(session.title, key) && (session.status === 'queued' || session.status === 'running')),
  send: async (sessionId, text, options, extra = {}) => chatService.sendMessage(sessionId, text, await orchestratorService.machines(), {
    options, ...(extra.cronSlot === false ? { cronSlot: false } : {}), ...(extra.queue ? { mode: 'queue' } : {}),
  }),
  ownerReplySession: async () => ownerReplySession((await storage.getSettings()).find((setting) => setting.key === 'ownerReplySession')?.value),
  lastTaskSession: async (key) => (await storage.getChatSessions('dock', SESSIONS_LOOKED_AT))
    .filter((session) => session.ticketKey === key && isTaskTitle(session.title, key))
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0] ?? null,
  sessionById: async (sessionId) => {
    const session = await storage.getChatSession(sessionId).catch(() => null);
    return session ? { id: session.id, machine: session.machine, status: session.status } : null;
  },
  runningSessions: async () => (await chatService.sessions('dock', SESSIONS_LOOKED_AT)).filter((session) => session.status !== 'idle').map((session) => session.id),
  stopTurn: (sessionId) => chatService.stopTurn(sessionId),
  hasPushDevices: async () => (await pushService.subscriptions()).length > 0,
  push: (message) => eventPush.send('needsYou', message),
  dryRun: cronDryRun(),
});

chatService.onAsk = (ask) => { void eventPush.send('needsYou', askNotice(ask)).catch(() => undefined); };
chatService.onTurnDone = (turn) => { void eventPush.send('sessionDone', turnDoneNotice(turn)).catch(() => undefined); };
orchestratorService.onFinished = (run) => { void eventPush.send('sessionDone', runDoneNotice(run)).catch(() => undefined); };
kitMergeReports.onConflicts = (machine, paths) => { void eventPush.send('needsYou', kitConflictNotice(machine, paths)).catch(() => undefined); };
chatService.cronLimit = async () => (await orchestratorCron.settings().catch(() => null))?.parallel ?? null;
chatService.cronTurn = async (ticketKey, stalledDetail, ended) => {
  await orchestratorService.setStalledDetail(ticketKey, stalledDetail);
  if (ended && !stalledDetail) await orchestratorCron.resetResumes(ticketKey);
};
