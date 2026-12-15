import { gql } from '@apollo/client';
import { DUET_PLAN_ITEM_FIELDS, CHAT_INTERACTION_FIELDS, CHAT_MESSAGE_FIELDS, CHAT_SESSION_FIELDS, CLAUDE_ACCOUNTS_FIELDS, DISCORD_THREAD_FIELDS, QA_LOCAL_FIELDS, TICKET_GRADE_FIELDS } from './queries';

export const SAVE_DEMO_LINK = gql`
  mutation SaveDemoLink($ticketKey: String!, $url: String!) {
    saveDemoLink(ticketKey: $ticketKey, url: $url)
  }
`;

export const SEND_TO_DISCORD = gql`
  mutation SendToDiscord($ticketKey: String!, $customMessage: String, $threadId: String, $threadName: String, $notes: String) {
    sendToDiscord(ticketKey: $ticketKey, customMessage: $customMessage, threadId: $threadId, threadName: $threadName, notes: $notes)
  }
`;

export const SET_TICKET_DEPENDENCY = gql`
  mutation SetTicketDependency($ticketKey: String!, $dependsOnKey: String!) {
    setTicketDependency(ticketKey: $ticketKey, dependsOnKey: $dependsOnKey) {
      primaryKey
      dependsOnKey
      ticketKeys
    }
  }
`;

export const CLEAR_TICKET_DEPENDENCY = gql`
  mutation ClearTicketDependency($ticketKey: String!) {
    clearTicketDependency(ticketKey: $ticketKey) {
      primaryKey
      dependsOnKey
      ticketKeys
    }
  }
`;

export const UPDATE_SETTINGS = gql`
  mutation UpdateSettings($input: SettingsInput!) {
    updateSettings(input: $input)
  }
`;

export const UPDATE_REVIEW_PERSONALITIES = gql`
  mutation UpdateReviewPersonalities($personalities: String!, $pin: String!) {
    updateReviewPersonalities(personalities: $personalities, pin: $pin)
  }
`;

export const CANCEL_AUTO_REVIEW_POST = gql`
  mutation CancelAutoReviewPost($id: ID!) {
    cancelAutoReviewPost(id: $id)
  }
`;

export const EDIT_AUTO_REVIEW_POST = gql`
  mutation EditAutoReviewPost($id: ID!, $text: String!) {
    editAutoReviewPost(id: $id, text: $text)
  }
`;

export const KEEP_AUTO_REVIEW_BLOCKER = gql`
  mutation KeepAutoReviewBlocker($id: ID!) {
    keepAutoReviewBlocker(id: $id)
  }
`;

export const ACCEPT_AUTO_REVIEW_ARGUMENT = gql`
  mutation AcceptAutoReviewArgument($id: ID!) {
    acceptAutoReviewArgument(id: $id)
  }
`;

export const CANCEL_REVIEW_REPLY_POST = gql`
  mutation CancelReviewReplyPost($id: ID!) {
    cancelReviewReplyPost(id: $id)
  }
`;

export const EDIT_REVIEW_REPLY_POST = gql`
  mutation EditReviewReplyPost($id: ID!, $text: String!) {
    editReviewReplyPost(id: $id, text: $text)
  }
`;

export const REFRESH_DATA = gql`
  mutation RefreshData {
    refreshData
  }
`;

export const CHECK_CONFLICTS = gql`
  mutation CheckConflicts($owner: String!, $repo: String!, $pullNumber: Int!) {
    checkConflicts(owner: $owner, repo: $repo, pullNumber: $pullNumber) {
      hasConflict
      message
    }
  }
`;

export const VALIDATE_JIRA = gql`
  mutation ValidateJira($url: String, $email: String, $token: String) {
    validateJira(url: $url, email: $email, token: $token) {
      success
      message
    }
  }
`;

export const VALIDATE_GITHUB = gql`
  mutation ValidateGitHub($token: String) {
    validateGitHub(token: $token) {
      success
      message
    }
  }
`;

