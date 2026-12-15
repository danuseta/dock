import 'dotenv/config';
import { createApp } from './app';
import { missingPinWarning } from './auth/session';
import { chatService } from './integrations/chat';
import { sprintDashboardService } from './integrations/sprint-dashboard';
import { startSprintScheduler } from './integrations/sprint-scheduler';
import { startOrchestratorCron } from './integrations/orchestrator-cron';
import { orchestratorCron } from './integrations/orchestrator-cron-live';
import { orchestratorService } from './integrations/orchestrator';
import { JiraAPI } from './datasources/JiraAPI';
import { liveApprovalDeps } from './integrations/review-approval';
import { livePassLabelSyncDeps, syncPassLabels } from './integrations/pass-label-sync';
import { discordGateway, discordReader } from './integrations/discord-reader-live';
import { discordTeam, ensureTeamChannels } from './integrations/discord-team';
import { channelStore } from './integrations/discord-threads';
import { autoReview } from './integrations/auto-review-live';
import { reviewFindings } from './integrations/review-findings-live';
import { qaAuto, qaPruneVideos } from './integrations/qa-local-live';
import { startConductor } from './integrations/conductor-live';
import { duetSources, startDuet } from './integrations/duet-live';
import { uatMerged } from './integrations/uat-merged';
import { uatBugFix } from './integrations/uat-bug-live';
import { sprintDraftService } from './integrations/sprint-draft-live';
import { worktrees } from './integrations/worktrees-live';
import { autoBroadcast } from './integrations/broadcast';
import { decisionGate, keepFinishedGuesses, sweepReleases } from './integrations/decision-gate';
import { claudeAccounts, cycleAvailable } from './integrations/claude-accounts-live';
import { judgeQueue } from './integrations/judge-live';
import { lessonsTick, startLessons } from './integrations/lessons-live';
import { dockMode } from './mode';
import { useBusyTimeout, useWriteAheadLog } from './storage/client';
import { StorageService } from './storage/service';
import { WorkOrderReset } from './integrations/work-order-reset';

const port = Number(process.env.PORT || 4000);
const JIRA_SYNC_MS = 5 * 60 * 1000;
/** How often the saved bot token is checked, so the Gateway starts, stops or switches tokens after a Settings change. */
const DISCORD_TOKEN_CHECK_MS = 60 * 1000;
/** How often the stored pr-review threads are looked at for a new "on it" of the owner. */
const AUTO_REVIEW_MS = 60 * 1000;
/** How often the owner's GitHub approvals are matched with their Pass label in Jira. */
const PASS_LABEL_MS = 10 * 60 * 1000;
/** How often auto rotate looks again without a turn, so back to main follows a reset. */
const CLAUDE_ROTATE_MS = 5 * 60 * 1000;
const CLAUDE_PROBE_MS = 30 * 60 * 1000;
const RELEASE_SWEEP_MS = 5 * 60 * 1000;
/** How often the stored pr-review threads are looked at for new findings of a teammate's review. */
const REVIEW_FINDINGS_MS = 60 * 1000;
/** How often the worktree auto cleanup looks; it runs once a WIB day from 07:00, and only in auto mode. */
const WORKTREE_AUTO_MS = 15 * 60 * 1000;
/** How often the Judge queue looks for quiet sessions and, inside its windows, starts the next one. */
const JUDGE_MS = 60 * 1000;
/** How often Agents › Lessons retries a lessons file the bridge missed and tells the owner of a card still waiting. */
const LESSONS_MS = 15 * 60 * 1000;