export const VALIDATE_DISCORD = gql`
  mutation ValidateDiscord($webhookUrl: String) {
    validateDiscord(webhookUrl: $webhookUrl) {
      success
      message
    }
  }
`;

export const SET_MASTER_PIN = gql`
  mutation SetMasterPin($pin: String!) {
    setMasterPin(pin: $pin)
  }
`;

export const CHANGE_MASTER_PIN = gql`
  mutation ChangeMasterPin($oldPin: String!, $newPin: String!) {
    changeMasterPin(oldPin: $oldPin, newPin: $newPin)
  }
`;

export const VERIFY_MASTER_PIN = gql`
  mutation VerifyMasterPin($pin: String!) {
    verifyMasterPin(pin: $pin)
  }
`;

export const REMOVE_MASTER_PIN = gql`
  mutation RemoveMasterPin($oldPin: String!) {
    removeMasterPin(oldPin: $oldPin)
  }
`;

export const ADD_QUICK_LINK = gql`
  mutation AddQuickLink($input: QuickLinkInput!) {
    addQuickLink(input: $input) {
      id
      title
      url
      color
      position
    }
  }
`;

export const REMOVE_QUICK_LINK = gql`
  mutation RemoveQuickLink($id: ID!) {
    removeQuickLink(id: $id)
  }
`;

export const REFRESH_SPRINT_DASHBOARD = gql`
  mutation RefreshSprintDashboard($sprintId: Int!) {
    refreshSprintDashboard(sprintId: $sprintId) {
      status
      label
      done
      total
      error
    }
  }
`;

export const BACKFILL_SPRINT_DASHBOARDS = gql`
  mutation BackfillSprintDashboards($count: Int!) {
    backfillSprintDashboards(count: $count) {
      status
      label
      done
      total
      error
    }
  }
`;

export const UPDATE_SPRINT_DASHBOARD_SETTINGS = gql`
  mutation UpdateSprintDashboardSettings($boardId: String!, $config: String!) {
    updateSprintDashboardSettings(boardId: $boardId, config: $config)
  }
`;

export const ADD_MONITOR = gql`
  mutation AddMonitor($input: MonitorTargetInput!) {
    addMonitor(input: $input) {
      id
      name
      url
      expectedStatus
      timeoutMs
    }
  }
`;

export const REMOVE_MONITOR = gql`
  mutation RemoveMonitor($id: ID!) {
    removeMonitor(id: $id)
  }
`;

export const UPDATE_MONITOR = gql`
  mutation UpdateMonitor($id: ID!, $input: MonitorTargetInput!) {
    updateMonitor(id: $id, input: $input) {
      id
      name
      url
      expectedStatus
      timeoutMs
    }
  }
`;

export const CHECK_MONITORS = gql`
  mutation CheckMonitors {
    checkMonitors {
      id
      lastStatus
      lastStatusCode
      lastLatencyMs
      lastCheckedAt
      lastError
    }
  }
`;

export const DISCONNECT_GOOGLE_CALENDAR = gql`
  mutation DisconnectGoogleCalendar {
    disconnectGoogleCalendar
  }
`;

export const CREATE_INGEST_TOKEN = gql`
  mutation CreateIngestToken($name: String!, $machine: String) {
    createIngestToken(name: $name, machine: $machine) {
      token
      record {
        id
        name
        prefix
        machine
        createdAt
        lastUsedAt
      }
    }
  }
`;

export const REVOKE_INGEST_TOKEN = gql`
  mutation RevokeIngestToken($id: ID!) {
    revokeIngestToken(id: $id)
  }
`;

export const DISMISS_ORCHESTRATION = gql`
  mutation DismissOrchestration($key: String!) {
    dismissOrchestration(key: $key)
  }
`;

export const CREATE_CHAT_SESSION = gql`
  mutation CreateChatSession($title: String, $ticketKey: String, $forkFrom: ID, $machine: String, $mode: String, $pin: String) {
    createChatSession(title: $title, ticketKey: $ticketKey, forkFrom: $forkFrom, machine: $machine, mode: $mode, pin: $pin) {
      ${CHAT_SESSION_FIELDS}
      waitsOn
    }
  }
`;

export const ASK_GUILD_MASTER = gql`
  mutation AskGuildMaster($sessionId: ID!) {
    askGuildMaster(sessionId: $sessionId) {
      ${CHAT_SESSION_FIELDS}
    }
  }
`;

export const GUILD_MASTER_ROLLBACK = gql`
  mutation GuildMasterRollback($id: Int!) {
    guildMasterRollback(id: $id) { id }
  }
`;

export const SEND_CHAT_MESSAGE = gql`
  mutation SendChatMessage($sessionId: ID!, $text: String!, $attachmentIds: [ID!], $options: ChatTurnOptionsInput, $mode: String) {
    sendChatMessage(sessionId: $sessionId, text: $text, attachmentIds: $attachmentIds, options: $options, mode: $mode) {
      ${CHAT_MESSAGE_FIELDS}
    }
  }
`;

export const ANSWER_CHAT_INTERACTION = gql`
  mutation AnswerChatInteraction($sessionId: ID!, $id: Int!, $decision: String!, $answers: [ChatAnswerInput!], $note: String) {
    answerChatInteraction(sessionId: $sessionId, id: $id, decision: $decision, answers: $answers, note: $note) {
      ${CHAT_INTERACTION_FIELDS}
    }
  }
`;

export const STOP_CHAT_TURN = gql`
  mutation StopChatTurn($sessionId: ID!) {
    stopChatTurn(sessionId: $sessionId) {
      ${CHAT_SESSION_FIELDS}
    }
  }
`;

export const RENAME_CHAT_SESSION = gql`
  mutation RenameChatSession($id: ID!, $title: String!) {
    renameChatSession(id: $id, title: $title) {
      ${CHAT_SESSION_FIELDS}
    }
  }
`;

export const DELETE_CHAT_SESSION = gql`
  mutation DeleteChatSession($id: ID!) {
    deleteChatSession(id: $id)
  }
`;

export const SET_TICKET_WORK_ORDER = gql`
  mutation SetTicketWorkOrder($ticketKey: String!, $position: Int!) {
    setTicketWorkOrder(ticketKey: $ticketKey, position: $position)
  }
`;

export const CLEAR_TICKET_WORK_ORDER = gql`
  mutation ClearTicketWorkOrder($ticketKey: String!) {
    clearTicketWorkOrder(ticketKey: $ticketKey)
  }
`;

export const SET_TICKET_MANUAL = gql`
  mutation SetTicketManual($ticketKey: String!, $manual: Boolean!) {
    setTicketManual(ticketKey: $ticketKey, manual: $manual)
  }
`;

export const GRADE_TICKET_AGAIN = gql`
  mutation GradeTicketAgain($key: String!) {
    gradeTicketAgain(key: $key) { ${TICKET_GRADE_FIELDS} }
  }
`;

export const START_TICKET_ANYWAY = gql`
  mutation StartTicketAnyway($key: String!) {
    startTicketAnyway(key: $key) { ${TICKET_GRADE_FIELDS} }
  }
`;

export const UPDATE_ORCHESTRATOR_CRON_SETTINGS = gql`
  mutation UpdateOrchestratorCronSettings($config: String!) {
    updateOrchestratorCronSettings(config: $config)
  }
`;

export const RUN_ORCHESTRATOR_CRON_NOW = gql`
  mutation RunOrchestratorCronNow {
    runOrchestratorCronNow
  }
`;

export const CONFIRM_ORCHESTRATION = gql`
  mutation ConfirmOrchestration($key: String!) {
    confirmOrchestration(key: $key)
  }
`;

export const STOP_ALL_AGENTS = gql`
  mutation StopAllAgents {
    stopAllAgents
  }
`;

export const SUBSCRIBE_PUSH = gql`
  mutation SubscribePush($endpoint: String!, $p256dh: String!, $auth: String!) {
    subscribePush(endpoint: $endpoint, p256dh: $p256dh, auth: $auth)
  }
`;