export async function startServer(): Promise<void> {
  const journal = await useWriteAheadLog().catch((error) => `unchanged (${error instanceof Error ? error.message : 'unknown error'})`);
  if (journal !== 'wal') console.warn(`SQLite journal mode: ${journal}`);
  await useBusyTimeout().catch((error) => console.warn(`SQLite busy timeout not set: ${error instanceof Error ? error.message : 'unknown error'}`));
  const { app, frontendEnabled } = await createApp();
  const pinWarning = missingPinWarning(await new StorageService().hasMasterPin().catch(() => true));
  if (pinWarning) console.warn(pinWarning);
  await chatService.restoreLimits();
  startLessons();

  app.listen(port, () => {
    const shellStatus = frontendEnabled ? 'with React SPA' : 'API only';
    console.log(`DOCK GraphQL server running on port ${port} at /graphql (${shellStatus})`);
    startSprintScheduler(sprintDashboardService);
    // Cron agents start in chat sessions, and chat runs on the workspace DOCK only.
    if (dockMode() === 'workspace') startOrchestratorCron(orchestratorCron);
    // Each DOCK follows Jira for the runs its own machine owns.
    const jira = new JiraAPI();
    const orderStorage = new StorageService();
    const workOrderReset = new WorkOrderReset({
      now: () => new Date(),
      settingValue: async (key) => (await orderStorage.getSettingValues([key]))[0]?.value ?? null,
      saveSetting: (key, value, description) => orderStorage.upsertSetting(key, value, description),
      orders: () => orderStorage.getTicketOrders(),
      manualKeys: () => orderStorage.getManualTicketKeys(),
      clearOrder: (key) => orderStorage.deleteTicketOrder(key),
    });
    const resetWorkOrder = (tickets: Array<{ key: string; labels?: string[] }>) => workOrderReset.run(tickets)
      .catch((error) => console.warn('[WorkOrder] Reset failed:', error instanceof Error ? error.message : 'unknown error'));
    void jira.getTickets().then(resetWorkOrder).catch(() => undefined);
    const syncJira = () => jira.getTickets()
      .then(async (tickets) => {
        await resetWorkOrder(tickets);
        await orchestratorService.syncJira(dockMode(), tickets);
        // The laptop DOCK moves tickets only when Settings › Sous flow › Aturan says so; statusNow keeps it to one move.
        await uatMerged.tick(tickets, dockMode()).catch((error) => console.error('[UatMerged]', error));
        // A REVISION QA comment on a ticket in UAT BUG / Improvement goes to its Task session, on the workspace DOCK only.
        await uatBugFix.tick(tickets, dockMode()).catch((error) => console.error('[UatBugFix]', error));
        if (dockMode() === 'workspace') await duetSources.jiraTick(tickets).catch((error) => console.warn('[Duet] Jira tick failed:', error instanceof Error ? error.message : 'unknown error'));
        // Tickets added to a sprint after its draft was loaded join the draft once an hour, on the planner's DOCK only.
        await sprintDraftService.refreshNewTickets().catch((error) => console.warn('[SprintDraft] refresh failed:', error instanceof Error ? error.message : 'unknown error'));
      })
      .catch((error) => console.warn('[Orchestrator] Jira sync failed:', error instanceof Error ? error.message : 'unknown error'));
    setInterval(syncJira, JIRA_SYNC_MS).unref();
    // A review the owner passed in Jira (their Pass label) is done on the Agents page too.
    const syncReviewPasses = () => orchestratorService.syncReviewPasses(dockMode(), { passLabel: liveApprovalDeps.passLabel, labels: async (key) => (await jira.getTicket(key))?.labels ?? null })
      .catch((error) => console.warn('[Orchestrator] Review pass sync failed:', error instanceof Error ? error.message : 'unknown error'));
    setInterval(syncReviewPasses, JIRA_SYNC_MS).unref();
    // One DOCK reads Discord, so the bot does not read the forums twice. Discord pushes changes over the Gateway; each
    // new session reads everything once.
    if (dockMode() === 'workspace') {
      startConductor();
      startDuet();
      const followToken = () => ensureTeamChannels(channelStore, discordTeam())
        .then(() => discordReader.config())
        .then((config) => discordGateway.ensure(config?.token ?? null))
        .catch((error) => console.warn('[Discord] Gateway check failed:', error instanceof Error ? error.message : 'unknown error'));
      void followToken();
      setInterval(followToken, DISCORD_TOKEN_CHECK_MS).unref();
      const reviewOnIt = () => autoReview.tick()
        .catch((error) => console.warn('[AutoReview] check failed:', error instanceof Error ? error.message : 'unknown error'));
      setInterval(reviewOnIt, AUTO_REVIEW_MS).unref();
      // An approval on a teammate's pull request, from DOCK or straight on GitHub, puts the owner's Pass label on the ticket.
      const passLabels = () => syncPassLabels(livePassLabelSyncDeps)
        .then((added) => { if (added) console.log(`[PassLabel] ${added} label(s) added`); })
        .catch((error) => console.warn('[PassLabel] sync failed:', error instanceof Error ? error.message : 'unknown error'));
      void passLabels();
      setInterval(passLabels, PASS_LABEL_MS).unref();
      const judgeTick = () => judgeQueue.tick()
        .catch((error) => console.warn('[Judge] check failed:', error instanceof Error ? error.message : 'unknown error'));
      setInterval(judgeTick, JUDGE_MS).unref();
      setInterval(() => { void lessonsTick(); }, LESSONS_MS).unref();
      // The same minute also looks for a local QA run that ended on REVISION, to send it back to the ticket's Task session.
      const reviewFindingsTick = () => Promise.all([
        reviewFindings.tick()
          .catch((error) => console.warn('[ReviewFindings] check failed:', error instanceof Error ? error.message : 'unknown error')),
        qaAuto.tick()
          .catch((error) => console.warn('[QaLocal] check failed:', error instanceof Error ? error.message : 'unknown error')),
      ]);
      setInterval(reviewFindingsTick, REVIEW_FINDINGS_MS).unref();
      // Local QA videos of a ticket go once all its sprints are closed; checked hourly.
      const pruneQaVideos = () => qaPruneVideos()
        .then((removed) => { if (removed) console.info(`[QaLocal] removed ${removed} videos of closed sprints`); })
        .catch((error) => console.warn('[QaLocal] video cleanup failed:', error instanceof Error ? error.message : 'unknown error'));
      setInterval(pruneQaVideos, 60 * 60 * 1000).unref();
      void pruneQaVideos();
      const rotateClaude = () => (cycleAvailable() ? claudeAccounts.tick() : Promise.resolve())
        .catch((error) => console.warn('[ClaudeAccounts] rotate check failed:', error instanceof Error ? error.message : 'unknown error'));
      setInterval(rotateClaude, CLAUDE_ROTATE_MS).unref();
      const probeClaude = () => (cycleAvailable() ? claudeAccounts.probe() : Promise.resolve())
        .catch((error) => console.warn('[ClaudeAccounts] usage probe failed:', error instanceof Error ? error.message : 'unknown error'));
      setInterval(probeClaude, CLAUDE_PROBE_MS).unref();
      // A build that went quiet with nothing waiting on the owner still goes up for review and out to Discord.
      // A guess on a ticket that is done or merged is kept as built, so it does not wait on the owner.
      const releaseQuiet = () => sweepReleases({ list: () => orchestratorService.list(), gate: decisionGate, broadcast: (run) => autoBroadcast.afterLedger(run) })
        .then(() => keepFinishedGuesses({ list: () => orchestratorService.list(), gate: decisionGate }))
        .catch((error) => console.warn('[DecisionGate] sweep failed:', error instanceof Error ? error.message : 'unknown error'));
      setInterval(releaseQuiet, RELEASE_SWEEP_MS).unref();
      const cleanWorktrees = () => worktrees.autoTick()
        .catch((error) => console.warn('[Worktrees] auto cleanup failed:', error instanceof Error ? error.message : 'unknown error'));
      setInterval(cleanWorktrees, WORKTREE_AUTO_MS).unref();
    }
  });
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error('Failed to start server:', error);
    process.exitCode = 1;
  });
}