export const UNSUBSCRIBE_PUSH = gql`
  mutation UnsubscribePush($endpoint: String!) {
    unsubscribePush(endpoint: $endpoint)
  }
`;

export const SEND_TEST_PUSH = gql`
  mutation SendTestPush {
    sendTestPush
  }
`;

export const SET_CHAT_SESSION_OPTIONS = gql`
  mutation SetChatSessionOptions($id: ID!, $options: ChatTurnOptionsInput!) {
    setChatSessionOptions(id: $id, options: $options) {
      ${CHAT_SESSION_FIELDS}
      options {
        model
        effort
        permissionMode
        fast
      }
    }
  }
`;

export const DELETE_DEMO_VIDEO = gql`
  mutation DeleteDemoVideo($ticketKey: String!) {
    deleteDemoVideo(ticketKey: $ticketKey)
  }
`;

export const START_DEV_SERVER = gql`
  mutation StartDevServer($name: String!) {
    startDevServer(name: $name)
  }
`;

export const STOP_DEV_SERVER = gql`
  mutation StopDevServer($name: String!) {
    stopDevServer(name: $name)
  }
`;

export const RESTART_DEV_SERVER = gql`
  mutation RestartDevServer($name: String!) {
    restartDevServer(name: $name)
  }
`;

export const START_ALL_DEV_SERVERS = gql`
  mutation StartAllDevServers {
    startAllDevServers
  }
`;

export const STOP_ALL_DEV_SERVERS = gql`
  mutation StopAllDevServers {
    stopAllDevServers
  }
`;

export const STOP_WORKTREE_SERVER = gql`
  mutation StopWorktreeServer($port: Int!) {
    stopWorktreeServer(port: $port)
  }
`;

export const ADD_ELEVENLABS_KEY = gql`
  mutation AddElevenLabsKey($name: String!, $key: String!) {
    addElevenLabsKey(name: $name, key: $key)
  }
`;

export const REMOVE_ELEVENLABS_KEY = gql`
  mutation RemoveElevenLabsKey($name: String!) {
    removeElevenLabsKey(name: $name)
  }
`;

export const UNPARK_ELEVENLABS_KEY = gql`
  mutation UnparkElevenLabsKey($name: String!) {
    unparkElevenLabsKey(name: $name)
  }
`;

export const SAVE_DEMO_STORAGE = gql`
  mutation SaveDemoStorage($input: DemoStorageInput!) {
    saveDemoStorage(input: $input) { configured endpoint region bucket folder publicBaseUrl accessKeyMasked secretSet }
  }
`;

export const CLEAR_DEMO_STORAGE = gql`
  mutation ClearDemoStorage {
    clearDemoStorage
  }
`;

export const ANSWER_TICKET = gql`
  mutation AnswerTicket($ticketKey: String!, $text: String!, $issue: Int) {
    answerTicket(ticketKey: $ticketKey, text: $text, issue: $issue)
  }
`;

export const SUBMIT_DECISIONS = gql`
  mutation SubmitDecisions($ticketKey: String!, $answers: [IssueAnswerInput!]!, $changes: [DecisionChangeInput!]!, $confirms: [Int!]!) {
    submitDecisions(ticketKey: $ticketKey, answers: $answers, changes: $changes, confirms: $confirms)
  }
`;

export const APPROVE_REVIEW = gql`
  mutation ApproveReview($ticketKey: String!) {
    approveReview(ticketKey: $ticketKey) { name ok detail }
  }
`;

export const REQUEST_DOCTOR_RUN = gql`
  mutation RequestDoctorRun($machine: String!) {
    requestDoctorRun(machine: $machine)
  }
`;

export const SAVE_AGENT_LOOK = gql`
  mutation SaveAgentLook($input: AgentLookInput!) {
    saveAgentLook(input: $input) { slug displayName initials color avatarUrl }
  }
`;

export const PREVIEW_LIBRARY_AGENT = gql`
  mutation PreviewLibraryAgent($input: LibraryAgentInput!, $machine: String) {
    previewLibraryAgent(input: $input, machine: $machine) { diff checks { ok text } }
  }
`;

export const SAVE_LIBRARY_AGENT = gql`
  mutation SaveLibraryAgent($input: LibraryAgentInput!, $machine: String) {
    saveLibraryAgent(input: $input, machine: $machine) { ok diff error }
  }
`;

export const RESOLVE_KIT_CONFLICT = gql`
  mutation ResolveKitConflict($path: String!, $action: String!, $text: String) {
    resolveKitConflict(path: $path, action: $action, text: $text) { ok error }
  }
`;

export const DELETE_LIBRARY_AGENT = gql`
  mutation DeleteLibraryAgent($slug: String!, $machine: String) {
    deleteLibraryAgent(slug: $slug, machine: $machine) { ok diff error }
  }
`;

export const REFRESH_DISCORD = gql`
  mutation RefreshDiscord {
    refreshDiscord { ...DiscordThreadFields }
  }
  ${DISCORD_THREAD_FIELDS}
`;

export const DISMISS_DISCORD_THREAD = gql`
  mutation DismissDiscordThread($id: ID!, $lastActivity: String!) {
    dismissDiscordThread(id: $id, lastActivity: $lastActivity)
  }
`;

export const TEST_DISCORD_READER = gql`
  mutation TestDiscordReader {
    testDiscordReader {
      success
      message
    }
  }
`;

export const ADD_DISCORD_CHANNEL = gql`
  mutation AddDiscordChannel($input: String!, $kind: String!) {
    addDiscordChannel(input: $input, kind: $kind) { ...DiscordThreadFields }
  }
  ${DISCORD_THREAD_FIELDS}
`;

export const UPDATE_DISCORD_CHANNEL = gql`
  mutation UpdateDiscordChannel($id: ID!, $kind: String!, $enabled: Boolean!) {
    updateDiscordChannel(id: $id, kind: $kind, enabled: $enabled) { ...DiscordThreadFields }
  }
  ${DISCORD_THREAD_FIELDS}
`;

export const REMOVE_DISCORD_CHANNEL = gql`
  mutation RemoveDiscordChannel($id: ID!) {
    removeDiscordChannel(id: $id) { ...DiscordThreadFields }
  }
  ${DISCORD_THREAD_FIELDS}
`;

export const REPORT_DOCK_ISSUE = gql`
  mutation ReportDockIssue($title: String!, $happened: String!, $steps: String, $expected: String, $imageLinks: [String!], $page: String!) {
    reportDockIssue(title: $title, happened: $happened, steps: $steps, expected: $expected, imageLinks: $imageLinks, page: $page) {
      number
      url
    }
  }
`;

export const USE_CLAUDE_ACCOUNT = gql`
  mutation UseClaudeAccount($name: String!) {
    useClaudeAccount(name: $name) { ${CLAUDE_ACCOUNTS_FIELDS} }
  }
`;

export const SET_CLAUDE_ROTATION = gql`
  mutation SetClaudeRotation($enabled: Boolean!, $fiveHour: Int!, $sevenDay: Int!, $backToMain: Boolean!) {
    setClaudeRotation(enabled: $enabled, fiveHour: $fiveHour, sevenDay: $sevenDay, backToMain: $backToMain) { ${CLAUDE_ACCOUNTS_FIELDS} }
  }
`;

export const REFRESH_CLAUDE_USAGE = gql`
  mutation RefreshClaudeUsage {
    refreshClaudeUsage { ${CLAUDE_ACCOUNTS_FIELDS} }
  }
`;

export const RUN_QA = gql`
  mutation RunQa($ticketKey: String!) {
    runQa(ticketKey: $ticketKey) { ${QA_LOCAL_FIELDS} }
  }
`;

export const QA_RUN_AGAIN = gql`
  mutation QaRunAgain($ticketKey: String!) {
    qaRunAgain(ticketKey: $ticketKey) { ${QA_LOCAL_FIELDS} }
  }
`;

export const QA_SEND_FIX = gql`
  mutation QaSendFix($ticketKey: String!, $force: Boolean) {
    qaSendFix(ticketKey: $ticketKey, force: $force) { ${QA_LOCAL_FIELDS} }
  }
`;

export const SET_QA_AUTO_RUN = gql`
  mutation SetQaAutoRun($on: Boolean!) {
    setQaAutoRun(on: $on) { ${QA_LOCAL_FIELDS} }
  }
`;

export const LESSON_FIELDS = `
  id targetKind targetName text textId cause count ignored ticketKeys sessionIds status cardKey cardState cardSessionId writtenTo createdAt updatedAt
  sources { id kind ref sessionId messageId ticketKey text cause status createdAt }
`;

export const EDIT_LESSON = gql`
  mutation EditLesson($id: ID!, $text: String!, $textId: String) {
    editLesson(id: $id, text: $text, textId: $textId) { ${LESSON_FIELDS} }
  }
`;

export const RETARGET_LESSON = gql`
  mutation RetargetLesson($id: ID!, $kind: String!, $name: String!) {
    retargetLesson(id: $id, kind: $kind, name: $name) { ${LESSON_FIELDS} }
  }
`;

export const DELETE_LESSON = gql`
  mutation DeleteLesson($id: ID!) {
    deleteLesson(id: $id)
  }
`;

export const APPROVE_LESSON_CODE = gql`
  mutation ApproveLessonCode($id: ID!) {
    approveLessonCode(id: $id) { ${LESSON_FIELDS} }
  }
`;

export const START_DUET = gql`
  mutation StartDuet {
    startDuet { developer state sessionId paused since unseen needsYou promptVersion actionsToday }
  }
`;

export const DUET_DISMISS_DRAFT = gql`
  mutation DuetDismissDraft($id: ID!) {
    duetDismissDraft(id: $id)
  }
`;

export const DUET_SEND_DRAFT = gql`
  mutation DuetSendDraft($id: ID!, $pin: String!) {
    duetSendDraft(id: $id, pin: $pin) { id state result }
  }
`;

export const DUET_UNDO_ACTION = gql`
  mutation DuetUndoAction($id: ID!) {
    duetUndoAction(id: $id) { ok reason }
  }
`;

export const DUET_QA_STOP = gql`
  mutation DuetQaStop($key: String!) {
    duetQaStop(key: $key) { ok reason }
  }
`;

export const DUET_QA_PRIORITIZE = gql`
  mutation DuetQaPrioritize($key: String!) {
    duetQaPrioritize(key: $key) { ok reason }
  }
`;

export const DUET_ADD_POLICY = gql`
  mutation DuetAddPolicy($input: DuetPolicyInput!) {
    duetAddPolicy(input: $input) { id scope text priority expiresAt source enabled seeded informational }
  }
`;

export const DUET_SET_POLICY = gql`
  mutation DuetSetPolicy($id: ID!, $enabled: Boolean!) {
    duetSetPolicy(id: $id, enabled: $enabled) { id scope text priority expiresAt source enabled seeded informational }
  }
`;

export const DUET_OVERRIDE_APPROVALS = gql`
  mutation DuetOverrideApprovals($key: String!, $prNumber: Int!, $reason: String!, $expectedSha: String!, $pin: String!) {
    duetOverrideApprovals(key: $key, prNumber: $prNumber, reason: $reason, expectedSha: $expectedSha, pin: $pin) { ok reason }
  }
`;

export const SET_DUET_PAUSED = gql`
  mutation SetDuetPaused($paused: Boolean!) {
    setDuetPaused(paused: $paused) { developer state sessionId paused since unseen needsYou promptVersion actionsToday }
  }
`;

export const SET_DUET_SETTINGS = gql`
  mutation SetDuetSettings($input: DuetSettingsInput!, $pin: String) {
    setDuetSettings(input: $input, pin: $pin) { model effort pushNotify discordDm discordUserId mergeDocsSync autoRfpAfterProof autoStartAnyway retryBrake flakyQuarantine qaAutoHeal duetMcp fsm reconcile reconcileWeekends reliableEvents turnCap stopOps clearQaLabels qaPriority shellOps limitResume quotaPlanner autoGuess escalation needYouQuota digestHours ownerOverride claimCritic delegationCheck schedule riskRadar workspaceOffAt teamNudge uatLiaison uatLiaisonReply roleSplit plannerModel crossCheck dryRun undo proposeFix retro handsOff }
  }
`;

export const SEND_DUET_MESSAGE = gql`
  mutation SendDuetMessage($text: String!, $replyToId: ID) {
    sendDuetMessage(text: $text, replyToId: $replyToId) { id role level text at resolved unseen table { columns rows } actions { id label primary href done } replyTo { id role text at } }
  }
`;

export const ANSWER_DUET = gql`
  mutation AnswerDuet($messageId: ID!, $actionId: String!) {
    answerDuet(messageId: $messageId, actionId: $actionId) { id role level text at resolved unseen table { columns rows } actions { id label primary href done } }
  }
`;

export const DUET_ACTIVITY = gql`
  mutation DuetActivity($kind: String!) {
    duetActivity(kind: $kind)
  }
`;

export const MARK_DUET_SEEN = gql`
  mutation MarkDuetSeen {
    markDuetSeen
  }
`;

export const MOVE_PLAN_ITEM = gql`
  ${DUET_PLAN_ITEM_FIELDS}
  mutation MovePlanItem($id: ID!, $toIndex: Int!) {
    movePlanItem(id: $id, toIndex: $toIndex) { date workable held changes updatedAt items { ...DuetPlanItemFields } }
  }
`;

export const LOCK_PLAN_ITEM = gql`
  ${DUET_PLAN_ITEM_FIELDS}
  mutation LockPlanItem($id: ID!, $locked: Boolean!) {
    lockPlanItem(id: $id, locked: $locked) { ...DuetPlanItemFields }
  }
`;

export const ADD_PLAN_ITEM = gql`
  ${DUET_PLAN_ITEM_FIELDS}
  mutation AddPlanItem($input: DuetPlanItemInput!) {
    addPlanItem(input: $input) { date workable held changes updatedAt items { ...DuetPlanItemFields } }
  }
`;

export const REMOVE_PLAN_ITEM = gql`
  ${DUET_PLAN_ITEM_FIELDS}
  mutation RemovePlanItem($id: ID!) {
    removePlanItem(id: $id) { date workable held changes updatedAt items { ...DuetPlanItemFields } }
  }
`;

export const SET_PLAN_ITEM_STATE = gql`
  ${DUET_PLAN_ITEM_FIELDS}
  mutation SetPlanItemState($id: ID!, $state: String!) {
    setPlanItemState(id: $id, state: $state) { ...DuetPlanItemFields }
  }
`;

export const SET_CONDUCTOR_LIMITS = gql`
  mutation SetConductorLimits($input: ConductorLimitsInput!) {
    setConductorLimits(input: $input) { heavy qaSandboxes maxLoad minFreeRamGb askBeforeMerge mergeMethod }
  }
`;

export const SET_DUET_DAILY = gql`
  mutation SetDuetDaily($input: DuetDailyInput!) {
    setDuetDaily(input: $input) { enabled startHour workDays showOnHome template }
  }
`;

export const SET_DUET_PERSONA = gql`
  mutation SetDuetPersona($input: DuetPersonaInput!) {
    setDuetPersona(input: $input) { name voice rules }
  }
`;

export const HOLD_DUET_START = gql`
  mutation HoldDuetStart($ticketKey: String!) {
    holdDuetStart(ticketKey: $ticketKey) { ticketKey answer reason dependsOn dependsOnStatus by at }
  }
`;

export const ASK_DUET_START_AGAIN = gql`
  mutation AskDuetStartAgain($ticketKey: String!) {
    askDuetStartAgain(ticketKey: $ticketKey) { ticketKey answer reason dependsOn dependsOnStatus by at }
  }
`;
