import { gql } from 'graphql-tag';

export const typeDefs = gql`
  "One finding of the writing standard (W1 to W9). block keeps a ticket out of Jira unless it is let in with a flag; warn is a note."
  type LintFinding {
    rule: String!
    "summary, userStory, problem, ac, reference, openToConfirm, description or sp"
    field: String!
    "1-based AC line, or null for the whole field"
    line: Int
    "block or warn"
    level: String!
    text: String!
    fix: String!
  }

  "The writing standard checked on a ticket; ok is true when no finding blocks."
  type TicketLint {
    ok: Boolean!
    findings: [LintFinding!]!
  }

  "Why a ticket below the writing standard is let in: 5 to 300 characters. The ticket gets the WRITING-FLAG label."
  input WritingFlagInput {
    reason: String!
  }

  type KamusRow {
    written: String!
    spoken: String!
  }

  "One ## title of the pronunciation list with its table; a file without sections is one section with an empty title."
  type KamusSection {
    title: String!
    rows: [KamusRow!]!
  }

  "kamus-pengucapan.md at the blackboard root, parsed the way the demo-video skill reads it."
  type Kamus {
    exists: Boolean!
    intro: String!
    sections: [KamusSection!]!
  }

  input KamusRowInput {
    written: String!
    spoken: String!
  }

  input KamusSectionInput {
    title: String!
    rows: [KamusRowInput!]!
  }

  type Ticket {
    key: ID!
    title: String!
    description: String
    """The Jira Acceptance Criteria field as text, one line per item."""
    acceptanceCriteria: String
    userStory: String
    problemDefinition: String
    figmaUrl: String
    """The Jira Reference field: what the ticket only mentions about other tickets."""
    reference: String
    """The Jira Open to confirm field; empty when nothing is left to confirm."""
    openToConfirm: String
    developerContext: String
    """Tickets this one is blocked by (Blocks links)."""
    blockedBy: [String!]!
    """FE tickets that test this BE ticket (Test links, "is tested by"): QA follows their result."""
    testedThrough: [String!]!
    status: String!
    assignee: String
    url: String!
    projectKey: String
    projectName: String
    sprintName: String
    sprintState: String
    storyPoints: Float
    labels: [String!]!
    """Work order for the cron: the number set in DOCK, else the ticket's "#N" Jira label."""
    workOrder: Int
    """"dock" when the number was set in DOCK, "label" when it comes from a Jira label."""
    workOrderSource: String
    """True when the owner works the ticket by hand: the cron never takes or resumes it."""
    workManual: Boolean!
    "The writing standard on the ticket as Jira holds it."
    lint: TicketLint!
    pullRequests: [PullRequest!]
    demoLink: DemoLink
    orchestration: Orchestration
  }

  type TicketGroup {
    status: String!
    tickets: [Ticket!]!
  }

  type TicketRelationGroup {
    primaryKey: String!
    dependsOnKey: String
    ticketKeys: [String!]!
    tickets: [Ticket!]!
  }

  type CommitInfo {
    sha: String!
    author: String
    message: String!
    date: String
    url: String
  }

  type FileInfo {
    filename: String!
    status: String
    additions: Int
    deletions: Int
    changes: Int
    blobUrl: String
  }

  type TicketPullRequests {
    key: String!
    labels: [String!]!
    pullRequests: [PullRequest!]!
  }

  type PullRequest {
    id: ID!
    title: String!
    url: String!
    status: String!
    repo: String!
    type: String!
    owner: String!
    pullNumber: Int!
    """False when GitHub reports a merge conflict; null while GitHub is still computing or for a closed PR."""
    mergeable: Boolean
    baseBranch: String
    headBranch: String
    commitsCount: Int
    commits: [CommitInfo!]
    changedFilesCount: Int
    files: [FileInfo!]
  }

  type ConflictDetail {
    hasConflict: Boolean!
    message: String
  }

  type DemoLink {
    url: String!
    updatedAt: String!
  }

  type QuickLink {
    id: ID!
    title: String!
    url: String!
    color: String!
    position: Int!
  }

  type CalendarEvent {
    id: ID!
    title: String!
    start: String!
    end: String
    allDay: Boolean!
    location: String
    url: String
    calendarId: String
  }

  type MonitorTarget {
    id: ID!
    name: String!
    url: String!
    expectedStatus: Int!
    timeoutMs: Int!
    lastStatus: String
    lastStatusCode: Int
    lastLatencyMs: Int
    lastCheckedAt: String
    lastError: String
  }

  type DockerContainer {
    id: ID!
    name: String!
    project: String
    image: String!
    command: String
    state: String!
    status: String!
    ports: [String!]!
    createdAt: String!
    uptime: String!
    cpuPercent: Float
    memoryUsageBytes: Float
    memoryLimitBytes: Float
    memoryPercent: Float
  }

  type DockerRuntime {
    available: Boolean!
    engineVersion: String
    serverName: String
    total: Int!
    running: Int!
    stopped: Int!
    images: Int!
    containers: [DockerContainer!]!
    refreshedAt: String!
    error: String
  }

  type Settings {
    jiraUrl: String
    jiraEmail: String
    jiraProjectKeys: String
    githubRepos: String
    googleClientId: String
    googleCalendarId: String
    hasJiraApiToken: Boolean!
    hasGithubToken: Boolean!
    hasDiscordWebhookUrl: Boolean!
    discordMessageTemplate: String!
    "Whether DOCK tags the reviewers in the thread right after a pull request post."
    prTagEnabled: Boolean!
    "The reviewer tag message; {{role}} is the role, {{slots}} is -1 or -2 from the Jira issue types."
    prTagTemplate: String!
    "The Discord role the reviewer tag pings."
    prTagRole: String!
    "Whether DOCK puts the reviewer count, priority and name tags on the forum post it opens."
    forumTagsEnabled: Boolean!
    "Whether DOCK adds the done tag to the forum post after it merges the pull request."
    forumDoneTagEnabled: Boolean!
    hasDiscordBotToken: Boolean!
    "True when the bot token comes from the workspace template, not from these settings."
    discordManagedToken: Boolean!
    "The server id the workspace's team file gives, when these settings have none."
    discordManagedGuild: String
    "How many forums the workspace's team file brings."
    discordTeamChannels: Int!
    discordGuildId: String
    discordUserId: String
    autoReviewOnIt: Boolean!
    autoLgtm: Boolean!
    "Post the auto review verdict to the pr-review thread through the owner webhook."
    autoReviewPostDiscord: Boolean!
    "Minutes a review post waits, with Cancel and Edit, before it goes out."
    reviewPostDelayMinutes: Int!
    "Review a new head again without a DOCK-FIX once the last commit is Re-review wait old; off means only a DOCK-FIX for that head starts the next round."
    reviewReReviewOnCommit: Boolean!
    "Minutes after the last commit before a new head is reviewed again without a DOCK-FIX."
    reviewReReviewWaitMinutes: Int!
    "Review rounds an on it allows before the arena closes."
    reviewMaxRounds: Int!
    "DOCK starts a review when the owner's on it in a pr-review thread has no result after the set hours."
    reviewOnItRetrigger: Boolean!
    "Hours an on it waits for a result before DOCK starts the review itself."
    reviewOnItRetriggerHours: Int!
    "Remind the reviewers of the owner's own pull request thread when the owner's DOCK wrote last and nobody answered for the set hours."
    reviewReminder: Boolean!
    "Hours the owner's last post in a pull request thread waits for a reviewer before DOCK reminds them."
    reviewReminderHours: Int!
    reviewFindingsToTask: Boolean!
    "Post the DOCK-FIX reply to the thread after a round is fixed or every finding was not valid."
    reviewFindingsAutoReply: Boolean!
    "skill, template or personality: how the review post is written."
    reviewPostFormat: String!
    reviewPostSkill: String!
    reviewPostTemplate: String!
    "builtin, skill, template or personality: how the reply after a fix is written."
    reviewReplyFormat: String!
    reviewReplySkill: String!
    reviewReplyTemplate: String!
    reviewPostPersonality: String!
    reviewReplyPersonality: String!
    "JSON list of the guild personalities, name and description; only the Guild Master changes it."
    reviewPersonalities: String!
    "Small fixes go through sous-light-runner instead of the full pipeline."
    lightRunnerOn: Boolean!
    lightForFindings: Boolean!
    lightForParty: Boolean!
    lightForRetro: Boolean!
    "Production lines and files a light job may change; tests are not counted."
    lightMaxLines: Int!
    lightMaxFiles: Int!
    "sonnet or haiku."
    lightWorkerModel: String!
    lightBrowserCheck: Boolean!
    lightBlastCheck: Boolean!
    "How many times the blast check sends the work back."
    lightBlastLoops: Int!
    "push (to the pull request branch) or draft (a draft pull request)."
    lightPublish: String!
    "A merge conflict with the base branch goes to the light runner."
    lightForConflicts: Boolean!
    hasGoogleClientSecret: Boolean!
    googleCalendarConnected: Boolean!
    googleCalendarError: String
    serviceHealthRefreshSeconds: Int!
    hasMasterPin: Boolean
    chatDefaultModel: String
    chatDefaultEffort: String
    chatDefaultMode: String
    chatRtk: String!
    chatCaveman: String!
    """How many chat turns a bridge runs at once; null leaves it to the bridge's own file."""
    chatParallelTurns: String
    """Where an answer to an I-n or D-n goes: new (a new session) or last (the ticket's last Task session)."""
    ownerReplySession: String!
    """Where demo videos go: s3, local or none. An install that never chose gets s3 when the demo storage is set, else none."""
    storagePlugin: String!
    """Narration of demo videos: elevenlabs or none. An install that never chose gets elevenlabs when it has keys, else none."""
    voicePlugin: String!
    """The folder the local storage plugin copies demo videos to."""
    storageLocalDir: String!
    """JSON: the volume and, per event, whether it notifies and with which bundled sound."""
    notificationPrefs: String!
    """Confluence page id the sprint contract page of Planning goes under; null skips the page."""
    planningConfluenceParent: String
    """The planner (Jira display name or account id): only that DOCK edits and publishes the draft; null lets every DOCK plan."""
    planningPlanner: String
  }

  type DiscordAttachment {
    name: String!
    size: Int!
    type: String
    """A CDN link that works for at least the next hour."""
    url: String!
    width: Int
    height: Int
  }

  """A user or, with role, a server role named in a message."""
  type DiscordMention {
    id: ID!
    name: String!
    me: Boolean!
    role: Boolean!
  }

  type DiscordMessage {
    id: ID!
    author: String!
    avatar: String!
    mine: Boolean!
    at: String!
    text: String!
    mentions: [DiscordMention!]!
    attachments: [DiscordAttachment!]!
  }

  type DiscordClaim {
    author: String!
    mine: Boolean!
    at: String!
  }

  type DiscordThreadTicket {
    key: String!
    status: String
    assignee: String
    """The ticket's Jira sprint; null when it is in none."""
    sprint: String
    sprintActive: Boolean!
  }

  """A Discord channel the owner follows, or one thread followed on its own. kind is bug, uat, pr or follow."""
  type DiscordChannel {
    id: ID!
    """Null until the bot has read it."""
    name: String
    kind: String!
    thread: Boolean!
    enabled: Boolean!
    """Brought by the workspace's team file: it can be switched off, not removed."""
    team: Boolean!
  }

  """A thread of a followed channel, as the Discord reader sorted it."""
  type DiscordThread {
    id: ID!
    channelId: ID!
    channel: String!
    kind: String!
    title: String!
    url: String!
    state: String!
    why: String!
    needsYou: Boolean!
    """Needs the owner but has been quiet for three days."""
    older: Boolean!
    dismissed: Boolean!
    createdBy: String
    """The avatar of whoever opened the thread."""
    createdByAvatar: String
    createdAt: String!
    lastActivity: String!
    messageCount: Int!
    tags: [String!]!
    """Reviewers a pull request asks for, from "-1" or "-2" in its first message or tags; two otherwise."""
    slots: Int!
    tickets: [DiscordThreadTicket!]!
    prs: [String!]!
    claim: DiscordClaim
    """Everyone who said on it; in a PR thread the author of the pull request is left out."""
    onIt: [String!]!
    """The Jira Pass labels of the thread's tickets, such as alvinPass."""
    passes: [String!]!
    """Why the auto review did not start for this pull request thread."""
    autoReviewSkip: String
    """The owner said on it and the thread's ticket has no owner Pass label yet."""
    reviewing: Boolean!
    claimerRepliedAt: String
    mentionedAt: String
    repliedAt: String
    messages: [DiscordMessage!]!
  }

  """A file of a pull request; a binary or very large one has no patch and is tooLarge."""
  type PullChangeFile {
    path: String!
    previousPath: String
    status: String!
    additions: Int!
    deletions: Int!
    """Null when GitHub sent none, or past the size guard; pullFilePatch loads it then."""
    patch: String
    tooLarge: Boolean!
  }

  """One pull request of a ticket on the Changes page."""
  type PullChanges {
    url: String!
    owner: String!
    repo: String!
    number: Int!
    """The repository, or repository#number when the ticket has two pull requests in one repository."""
    tab: String!
    title: String!
    state: String!
    author: String
    headRef: String!
    baseRef: String!
    headSha: String!
    """When the head commit was made; read with the files."""
    headDate: String
    additions: Int!
    deletions: Int!
    changedFiles: Int!
    """Null for the tabs not asked for."""
    files: [PullChangeFile!]
    """Some files came without their patch because the pull request is big."""
    partial: Boolean!
    """GitHub could not be asked, so this is the last answer DOCK kept."""
    stale: Boolean!
    retryAt: String
    """GITHUB_NOT_CONNECTED, NO_ACCESS, NOT_FOUND, RATE_LIMITED or UNAVAILABLE."""
    error: String
  }

  type ChangesFinding {
    at: String!
    severity: String!
    text: String!
    resolvedAt: String
    resolvedWhy: String
  }

  """The newest review run of the ticket."""
  type ChangesReview {
    runKey: String!
    verdict: String
    roundsUsed: Int
    roundsMax: Int
    updatedAt: String!
    findings: [ChangesFinding!]!
  }

  type TicketChanges {
    ticketKey: String!
    title: String
    pulls: [PullChanges!]!
    review: ChangesReview
    error: String
  }

  type DiscordThreads {
    configured: Boolean!
    """The owner's Discord user id is set, so threads that are theirs can be told apart."""
    ownerSet: Boolean!
    """The Gateway is connected, so Discord pushes changes as they happen."""
    live: Boolean!
    syncedAt: String
    error: String
    channels: [DiscordChannel!]!
    rows: [DiscordThread!]!
  }

  """One pull request thread on the PR Review page, in one plain sentence."""
  type PrReviewRow {
    id: ID!
    ticket: String
    title: String!
    author: String
    initials: String!
    sentence: String!
    waitingSince: String!
    """Waiting more than a day."""
    overdue: Boolean!
    """Distinct GitHub reviewers who approved every open pull request of the thread."""
    approvals: Int!
    """The -1 or -2 the thread asked; one for a [UAT Fix], [HOTFIX] or Bug, else two."""
    required: Int!
    link: String!
    """Open PR or Thread."""
    linkLabel: String!
  }

  """The #pull-request threads with the GitHub reviews DOCK keeps, each section longest wait first."""
  type PrReview {
    configured: Boolean!
    syncedAt: String
    """When the GitHub reviews were read; null before the first read."""
    githubAt: String
    githubLogin: String
    error: String
    waitingOnYou: [PrReviewRow!]!
    yoursWaiting: [PrReviewRow!]!
    yoursComments: [PrReviewRow!]!
  }

  type ValidationResult {
    success: Boolean!
    message: String!
  }

  type AuthStatus {
    authenticated: Boolean!
    hasMasterPin: Boolean!
  }

  """The GitHub quota of the Settings token as the last response said; null fields when nothing is known."""
  type GitHubQuota {
    """GitHub said the quota is used up: requests wait for resetAt and data comes from the cache."""
    limited: Boolean!
    remaining: Int
    resetAt: String
  }

  type NeedsAttentionItem {
    id: ID!
    type: String!
    message: String!
    ticketKey: String
    prUrl: String
    owner: String
    repo: String
    pullNumber: Int
  }

  type OrchestrationAc {
    n: Int!
    state: String!
    text: String!
    evidence: String
  }

  type OrchestrationEvent {
    id: ID!
    kind: String!
    detail: String
    at: String!
  }

  type TimelineGate {
    id: ID!
    stageIndex: Int!
    text: String!
    state: String!
    at: String!
  }

  type TimelineAgent {
    id: ID!
    parentId: ID
    name: String!
    detail: String
    state: String!
    tool: String
    tools: Int!
    since: String
    until: String
  }

  """One stop of the rail in one round: when the run was there, and who worked on it."""
  type TimelineVisit {
    stageIndex: Int!
    round: Int!
    from: String
    to: String
    agents: [TimelineAgent!]!
  }

  type TimelineBucket {
    n: Int!
    gate: Boolean!
  }

  type TimelineLogEntry {
    at: String!
    kind: String!
    head: String!
    text: String!
  }

  type OrchestrationTimeline {
    stageIndex: Int!
    round: Int!
    loopFrom: Int
    loopTo: Int
    """The run stopped at GATE 1 (a manual run), so the rail starts with a Gate stop."""
    hasGate: Boolean!
    gates: [TimelineGate!]!
    agents: [TimelineAgent!]!
    visits: [TimelineVisit!]!
    buckets: [TimelineBucket!]!
    totalTools: Int!
    log: [TimelineLogEntry!]!
  }

  type OrchestrationPullRequest {
    url: String!
    number: Int!
    repo: String!
    status: String!
    reviewDecision: String
    checks: String
  }

  type OrchestrationDecision {
    n: Int
    at: String!
    text: String!
    status: String
    by: String
    issue: Int
    cancelNote: String
    """What choosing this decision changes, as sous wrote it."""
    effect: String
    """The options sous did not build, each with what it would change instead."""
    alts: [OrchestrationDecisionAlt!]!
    replaces: Int
    supersededBy: Int
    """The agent that decided, as the kit names it: sous-ticket-runner, sous-reviewer, owner, ..."""
    author: String
    """What was unclear when the agent decided."""
    question: String
    """Options the agent weighed and dropped, each with why."""
    rejected: [OrchestrationDecisionRejected!]!
    """The decision in Indonesian for the owner, when the ledger has it; sous still reads text."""
    textId: String
    """Each alternative's label in Indonesian, in the order of alts; null where there is none."""
    optionsId: [String]
  }

  type ThinkingOption {
    label: String!
    why: String
    chosen: Boolean!
  }

  """One row of a run's Thinking column and log: what an agent asked, decided or did, or an event around it."""
  type ThinkingRow {
    id: String!
    at: String!
    stageIndex: Int!
    round: Int!
    """The agent or worker the row belongs to: lead, sous-ticket-runner, sous-video, DOCK, owner, ..."""
    agent: String!
    """ask, decide, did or event."""
    kind: String!
    """thinking, owner, agent, git or stage: what the log filters on."""
    topic: String!
    text: String!
    answer: String
    options: [ThinkingOption!]!
    """Something went wrong here, in words: "while sous was still working", "failed"."""
    flag: String
  }

  type RetroNumbers {
    tickets: Int!
    medianHours: Float
    fixRounds: Float!
    replans: Float!
    ownerIssues: Int!
    medianOwnerWaitHours: Float
    ownerWaitHours: Float!
    reviews: Int!
    requestChanges: Int!
    blockedWaits: Int!
    mergeConflicts: Int!
    stackedRebases: Int!
  }

  type SprintPlanEdge {
    id: ID!
    ticketKey: String!
    dependsOnKey: String!
    dependsOnTitle: String
    dependsOnAssignee: String
    """Jira status of the ticket it waits for, null when unknown."""
    dependsOnStatus: String
    """jira or inferred."""
    source: String!
    reason: String
    """pending, accepted or rejected."""
    state: String!
  }

  type SprintPlanTicket {
    key: String!
    title: String!
    status: String!
    position: Int!
    "The work order number: the owner's, else the Jira #N label; null when the ticket number decides."
    order: Int
    "owner, jira or null."
    orderSource: String
    "Its place in the Plan agent's suggested order; null when the suggestion leaves it out."
    suggestedPosition: Int
    """A pending inferred dependency holds this ticket."""
    held: Boolean!
    edges: [SprintPlanEdge!]!
  }

  "One ticket of the order DOCK suggests from the Jira order and the dependencies."
  type SprintPlanSuggestion {
    key: String!
    title: String!
    "The Jira #N label, null without one."
    jiraOrder: Int
    "The W of the sprint-S-wave-W label, null without one."
    wave: Int
    "Its place in the Jira order (#N, then wave, then ticket number)."
    jiraPosition: Int!
    "Tickets, the owner's and teammates', that wait on it."
    waitedOn: Int!
    "It waits on a teammate's ticket still in To Do."
    atRisk: Boolean!
    "Why it moved against the Jira order, null when it did not."
    reason: String
  }

  "Two tickets the Plan agent found touching the same file or component: merge-conflict risk, never a wait."
  type SprintPlanFileEdge {
    ticketKey: String!
    dependsOnKey: String!
    dependsOnTitle: String
    "Names the shared file."
    reason: String
  }

  """The active sprint's dependency map and work order. Status is idle, mapping or failed."""
  type SprintPlan {
    sprint: String!
    status: String!
    error: String
    sessionId: String
    mappedAt: String
    groups: [[String!]!]!
    "The keys of suggestion, in order; it changes nothing until the owner uses it."
    suggestedOrder: [String!]!
    "The order DOCK suggests once Map dependencies has run: Jira order, then dependencies, hubs and at-risk tickets."
    suggestion: [SprintPlanSuggestion!]!
    fileEdges: [SprintPlanFileEdge!]!
    tickets: [SprintPlanTicket!]!
  }

  """An active or future sprint of the board that Planning can load."""
  type PlanningSprint {
    id: Int!
    name: String!
    """active or future."""
    state: String!
    startDate: String
    endDate: String
  }

  type SprintDraftDecision {
    """dependency, reference or move for an AC line (older wait reads as dependency, drop as reference); accept or fix for a QA prediction; approve for test cases."""
    action: String!
    note: String
    by: String
    at: String!
  }

  """The QA bot's triage of a ticket's draft AC: LOLOS, ESCALATED, REVISION-RISK or FOLLOWS_FE."""
  type QaPrediction {
    prediction: String!
    reasons: [String!]!
    fix: String
    """With FOLLOWS_FE: the FE ticket whose QA result this BE ticket takes."""
    followsFe: String
  }

  """The Scout line of a ticket: what sous-explorer measured, and whether the change runs light or full."""
  type SprintDraftScout {
    line: String!
    mode: String!
    files: Int!
    repos: String!
    contractChange: Boolean!
    at: String!
  }

  """A draft ticket on its developer's lane. Days count working days from the sprint start; end past sprintDays is backlog."""
  type SprintDraftTicket {
    key: String!
    summary: String!
    dev: String
    """The assignee Jira held at load or last publish."""
    jiraDev: String
    sp: Float
    "SP still to do by status once the sprint is under way; null before day 1 or on a published plan."
    left: Float
    wave: Int!
    """True when the planner set the wave; false when it comes from the dependencies."""
    waveSet: Boolean!
    status: String!
    ac: [String!]!
    dependsOn: [String!]!
    start: Float!
    dur: Float!
    end: Float!
    inSprint: Boolean!
    """Suggested parts in SP for a ticket of 5 SP or more."""
    split: [Float!]
    prediction: QaPrediction
    qaDecision: SprintDraftDecision
    epic: String
    frames: [String!]!
    storyboard: SprintDraftStoryboardFlag
    tcs: [SprintDraftTc!]!
    "The Scout line from the ticket's materials/contract.md; null until a scout ran."
    scout: SprintDraftScout
    "A scout session for the ticket is still running."
    scoutRunning: Boolean!
    "QA approved the test cases as they are now (decision tc|KEY approve)."
    tcApproved: Boolean!
    "The writing standard on the fields the draft holds: summary, AC, SP and Blocks links."
    lint: TicketLint!
    "The hash of the AC lines; a ticket summary is written for one hash."
    acHash: String!
    "A frame of the ticket changed in the storyboard after the test cases were written."
    tcStale: Boolean!
    "Publish posts the test cases: they differ from the last comment."
    tcPending: Boolean!
    "GitHub merge state of the ticket's pull requests: merged | open | none | unknown"
    merge: String!
    "Pull requests found for the ticket, as owner/repo#number · merged|open|closed"
    pulls: [String!]!
    "Jira already says past merge while a pull request is still open"
    jiraAhead: Boolean!
    "Past merge: drawn on the plan only; the schedule, AC check, QA and publish use the other tickets"
    merged: Boolean!
    "Carried over from an earlier sprint and not past merge yet: first on its owner's lane"
    carried: Boolean!
    "The number of the ticket's #N label in Jira, its place in the owner's plan; null without one"
    rank: Int
    "Where the plan puts the ticket: by rank on its owner's lane, back to back from day 1, at its full SP"
    planStart: Float!
    planDur: Float!
  }

  "An assignee of the sprint, also when every card of theirs is merged. end is the working day their lane ends; null when nothing is open."
  type SprintDeveloper {
    name: String!
    merged: Int!
    open: Int!
    sp: Float!
    leftSp: Float!
    end: Int
  }

  "Cards to hand from the lane ending last to the lane free earliest, moved together along their Blocks chain."
  type SprintMoveSuggestion {
    keys: [String!]!
    from: String!
    to: String!
    sp: Float!
    forecastBefore: Int!
    forecastAfter: Int!
    improves: Boolean!
  }

  """An AC line that names another ticket. kind is after-it (that ticket lands later), lands-first or outside-plan."""
  type SprintDraftFinding {
    id: ID!
    key: String!
    line: Int!
    text: String!
    refKey: String!
    kind: String!
    refEnd: Float
    ownEnd: Float
    decision: SprintDraftDecision
    """The ticket already has an "is blocked by" link to refKey: the line is a dependency."""
    linked: Boolean!
  }

  """A sprint being planned. blockers (finding or qa|KEY ids) are shown before publish; they never hold it."""
  type SprintDraft {
    "Tickets that joined the sprint in Jira after the last load; the hourly refresh added them to the draft."
    addedSince: [String!]!
    sprint: String!
    sprintId: Int!
    """draft or published."""
    status: String!
    sprintDays: Int!
    startDate: String
    spPerDay: Float!
    createdBy: String
    loadedAt: String!
    publishedAt: String
    """Why there is no QA prediction, null when the QA bot answered."""
    qaReason: String
    devs: [String!]!
    tickets: [SprintDraftTicket!]!
    findings: [SprintDraftFinding!]!
    storyboards: [SprintStoryboard!]!
    questions: [SprintDraftQuestion!]!
    blockers: [String!]!
    canPublish: Boolean!
    """Tickets already past merge (UAT CHECK and later): out of the schedule and the AC check."""
    landed: Int!
    "Tickets carried over from an earlier sprint that are past merge: left out of the draft entirely."
    carriedPast: Int!
    "Today's working day on the plan's axis, 1-based; null before day 1."
    today: Int
    developers: [SprintDeveloper!]!
    "github when merge state came from GitHub, jira when GitHub could not be read"
    mergeSource: String!
    moves: [SprintMoveSuggestion!]!
    "The planner's written scope cut, decision scope|cut; null while none is written."
    scopeCut: SprintDraftDecision
    "The weeks the split page gives and the tickets that sit elsewhere; null when no split page is set."
    split: SprintDraftSplit
    "Tickets the planner drafts for the sprint; Publish creates them in Jira."
    newTickets: [SprintDraftNewTicket!]!
    "Changes to tickets that exist in Jira: pending first, then applied, newest first; discarded ones left out."
    revisions: [SprintDraftRevision!]!
  }

  "One field a revision changes: Jira's value when the revision was written and the value Apply writes, as lines."
  type SprintDraftRevisionField {
    "summary, type, userStory, problem, ac, reference or openToConfirm"
    name: String!
    label: String!
    before: [String!]!
    after: [String!]!
  }

  "A change the planning agent proposes to a ticket that exists in Jira; the planner applies it to Jira."
  type SprintDraftRevision {
    key: ID!
    "The current Jira summary"
    summary: String!
    "pending, applied or discarded"
    status: String!
    "The agent's one-line reason"
    note: String
    "chat or manual"
    source: String!
    "Only the fields the revision changes"
    fields: [SprintDraftRevisionField!]!
    "The key is a ticket of this draft"
    inSprint: Boolean!
    "The last Apply failure or refusal, null otherwise"
    error: String
    createdAt: String!
    appliedAt: String
    "The writing standard on the values the revision writes"
    lint: TicketLint!
    "Why it was applied with a WRITING-FLAG despite a block finding"
    flagReason: String
  }

  input SprintDraftRevisionInput {
    summary: String
    type: String
    userStory: String
    problem: String
    ac: [String!]
    reference: String
    openToConfirm: String
    note: String
    source: String
  }

  "A ticket the planner drafts for the sprint. Publish creates it in Jira with the label dock-plan."
  type SprintDraftNewTicket {
    "NEW-1, NEW-2 … assigned by the server, per sprint, never reused"
    id: ID!
    summary: String!
    "Task, Story or Bug"
    type: String!
    "An existing epic key, or null"
    epic: String
    "The developer's display name as in SprintDraft.devs, or null"
    dev: String
    sp: Float
    "Highest, High, Medium, Low or Lowest; null is Medium"
    priority: String
    userStory: String!
    problem: String!
    ac: [String!]!
    reference: String
    "Where the ticket came from: sheet row 2, chat, manual"
    source: String!
    "The Jira key once Publish created it"
    createdKey: String
    "The last Publish failure for this ticket, null otherwise"
    error: String
    "The writing standard on the ticket as drafted"
    lint: TicketLint!
    "Why it was created with a WRITING-FLAG despite a block finding"
    flagReason: String
  }

  input SprintDraftNewTicketInput {
    summary: String
    type: String
    epic: String
    dev: String
    sp: Float
    priority: String
    userStory: String
    problem: String
    ac: [String!]
    reference: String
    source: String
  }

  "A ticket whose wave differs from the week on the split page."
  type SprintSplitDiff {
    key: String!
    draftWeek: Int!
    splitWeek: Int!
    note: String
  }

  "The Confluence split page as the last Load from Jira read it; error says why it gave no weeks."
  type SprintDraftSplit {
    page: String!
    version: Int
    readAt: String!
    error: String
    rows: Int!
    diffs: [SprintSplitDiff!]!
    kept: Int!
  }

  """What Publish would write to one ticket. refused says why the ticket is skipped."""
  type SprintDraftChange {
    key: String!
    assigneeFrom: String
    assigneeTo: String
    acRemoved: [String!]!
    acAdded: [String!]!
    """Lines Publish appends to the Reference field."""
    referenceAdded: [String!]!
    """Tickets Publish links as blocking this one."""
    blockedBy: [String!]!
    """The [BE] tickets of those Blocks links that this [FE] ticket gets a Test link to (this ticket tests them)."""
    testsFor: [String!]!
    """Why an [FE] and [BE] pair gets no Test link, such as Jira having no Test link type."""
    pairWarning: String
    refused: String
    "Set, with key the NEW-n id, when Publish would create this ticket."
    create: SprintDraftNewTicket
  }

  """The planning agent's summary of a ticket, in Indonesian. Never written to Jira."""
  type TicketSummary {
    key: String!
    acHash: String!
    made: String!
    checked: String!
    notHere: String!
    waitsOn: [String!]!
    before: String!
    after: String!
    line: String!
    testData: String
    ui: Boolean!
    """One Indonesian line per AC line."""
    acId: [String!]!
    titleId: String
    writtenAt: String!
    """Written for the AC the sprint draft holds now."""
    current: Boolean!
    """When the AC field last changed in Jira; only on ticketSummary."""
    acChangedAt: String
  }

  type TicketRefDecision {
    refKey: String!
    """dependency, reference or move."""
    action: String!
  }

  type SprintSources {
    contract: String!
    storyboard: String!
    figma: String!
    notes: String!
    links: [SprintLink!]!
  }

  type SprintLink {
    kind: String!
    label: String!
    url: String!
  }

  type SprintSourcesPreview {
    promptLines: [String!]!
    guide: String!
  }

  type TicketReadinessTicket {
    key: String!
    """The newest sprint draft holding the ticket."""
    sprint: String
    summary: TicketSummary
    tcApproved: Boolean!
    "The QA bot's prediction of the ticket in the newest draft: LOLOS, ESCALATED or REVISION-RISK; null before it ran."
    prediction: String
    decisions: [TicketRefDecision!]!
    "The Figma link kept in the sprint's sources on Planning; null when none."
    sprintFigma: String
  }

  type TicketStatus {
    key: String!
    status: String!
  }

  type TicketReadinessFacts {
    tickets: [TicketReadinessTicket!]!
    statuses: [TicketStatus!]!
  }

  type TicketGradeItem {
    """title, story, ac, ux or reference."""
    id: String!
    ok: Boolean!
    text: String!
  }

  type TicketGradeLine {
    n: Int!
    text: String!
    fits: Boolean!
    reason: String
  }

  type TicketGradeRelevance {
    """False when Claude could not be asked: the AC lines were not checked and nothing is held for them."""
    checked: Boolean!
    lines: [TicketGradeLine!]!
  }

  type TicketGrade {
    key: String!
    """Ready, else Needs fixes."""
    ready: Boolean!
    items: [TicketGradeItem!]!
    relevance: TicketGradeRelevance!
    gradedAt: String!
    """The owner lifted the cron hold for this ticket."""
    startAnyway: Boolean!
    """The cron does not start the ticket: Needs fixes without Start anyway."""
    held: Boolean!
  }

  """The outcome of Publish for one ticket: updated, refused or failed."""
  type SprintDriftDecision {
    "move, not-tested, wait or needs-po"
    action: String!
    "moved, move-pending, not-tested, wait or needs-po"
    state: String!
    note: String
    by: String
    at: String!
  }

  "An AC line of one of the owner's tickets, in the published plan, that needs a ticket which has not landed."
  type SprintDriftRow {
    id: ID!
    key: String!
    line: Int!
    text: String!
    refKey: String!
    refStatus: String
    refDev: String
    refEnd: Float
    ownEnd: Float
    "after-it, slipped (the ticket it needs is past its planned day) or outside-plan"
    reason: String!
    "held until the owner makes a call"
    state: String!
    decision: SprintDriftDecision
  }

  "An AC line a teammate offers to one of the owner's tickets (label ac-move-pending, comment QONFLO-AC-MOVE v1)."
  type AcIn {
    id: ID!
    from: String!
    to: String!
    line: Int!
    text: String!
    by: String
    at: String!
  }

  type SprintDriftStoryboard {
    key: String!
    version: Int!
    frames: [String!]!
    held: Boolean!
    checked: Boolean!
  }

  type SprintDrift {
    sprint: String!
    publishedAt: String
    "The working day of the sprint today, 1-based."
    today: Int
    rows: [SprintDriftRow!]!
    "The owner's tickets naming a storyboard frame that changed in the newest version: their AC needs a check."
    storyboard: [SprintDriftStoryboard!]!
  }

  "A ticket naming a frame (F<n>.<m>) that changed in the newest storyboard version."
  type SprintDraftStoryboardFlag {
    version: Int!
    frames: [String!]!
    "Work has not started, so the ticket waits for the check."
    held: Boolean!
    checked: SprintDraftDecision
  }

  "A draft test case; Publish posts a ticket's set as a QONFLO-TC v1 comment the QA bot reads."
  type SprintDraftTc {
    id: String!
    "The AC line it checks, 1-based."
    ac: Int!
    title: String!
    steps: [String!]!
    expected: String!
  }

  "An HTML visual the planning agent made; stale when the draft changed after it was made."
  type SprintDraftVisual {
    id: ID!
    title: String!
    createdAt: String!
    saved: Boolean!
    stale: Boolean!
    "Where the sandboxed frame loads it from, relative to the DOCK API."
    url: String!
    sessionId: String
  }

  input SprintDraftTcInput {
    id: String!
    ac: Int!
    title: String!
    steps: [String!]!
    expected: String!
  }

  "A question the planning chat raised; the planner answers it in the chat."
  type SprintDraftQuestion {
    id: ID!
    text: String!
    key: String
    askedAt: String!
    answered: Boolean!
    answeredBy: String
    answeredAt: String
    "The planner's answer: a draft decision, a Jira comment on the ticket and a contract decision on publish."
    answer: String
    "Quick replies the planning agent offered."
    options: [String!]!
  }

  "One of this developer's To Do tickets of the published plan, in work order."
  type SprintPlanOrderItem {
    key: String!
    summary: String!
    status: String!
    sp: Float
    order: Int
  }

  "A sprint plan as every DOCK reads it from Jira's plan-published-rN labels."
  type SprintPlanSignal {
    sprint: String!
    sprintId: Int!
    sprintState: String!
    activeSince: String
    "draft, published or running"
    stage: String!
    revision: Int
    publishedBy: String
    publishedAt: String
    planner: String
    me: String
    isPlanner: Boolean!
    draftLoadedAt: String
    draftStatus: String
    "Sprint tickets without a plan label: they joined after the last publish."
    joined: [String!]!
    "Plan tickets whose AC changed in Jira after the revision went out."
    acChanged: [String!]!
    waitForPublish: Boolean!
    planAfterPublish: Boolean!
    myOrder: [SprintPlanOrderItem!]!
    myOutside: [String!]!
  }

  type SprintStoryboard {
    epic: String!
    version: Int
    previous: Int
    path: String
    page: String
    frames: Int!
    changed: [String!]!
    changedAt: String
    checkedAt: String!
    "Why there is no storyboard, such as no page or no HTML attachment."
    error: String
    scenarios: [StoryboardScenario!]!
    "DOCK route serving this saved version's HTML; append #<flowId> to open a flow"
    htmlUrl: String
    "Same for the previous version, for the side-by-side compare"
    previousHtmlUrl: String
    "The planner said this epic has no storyboard (decision sbnone|EPIC); it counts as recorded."
    none: Boolean!
  }

  type StoryboardFrame {
    index: Int!
    title: String!
    step: String
    changed: Boolean!
  }

  type StoryboardFlow {
    id: String!
    title: String!
    tickets: [String!]!
    info: [String!]!
    frames: [StoryboardFrame!]!
    changed: Boolean!
  }

  type StoryboardGroup {
    title: String!
    flows: [StoryboardFlow!]!
  }

  type StoryboardScenario {
    n: Int!
    title: String!
    groups: [StoryboardGroup!]!
  }

  type SprintDraftPublishResult {
    key: String!
    "ticket, tc for a QONFLO-TC comment, create for a new ticket (key NEW-n, detail the new key), revision for an applied revision, or contract for the Confluence page"
    kind: String!
    "updated, created, refused, failed or skipped"
    status: String!
    detail: String
  }

  type RetroProblem {
    label: String!
    count: Int!
    tickets: [String!]!
  }

  type RetroTicket {
    key: String!
    title: String!
    kind: String!
    hours: Float
    rounds: Int!
    issues: Int!
    findings: Int!
    ownerWaitHours: Float
    result: String!
  }

  """A Keep / Problem / Try line: kind keep, problem or try; dest kit, memory, dock or note; status open, accepted or closed."""
  type RetroItem {
    id: ID!
    kind: String!
    text: String!
    evidence: [String!]!
    dest: String!
    status: String!
    sessionId: String
    "ledger for a line drafted from the ticket ledgers, judge for one the Judge sprint summary posted."
    source: String!
    updatedAt: String!
  }

  "One finding a lesson came from: a Judge session or sprint line, a closed ledger or an owner correction."
  type LessonSource {
    id: ID!
    "judge-session, judge-sprint, ledger or owner-correction."
    kind: String!
    ref: String!
    sessionId: String
    messageId: Int
    ticketKey: String
    text: String!
    cause: String!
    "pending, lesson, merged, code or environment."
    status: String!
    createdAt: String!
  }

  "A lesson sessions read before they start; status active, code-card, coded or deleted."
  type Lesson {
    id: ID!
    "skill, agent, flow, repo, fact or code."
    targetKind: String!
    targetName: String!
    text: String!
    "The same lesson in Indonesian, shown grey under the English text; null when there is none."
    textId: String
    cause: String!
    count: Int!
    "How often a session broke it after reading it."
    ignored: Int!
    ticketKeys: [String!]!
    sessionIds: [String!]!
    status: String!
    "The CARD-<slug> of the make-it-code request; cardState pending waits for the owner, started runs, done shipped."
    cardKey: String
    cardState: String
    cardSessionId: String
    "Where DOCK writes it, such as skills/demo-video/lessons.md."
    writtenTo: String!
    createdAt: String!
    updatedAt: String!
    sources: [LessonSource!]!
  }

  type LessonSourceCount {
    status: String!
    count: Int!
  }

  type LessonEnvironmentNotice {
    id: ID!
    kind: String!
    ticketKey: String
    text: String!
    createdAt: String!
  }

  type LessonSourceError {
    id: ID!
    text: String!
    error: String
  }

  "Agents › Lessons: unprocessed is the number of sources still pending, which should be 0."
  type LessonsView {
    unprocessed: Int!
    sources: Int!
    byStatus: [LessonSourceCount!]!
    environment: [LessonEnvironmentNotice!]!
    failed: [LessonSourceError!]!
    lessons: [Lesson!]!
  }

  "What the one-off importer read and how many sources it added."
  type LessonImport {
    files: Int!
    added: Int!
    processed: Int!
    unprocessed: Int!
  }

  "One step Judge called a mistake (or not). call is the owner's answer when there is one, else Judge's call."
  type JudgeFinding {
    id: ID!
    sessionId: String!
    day: String!
    messageId: Int
    threadUrl: String
    cause: String!
    causeLabel: String!
    text: String!
    quote: String!
    shouldHave: String!
    judgeCall: String!
    ownerCall: String
    call: String!
    note: String
    createdAt: String!
    "The session's grade after this answer; set only by setJudgeCall."
    grade: String
  }

  "Judge's grade of one session: status pending, running, judged or failed."
  type SessionJudge {
    status: String!
    grade: String
    judgedAt: String
    ownerWaitMinutes: Int!
    error: String
    findings: [JudgeFinding!]!
  }

  "status is waiting, confirmed, nothing (no findings) or stood (not confirmed by the cutoff: Judge's call stands)."
  type JudgeDayRow {
    day: String!
    sessions: Int!
    judged: Int!
    pending: Int!
    failed: Int!
    findings: Int!
    totalFindings: Int!
    sessionsWithFindings: Int!
    grade: String
    status: String!
    confirmedAt: String
    cutoffAt: String!
    judgedAt: String
    ownerWaitMinutes: Int!
  }

  type JudgeCauseCount {
    cause: String!
    label: String!
    count: Int!
  }

  type JudgeWaitingDay {
    day: String!
    findings: Int!
  }

  "The sprint summary run: waiting for the queue, running, or done."
  type JudgeSprintSummary {
    status: String!
    requestedAt: String!
    notJudged: Int
  }

  type JudgeSprintSheet {
    dayCount: Int!
    daysAnswered: Int!
    sessions: Int!
    judged: Int!
    waiting: Int!
    failed: Int!
    lastRun: String
    findings: Int!
    findingSessions: Int!
    """Null until Judge has judged a session of the sprint."""
    grade: String
    previousGrade: String
    ownerHours: Float!
    causes: [JudgeCauseCount!]!
    waitingDays: [JudgeWaitingDay!]!
    summary: JudgeSprintSummary
  }

  type JudgeDays {
    sprint: String!
    activeSprint: String
    previous: String
    days: [JudgeDayRow!]!
    sheet: JudgeSprintSheet!
  }

  type JudgeDaySession {
    sessionId: String!
    title: String!
    ticketKey: String
    origin: String!
    startedAt: String
    lastMessageAt: String
    status: String!
    grade: String
    ownerWaitMinutes: Int!
    error: String
    findings: [JudgeFinding!]!
  }

  type JudgeDaySheet {
    day: String!
    sessions: Int!
    judged: Int!
    pending: Int!
    failed: Int!
    findings: Int!
    totalFindings: Int!
    sessionsWithFindings: Int!
    grade: String
    status: String!
    confirmedAt: String
    cutoffAt: String!
    judgedAt: String
    ownerWaitMinutes: Int!
    note: String
    sessionList: [JudgeDaySession!]!
    previousDay: String
    nextDay: String
  }

  "What one step of the Judge queue did: the Judge session it started, or why it started none."
  type JudgeTick {
    started: String
    skipped: String
  }

  type RetroEscalationCause {
    "dependency, access, data, environment or unspecified"
    cause: String!
    label: String!
    count: Int!
    tickets: [String!]!
  }

  type RetroUnpredicted {
    key: String!
    summary: String!
    causes: [String!]!
    "What Planning predicted; null when it said nothing."
    prediction: String
  }

  "QA escalations of the whole team in the sprint, by cause, from the QA labels on the sprint dashboard's tickets."
  type RetroEscalations {
    tickets: Int!
    causes: [RetroEscalationCause!]!
    unpredicted: [RetroUnpredicted!]!
    "Whether the sprint was planned in DOCK Planning, so its predictions can be compared."
    planned: Boolean!
  }

  type Retro {
    sprint: String!
    sprintId: Int!
    previous: String
    numbers: RetroNumbers!
    previousNumbers: RetroNumbers
    problems: [RetroProblem!]!
    tickets: [RetroTicket!]!
    items: [RetroItem!]!
    escalations: RetroEscalations!
  }

  type ThinkingRawLine {
    at: String!
    agent: String!
    kind: String!
    text: String!
  }

  type OrchestrationDecisionRejected {
    option: String!
    why: String!
  }

  type OrchestrationDecisionAlt {
    label: String!
    effect: String
  }

  type OrchestrationIssue {
    n: Int!
    at: String!
    type: String!
    text: String!
    level: String!
    status: String!
    resolvedBy: Int
    resolvedAt: String
    options: [String!]!
    """What choosing each option changes, in the order of options."""
    effects: [String]!
    """The question in Indonesian for the owner, when the ledger has it; sous still reads text."""
    textId: String
    """Each option in Indonesian, in the order of options; null where there is none."""
    optionsId: [String]
  }

  type OrchestrationStackRepo {
    pr: String!
    branch: String
    base: String
    retargetedAt: String
  }

  type OrchestrationStack {
    key: String!
    be: OrchestrationStackRepo
    fe: OrchestrationStackRepo
  }

  type OrchestrationRounds {
    used: Int!
    max: Int!
  }

  type ApprovalStep {
    name: String!
    ok: Boolean!
    detail: String!
  }

  type ClaudeUsageTotals {
    inputTokens: Float!
    outputTokens: Float!
    cacheCreationTokens: Float!
    cacheReadTokens: Float!
    totalTokens: Float!
    cost: Float!
  }

  type ClaudeUsageDay {
    date: String!
    totalTokens: Float!
    cost: Float!
  }

  type ClaudeUsageModel {
    model: String!
    inputTokens: Float!
    outputTokens: Float!
    cacheCreationTokens: Float!
    cacheReadTokens: Float!
    totalTokens: Float!
    cost: Float!
  }

  type ClaudeUsage {
    available: Boolean!
    totals: ClaudeUsageTotals
    days: [ClaudeUsageDay!]!
    models: [ClaudeUsageModel!]!
    error: String
  }

  type ClaudeAgentUsage {
    agentId: String!
    name: String!
    model: String
    totalTokens: Float!
    peakContext: Float!
    cost: Float!
  }

  type ClaudeSessionUsage {
    available: Boolean!
    found: Boolean!
    totalTokens: Float!
    totalCost: Float!
    mainTokens: Float!
    agents: [ClaudeAgentUsage!]!
    error: String
  }

  type ClaudeTicketUsage {
    available: Boolean!
    sessions: Int!
    totalTokens: Float!
    totalCost: Float!
    mainTokens: Float!
    agents: [ClaudeAgentUsage!]!
    error: String
  }

  type DoctorCheck {
    name: String!
    ok: Boolean!
    detail: String
  }

  type DoctorReport {
    machine: String!
    host: String!
    os: String!
    at: String!
    receivedAt: String!
    kitVersion: String
    checks: [DoctorCheck!]!
  }

  type AgentLook {
    slug: String!
    displayName: String
    initials: String
    color: String
    avatarUrl: String
  }

  input AgentLookInput {
    slug: String!
    displayName: String
    initials: String
    color: String
    removeAvatar: Boolean
  }

  type LibraryAgentLock {
    slug: Boolean!
    tools: Boolean!
    hooks: Boolean!
  }

  type LibraryAgent {
    slug: String!
    source: String!
    description: String!
    model: String!
    tools: [String!]!
    guardProfile: String
    hasHooks: Boolean!
    dispatchable: Boolean!
    locked: LibraryAgentLock!
    kind: String
  }

  "One line of the Logs page, from what DOCK already records: the ledger and the session stream."
  type TicketLogEntry {
    at: String!
    stage: String!
    text: String!
    source: String!
  }

  type TicketLog {
    key: String!
    stage: String!
    entries: [TicketLogEntry!]!
  }

  type GuildMasterProposal {
    summary: String!
    diff: String!
    at: String!
  }

  "One change a Guild Master wrote, or a rollback of one, in the manager log all Guild Master sessions share."
  type GuildMasterLogEntry {
    id: Int!
    at: String!
    by: String!
    sessionId: String
    kind: String!
    target: String!
    summary: String!
    diff: String!
    backup: String!
    rollbackOf: Int
    rolledBack: Boolean!
    """True when the entry's signature does not hold: it was not written by Guild Master."""
    unverified: Boolean!
  }

  """The Party a ticket's Contract may show as written by Guild Master: the newest signed, not rolled back Party entry for it."""
  type GuildMasterParty {
    log: Int!
    lines: [String!]!
  }

  type LibraryAgentDetail {
    slug: String!
    source: String!
    description: String!
    model: String!
    tools: [String!]!
    guardProfile: String
    hasHooks: Boolean!
    dispatchable: Boolean!
    locked: LibraryAgentLock!
    body: String!
    hooksText: String!
    kitBody: String
  }

  type LibraryAgentCheck {
    ok: Boolean!
    text: String!
  }

  type LibraryAgentPreview {
    diff: String!
    checks: [LibraryAgentCheck!]!
  }

  type LibraryAgentSave {
    ok: Boolean!
    diff: String!
    error: String
  }

  "A text file of an installed skill (<config>/skills/**) the kit lets DOCK and Guild Master edit."
  type LibrarySkillFile {
    path: String!
    bytes: Int!
  }

  type LibrarySkillFileDetail {
    path: String!
    bytes: Int!
    text: String!
    "True when an install left the kit version next to it as <file>.kit-new."
    kitNew: Boolean!
  }

  type LibrarySkillPreview {
    diff: String!
  }

  type KitMergeRow {
    path: String!
    at: String!
  }

  type KitMergeConflict {
    path: String!
    kitNew: String!
    reason: String!
    at: String!
  }

  type KitMergeResolved {
    path: String!
    action: String!
    at: String!
  }

  "The last kit install of a machine: local skill and agent edits merged, kept, or in conflict with the kit."
  type KitMergeReport {
    machine: String!
    at: String
    receivedAt: String!
    merged: [KitMergeRow!]!
    kept: [KitMergeRow!]!
    conflicts: [KitMergeConflict!]!
    resolved: [KitMergeResolved!]!
  }

  "One install conflict: the local file, the kit version (.kit-new), the base both started from, and their merge with conflict markers."
  type KitConflictFile {
    path: String!
    local: String
    kit: String!
    base: String
    merged: String
    clean: Boolean!
  }

  type KitConflictResolve {
    ok: Boolean!
    error: String
    report: KitMergeReport
  }

  input LibraryAgentInput {
    slug: String!
    create: Boolean!
    description: String!
    model: String!
    tools: [String!]!
    body: String!
    guardProfile: String
    dispatchable: Boolean!
  }

  type OrchestrationAssumption {
    n: Int!
    text: String!
    falsifier: String!
    state: String!
    evidence: String
  }

  type OrchestrationFailure {
    at: String!
    type: String!
    what: String
    evidence: String!
    attempt: Int!
  }

  type DemoVideo {
    ticketKey: String!
    url: String!
    size: Float
    updatedAt: String
    """The ticket's Jira title when it is among the assigned tickets DOCK already fetched."""
    title: String
  }

  type DemoStorage {
    configured: Boolean!
    endpoint: String!
    region: String!
    bucket: String!
    folder: String!
    publicBaseUrl: String!
    accessKeyMasked: String
    secretSet: Boolean!
  }

  input DemoStorageInput {
    endpoint: String
    region: String
    bucket: String
    folder: String
    publicBaseUrl: String
    accessKey: String
    secretKey: String
  }

  type DemoVideoList {
    configured: Boolean!
    storage: String!
    videos: [DemoVideo!]!
  }

  enum DevServerState {
    running
    starting
    stopped
    failed
  }

  type DevServer {
    name: String!
    folder: String!
    port: Int!
    running: Boolean!
    pid: Int
    state: DevServerState!
    error: String
    ticketKey: String
    hasLog: Boolean!
  }

  type DevServerAction {
    at: String!
    target: String!
    action: String!
    ok: Boolean!
    output: String!
  }

  type DevServers {
    main: [DevServer!]!
    secondary: [DevServer!]!
    actions: [DevServerAction!]!
  }

  type ElevenLabsKey {
    name: String!
    masked: String!
    parkedUntil: String
    current: Boolean!
  }

  type ElevenLabsQuota {
    name: String!
    characterCount: Int
    characterLimit: Int
    resetsAt: String
    hidden: Boolean!
    error: String
  }

  type OrchestrationClosing {
    hours: Float
    fixRounds: Int!
    replans: Int!
  }

  type OrchestrationFinding {
    at: String!
    severity: String!
    text: String!
    resolvedAt: String
    resolvedWhy: String
  }

  type OrchestrationLgtm {
    at: String!
    text: String!
  }

  type ReadyForQa {
    ready: Boolean!
    reasons: [String!]!
  }

  """The lead's report when one agent ends: the step, who, a short report, and on the final review two notes."""
  type Checkpoint {
    id: ID!
    key: String!
    step: String!
    agentId: String
    agent: String
    text: String!
    """AC lines that cannot be tested while the ticket is alone in UAT."""
    untestable: [String!]!
    """Test data the ticket still needs."""
    missingData: [String!]!
    at: String!
  }

  """The lines a Sous flow profile adds to the sous prompt, and the cron start prompt with them."""
  type SousFlowPrompt {
    lines: [String!]!
    prompt: String!
  }

  "Settings › Sous flow › Aturan rules kept outside the cron config, each as JSON with its defaults filled in."
  type OpsRules {
    "{ enabled, next, ignoreDocsSync, laptop }: the Jira move after every pull request of a ticket merged."
    statusAfterMerge: String!
    "{ mode: notify | auto | off, days }: what DOCK does with worktrees whose ticket merged."
    worktreeMerged: String!
    "{ enabled }: the cron takes no ticket of a new sprint until the owner starts its work."
    holdNewSprint: String!
    "{ enabled, postDiscord }: a REVISION QA comment in UAT BUG / Improvement goes to the Task session, and its fix PR to Discord."
    uatBugFix: String!
  }

  "A ticket in the Start sprint work preview. orderSource is owner, jira or null (the ticket number decides)."
  type SprintStartTicket {
    key: String!
    title: String!
    order: Int
    orderSource: String
    "What a blocked ticket waits on: a ticket key, or pending for an inferred edge not decided yet."
    waitsOn: String
  }

  "What the cron takes once the sprint starts: the free slots now, the first tickets, the blocked ones, the next ones, and the ones it parks without AC."
  type SprintStartPreview {
    slots: Int!
    parallel: Int!
    first: [SprintStartTicket!]!
    blocked: [SprintStartTicket!]!
    next: [SprintStartTicket!]!
    parked: [String!]!
  }

  "A sprint's start state: held while the hold rule is on and the owner has not started it."
  type SprintStart {
    sprint: String!
    holdOn: Boolean!
    held: Boolean!
    startedAt: String
    preview: SprintStartPreview!
  }

  "Memory, in bytes, of one kind of process."
  type ResourceKind {
    "claude, mcp, dev, tests, ffmpeg, dock, codeServer or other."
    kind: String!
    bytes: Float!
    count: Int!
  }

  "The processes of one ticket, or Base when key is null."
  type ResourceGroup {
    key: String
    bytes: Float!
    count: Int!
    kinds: [ResourceKind!]!
    worktrees: [String!]!
  }

  "Dev servers left running in the worktrees of a ticket that is not In Progress."
  type ResourceLeftover {
    ticketKey: String!
    status: String
    bytes: Float!
    count: Int!
    worktrees: [String!]!
  }

  type MemorySample {
    at: String!
    bytes: Float!
  }

  type WorkspaceMemory {
    current: Float!
    "The cgroup limit; null without one."
    max: Float
    anon: Float
    "The last 15 minutes, one sample each 5 seconds."
    samples: [MemorySample!]!
  }

  type WorkspaceCpu {
    "Percent of the CPU limit since the previous sample; null on the first one."
    percent: Float
    "CPUs the cgroup may use; null without a limit."
    limit: Float
    load1: Float
  }

  type WorkspaceDisk {
    total: Float!
    used: Float!
  }

  type WorkspaceOom {
    total: Int!
    today: Int!
  }

  "The workspace's live resources from the cgroup and proc files."
  type WorkspaceResources {
    at: String!
    memory: WorkspaceMemory!
    cpu: WorkspaceCpu!
    disk: WorkspaceDisk
    oom: WorkspaceOom!
    worktrees: Int!
    tickets: [ResourceGroup!]!
    base: ResourceGroup!
    leftovers: [ResourceLeftover!]!
    conductor: Conductor
  }

  type ConductorSlot {
    name: String!
    holder: String
    sessionId: String
    ticketKey: String
    state: String!
  }

  type Conductor {
    holding: Boolean!
    reason: String!
    slots: [ConductorSlot!]!
    queue: Int!
    limits: String!
    gates: String
  }

  type ConductorLimits {
    heavy: Int!
    qaSandboxes: Int!
    maxLoad: Float!
    minFreeRamGb: Float!
    askBeforeMerge: Boolean!
    mergeMethod: String!
    totalSlots: Int!
    workspaceOffHour: Int!
    qaMaxMinutes: Int!
  }

  input ConductorLimitsInput {
    heavy: Int!
    qaSandboxes: Int!
    maxLoad: Float!
    minFreeRamGb: Float!
    askBeforeMerge: Boolean!
    mergeMethod: String
    totalSlots: Int
    workspaceOffHour: Int
    qaMaxMinutes: Int
  }

  type ConductorJob {
    id: ID!
    kind: String!
    ticketKey: String
    state: String!
    slot: String
    holdReason: String
    sessionId: String
    attempts: Int!
    result: String
    createdAt: String!
    startedAt: String
    finishedAt: String
  }

  type ConductorStatus {
    conductor: Conductor!
    limits: ConductorLimits!
    load1: Float
    freeRamGb: Float
    mongoUp: Boolean
    redisUp: Boolean
    jobs: [ConductorJob!]!
  }

  type DuetPlanItem {
    id: ID!
    date: String!
    position: Int!
    kind: String!
    ticketKey: String
    title: String!
    why: String!
    after: String
    weight: String!
    state: String!
    locked: Boolean!
    session: String
    sessionId: String
    gate: String
    mergeOrder: Int
    mergeText: String
    updatedBy: String!
    updatedAt: String!
  }

  type DuetPlan {
    date: String!
    items: [DuetPlanItem!]!
    workable: Int!
    held: [String!]!
    changes: [String!]!
    updatedAt: String
  }

  type DuetMessageAction {
    id: String!
    label: String!
    primary: Boolean!
    href: String
    done: String
  }

  "A plain-text table under a Duet message: 2 to 5 columns, at most 20 rows."
  type DuetTable {
    columns: [String!]!
    rows: [[String!]!]!
  }

  type DuetMessageQuote {
    id: ID!
    role: String!
    text: String!
    at: String!
  }

  type DuetMessage {
    id: ID!
    role: String!
    level: String!
    text: String!
    at: String!
    actions: [DuetMessageAction!]!
    resolved: String
    unseen: Boolean!
    table: DuetTable
    replyTo: DuetMessageQuote
  }

  type DuetHealth {
    ok: Boolean!
    problems: [String!]!
  }

  "One sprint ticket of the developer: bucket is done (UAT CHECK or later), running, todo or waiting."
  type DuetProgressTicket {
    key: String!
    title: String!
    status: String
    bucket: String!
    next: String!
    waitsOn: [String!]!
  }

  type DuetScoreLead {
    state: String!
    hours: Float!
    count: Int!
  }

  type DuetScoreDay {
    date: String!
    "Worst Judge grade of the day's judged sessions."
    judgeGrade: String
    needYou: Int!
    claimsCorrected: Int
    laptopInterventions: Int
    "Busy QA minutes over the work window 08:00-22:45 WIB, 0 to 1."
    qaUtilisation: Float!
    leadTimes: [DuetScoreLead!]!
    quotaUsed: Int
  }

  type DuetQaActive {
    key: String!
    runId: String!
    done: Int!
    total: Int!
    startedAt: String
  }

  type DuetQaQueued {
    jobId: String!
    key: String!
    state: String!
    position: Int!
    first: Boolean!
    holdReason: String
  }

  type DuetQaCheck {
    id: String!
    state: String!
    detail: String!
  }

  type DuetQaPreflight {
    key: String!
    runId: String!
    ok: Boolean!
    at: String
    checks: [DuetQaCheck!]!
  }

  type DuetQaHeal {
    key: String!
    tc: String!
    service: String!
    at: String
    ok: Boolean!
  }

  type DuetQaQuarantine {
    key: String!
    tcs: [String!]!
  }

  type DuetQaControl {
    active: DuetQaActive
    queue: [DuetQaQueued!]!
    preflight: DuetQaPreflight
    heals: [DuetQaHeal!]!
    quarantined: [DuetQaQuarantine!]!
    flakyQuarantine: Boolean!
  }

  type DuetQaResult {
    ok: Boolean!
    reason: String!
  }

  type DuetPolicy {
    id: ID!
    scope: String!
    text: String!
    priority: Int!
    expiresAt: String
    source: String!
    enabled: Boolean!
    seeded: Boolean!
    informational: Boolean!
  }

  input DuetPolicyInput {
    text: String!
    scope: String
    priority: Int
    expiresAt: String
  }

  type DuetDigestItem {
    id: ID!
    at: String!
    text: String!
    ticketKey: String
  }

  type DuetDigestBucket {
    from: String!
    to: String!
    items: [DuetDigestItem!]!
  }

  type DuetOverridePreview {
    headSha: String!
    title: String!
  }

  type DuetOverrideResult {
    ok: Boolean!
    reason: String!
  }

  type DuetPipelineDeploy {
    deployed: Boolean!
    sha: String
    summary: String!
  }

  type DuetPipelineTicket {
    key: String!
    title: String
    state: String!
    since: String!
    reason: String!
    deploy: DuetPipelineDeploy
  }

  type DuetCapacitySlot {
    key: String!
    startAt: String!
    endAt: String!
    running: Boolean!
  }

  type DuetCapacityRow {
    key: String!
    state: String!
    etaAt: String
    minutes: Int
    position: Int
    warnings: [String!]!
  }

  type DuetCapacity {
    enabled: Boolean!
    offAt: String!
    now: String!
    slots: [DuetCapacitySlot!]!
    rows: [DuetCapacityRow!]!
  }

  type DuetRiskStatus {
    status: String!
    count: Int!
  }

  type DuetRiskTicket {
    key: String!
    level: String!
    reasons: [String!]!
  }

  type DuetRisk {
    enabled: Boolean!
    total: Int!
    done: Int!
    byStatus: [DuetRiskStatus!]!
    atRisk: [DuetRiskTicket!]!
  }

  type DuetDraft {
    id: ID!
    kind: String!
    ticketKey: String!
    channel: String!
    text: String!
    evidence: String
    context: String!
    at: String!
    state: String!
    result: String
  }

  type DuetDossierTriage {
    cause: String!
    evidence: String!
    at: String!
  }

  type DuetDossierDecision {
    text: String!
    at: String!
  }

  type DuetDossierAttempt {
    what: String!
    at: String!
    result: String!
  }

  type DuetDossier {
    ticketKey: String!
    triage: DuetDossierTriage
    decisions: [DuetDossierDecision!]!
    attempts: [DuetDossierAttempt!]!
    qaRunId: String
    qaVerdict: String
    testedHeadBe: String
    testedHeadFe: String
  }

  type DuetClaim {
    id: ID!
    ticketKey: String
    text: String!
    evidenceRef: String
    verified: Boolean!
    critic: String
    at: String!
  }

  type DuetRetroWeek {
    from: String!
    to: String!
    needYou: Int!
    claimsCorrected: Int!
    ownerMessages: Int!
    qaUtilisation: Float
    judgeGrade: String
    turns: Int!
    held: Int!
    failed: Int!
    undone: Int!
  }

  type DuetRetroReason {
    reason: String!
    count: Int!
  }

  type DuetRetro {
    weekStart: String!
    current: DuetRetroWeek!
    previous: DuetRetroWeek!
    holdReasons: [DuetRetroReason!]!
    changes: [String!]!
  }

  type DuetFeedItem {
    id: ID!
    kind: String!
    ticketKey: String
    result: String!
    at: String!
    undoable: Boolean!
  }

  type DuetProgress {
    date: String!
    sprint: String
    "ISO end date of the active sprint, or null."
    deadline: String
    total: Int!
    done: Int!
    running: Int!
    todo: Int!
    waiting: Int!
    percent: Int!
    tickets: [DuetProgressTicket!]!
  }

  type DuetAction {
    id: ID!
    at: String!
    source: String!
    saw: String!
    did: String!
    result: String!
    ticketKey: String
  }

  type DuetEvent {
    id: ID!
    at: String!
    source: String!
    kind: String!
    ticketKey: String
    summary: String!
    readAt: String
  }

  type DuetStatus {
    developer: String!
    state: String!
    sessionId: String
    paused: Boolean!
    since: String
    unseen: Int!
    needsYou: Int!
    promptVersion: String!
    actionsToday: Int!
  }

  type DuetSettings {
    model: String!
    effort: String!
    pushNotify: Boolean!
    discordDm: Boolean!
    discordUserId: String
    "Duet merges the docs-sync PRs that ask the developer's review without asking."
    mergeDocsSync: Boolean!
    "After a LOLOS proof of a QA-ESCALATED ticket Duet moves it to Ready for Production."
    autoRfpAfterProof: Boolean!
    "An own ticket in the active sprint that grades Held: needs fixes starts anyway; the build records its assumptions as GUESS."
    autoStartAnyway: Boolean!
    "No QA rerun when the last two runs gave the same verdict and counts on the same commit."
    retryBrake: Boolean!
    "A failed TC that also passed on the same commit is quarantined as flaky: no code-bug triage, one proof rerun."
    flakyQuarantine: Boolean!
    "The local QA run restarts a dead service and reruns a TC that failed on infrastructure (QA_AUTO_HEAL)."
    qaAutoHeal: Boolean!
    "Duet reads worktree, PR and QA state through the read-only dock-duet MCP and a lean prompt."
    duetMcp: Boolean!
    "A critic checks every claim in a Duet reply against the same read-only tool and strikes or flags what does not match."
    claimCritic: Boolean!
    "When a Task session reports done, DOCK checks commit, CI and the QA run after merge and sends the session back with what is missing."
    delegationCheck: Boolean!
    schedule: Boolean!
    riskRadar: Boolean!
    workspaceOffAt: String!
    teamNudge: Boolean!
    uatLiaison: Boolean!
    uatLiaisonReply: Boolean!
    "Duet only records what it would do and changes nothing."
    dryRun: Boolean!
    undo: Boolean!
    proposeFix: Boolean!
    retro: Boolean!
    "Routine events (job finished, slot free, reconcile diff) are handled by DOCK and do not wake the Duet model."
    roleSplit: Boolean!
    "default keeps the model setting; otherwise the model of the Duet planner session."
    plannerModel: String!
    "off, or rules: merge, Ready for Production and the owner override are re-checked against fresh tool facts right before they run."
    crossCheck: String!
    "Only none: the deterministic critic."
    criticModel: String!
    "DOCK records one state per ticket (blocked, todo, build, review, UAT MERGED, QA, UAT CHECK, UAT BUG, RFP, held) for the pipeline. The state is a record: the runner and the reconciler act."
    fsm: Boolean!
    "Every five minutes in work hours DOCK runs the normal flow (builds, RFP, proofs, merge-ready, follow-ups), fills an empty QA slot and lets a finished Conductor job wake Duet."
    reconcile: Boolean!
    "The reconciler also runs on Saturday and Sunday (WIB). Off by default."
    reconcileWeekends: Boolean!
    "Events stay unread until the reply is applied, and stale draft or held messages no longer block a wake."
    reliableEvents: Boolean!
    "Duet turns allowed per day."
    turnCap: Int!
    "Duet may stop a running QA job or Task session of your own ticket (never a hands-off or a teammate ticket)."
    stopOps: Boolean!
    "Duet may remove the QA-* labels of one of your tickets that is in UAT CHECK, passes the status gate and is deployed, so UAT QA tests it again."
    clearQaLabels: Boolean!
    "A QA job Duet marks as first jumps ahead of the other queued jobs."
    qaPriority: Boolean!
    "Duet may run the fixed shell allowlist (git fetch and ff-only merge in your worktrees, read-only DOCK database SELECT, gh pr view, stop your own QA runner). Off by default until the security review passes."
    shellOps: Boolean!
    "A session that stopped on the Claude usage limit is continued after the reset time in the limit message, at most 3 times."
    limitResume: Boolean!
    "When under 20% of the weekly Claude quota is left, Duet skips wakes that carry only routine events."
    quotaPlanner: Boolean!
    autoGuess: Boolean!
    escalation: Boolean!
    needYouQuota: Int!
    digestHours: Int!
    ownerOverride: Boolean!
    "Minutes without DOCK activity after which the work session ends and Duet writes the recap."
    idleMinutes: Int!
    "Ticket keys Duet never acts on: no op, no session, no GUESS."
    handsOff: [String!]!
  }

  "Every work day at the start hour Duet closes the previous session and opens a new one with the agenda."
  type DuetDaily {
    enabled: Boolean!
    "Workspace hour (WIB) the new session opens."
    startHour: Int!
    "ISO weekdays, 1 = Monday."
    workDays: [Int!]!
    showOnHome: Boolean!
    template: String!
  }

  "Duet's name, voice and extra style rules; the gates and the protocol stay as they are."
  type DuetPersona {
    name: String!
    voice: String!
    rules: [String!]!
  }

  input DuetPersonaInput {
    name: String!
    voice: String
    rules: [String!]
  }

  input DuetDailyInput {
    enabled: Boolean!
    startHour: Int!
    workDays: [Int!]!
    showOnHome: Boolean!
    template: String!
  }

  type DuetAgendaItem {
    label: String!
    href: String
  }

  type DuetAgendaLine {
    text: String!
    items: [DuetAgendaItem!]!
  }

  type DuetAgenda {
    date: String!
    text: String!
    lines: [DuetAgendaLine!]!
    empty: Boolean!
    showOnHome: Boolean!
  }

  "Duet's answer to whether a To Do ticket can start: yes, stacked or hold. Cron and a manual start read it; null answer means Duet has not decided."
  type DuetStartDecision {
    ticketKey: String!
    answer: String
    reason: String
    dependsOn: String
    dependsOnStatus: String
    by: String
    at: String
  }

  input DuetSettingsInput {
    model: String!
    effort: String!
    pushNotify: Boolean!
    discordDm: Boolean!
    discordUserId: String
    mergeDocsSync: Boolean
    autoRfpAfterProof: Boolean
    autoStartAnyway: Boolean
    retryBrake: Boolean
    flakyQuarantine: Boolean
    qaAutoHeal: Boolean
    duetMcp: Boolean
    claimCritic: Boolean
    delegationCheck: Boolean
    schedule: Boolean
    riskRadar: Boolean
    workspaceOffAt: String
    teamNudge: Boolean
    uatLiaison: Boolean
    uatLiaisonReply: Boolean
    dryRun: Boolean
    undo: Boolean
    proposeFix: Boolean
    retro: Boolean
    roleSplit: Boolean
    plannerModel: String
    crossCheck: String
    criticModel: String
    fsm: Boolean
    reconcile: Boolean
    reconcileWeekends: Boolean
    reliableEvents: Boolean
    turnCap: Int
    stopOps: Boolean
    clearQaLabels: Boolean
    qaPriority: Boolean
    shellOps: Boolean
    limitResume: Boolean
    quotaPlanner: Boolean
    autoGuess: Boolean
    escalation: Boolean
    needYouQuota: Int
    digestHours: Int
    ownerOverride: Boolean
    idleMinutes: Int
    handsOff: [String!]
  }

  type DuetGate {
    name: String!
    detail: String!
  }

  type DuetAuthorityRow {
    may: String!
    gate: String!
  }

  type DuetInstance {
    developer: String!
    state: String!
    detail: String!
  }

  type DuetAgentInfo {
    slug: String!
    model: String!
    effort: String!
    guardProfile: String!
    promptVersion: String!
    prompt: String!
    events: [String!]!
    gates: [DuetGate!]!
    authority: [DuetAuthorityRow!]!
    instances: [DuetInstance!]!
    settings: DuetSettings!
    limits: ConductorLimits!
    paused: Boolean!
    health: DuetHealth!
  }

  input DuetPlanItemInput {
    kind: String!
    ticketKey: String
    title: String!
    why: String
    weight: String
    after: String
  }

  type QaQueueRow {
    position: Int!
    key: String!
    summary: String!
    status: String!
    assignee: String
    "The QA bot's labels (QA-*)."
    labels: [String!]!
    "queue, dependency (QA-WAIT-DEPENDENCY) or escalated."
    kind: String!
    "The open is-blocked-by tickets of a QA-WAIT-DEPENDENCY row."
    waitsOn: [String!]!
    enteredAt: String
    waitingMinutes: Int
  }

  type QaQueueMetrics {
    total: Int!
    queue: Int!
    dependency: Int!
    escalated: Int!
    averageWaitMinutes: Int
    oldestWaitMinutes: Int
  }

  type QaQueue {
    at: String!
    "DOCK's Jira user, for Punya saya."
    me: String
    rows: [QaQueueRow!]!
    metrics: QaQueueMetrics!
    error: String
    "The search stopped at 500 issues."
    capped: Boolean!
    "Issues left unread when capped; -1 when Jira could not count them, null when not capped."
    more: Int
  }

  type WorktreeRow {
    repo: String!
    path: String!
    branch: String
    ticketKey: String
    "merged, open, none or unknown."
    merge: String!
    pulls: [String!]!
    dirty: Boolean!
    changes: [String!]!
    session: Boolean!
    devServer: Boolean!
    mergedSince: String
    "Why a cleanup is refused now; empty when it may go."
    refusals: [String!]!
  }

  type WorktreeCleanResult {
    path: String!
    ok: Boolean!
    output: String!
    at: String
    "owner or auto."
    by: String
    "True when wt.sh unlink took a node_modules junction away before the remove."
    unlinked: Boolean
  }

  type WorktreeList {
    root: String!
    mode: String!
    days: Int!
    rows: [WorktreeRow!]!
    history: [WorktreeCleanResult!]!
    error: String
  }

  type LightStage {
    name: String!
    seconds: Int!
  }

  type LightRun {
    id: ID!
    pr: String!
    "gate or owner."
    by: String!
    "running or done."
    state: String!
    startedAt: String!
    endedAt: String
    stages: [LightStage!]!
    files: [String!]!
    "pushed, tests-failed, over-limit or failed; null while running."
    result: String
  }

  type MergeGatePr {
    url: String!
    number: Int!
    side: String
    status: String!
    checks: String
    "Approvals from distinct GitHub reviewers."
    approvals: Int!
    reviewers: [String!]!
    conflict: Boolean
  }

  type MergeGate {
    key: String!
    "Approvals each pull request needs: 1 for a Bug, a UAT fix or [HOTFIX], 2 otherwise."
    needed: Int!
    prs: [MergeGatePr!]!
    light: LightRun
  }

  type LightRunStats {
    runs: Int!
    averageSeconds: Int
  }

  type LightRunStart {
    started: Boolean!
    reason: String
  }

  type QaGuideResult {
    written: Boolean!
    """off when the switch is off, unchanged when the block already holds these lines."""
    reason: String
    lines: [String!]!
  }

  type Orchestration {
    key: ID!
    kind: String!
    title: String!
    stage: String!
    waiting: String
    gate: String
    ac: [OrchestrationAc!]!
    acPassed: Int!
    acFailed: Int!
    acTotal: Int!
    testsBe: String
    testsFe: String
    prBe: String
    prFe: String
    pullRequests: [OrchestrationPullRequest!]!
    review: String
    reviewSignal: String
    finished: Boolean!
    note: String
    brief: String
    decisions: [OrchestrationDecision!]!
    assumptions: [OrchestrationAssumption!]!
    failures: [OrchestrationFailure!]!
    closing: OrchestrationClosing
    findings: [OrchestrationFinding!]!
    lgtm: [OrchestrationLgtm!]!
    verdict: String
    "The review runner's call on whether the ticket is ready for QA, with the reasons it is not."
    readyForQa: ReadyForQa
    engine: String
    rounds: OrchestrationRounds
    stackedOn: OrchestrationStack
    productionData: Boolean
    draft: Boolean
    issues: [OrchestrationIssue!]!
    """The menu path to the change, written by sous at the video step for the QA guide."""
    qaMenu: String
    """Every step of the owner's last review approval succeeded (Jira Pass label and GitHub approve)."""
    approved: Boolean!
    """The guessed decisions (GUESS, USULAN) the owner confirmed in DOCK."""
    confirmedDecisions: [Int!]!
    """The confirmed guesses DOCK kept on its own because the ticket was done or merged; the owner did not answer them."""
    autoConfirmedDecisions: [Int!]!
    blockers: Int!
    activity: String!
    activityDetail: String
    idleSeconds: Int!
    endedSeconds: Float
    stalled: Boolean!
    hasTranscript: Boolean!
    machine: String!
    updatedAt: String!
    events: [OrchestrationEvent!]!
    timeline: OrchestrationTimeline
    members: [TimelineAgent!]!
  }

  type IngestToken {
    id: ID!
    name: String!
    prefix: String!
    machine: String!
    createdAt: String!
    lastUsedAt: String
  }

  type IngestTokenSecret {
    token: String!
    record: IngestToken!
  }

  type ChatSession {
    id: ID!
    source: String!
    title: String!
    ticketKey: String
    forkFrom: String
    "work or gm (Guild Master), fixed when the session is created."
    mode: String!
    "The change a Guild Master session waits on, exactly as a plain ya would write it."
    gmProposal: GuildMasterProposal
    machine: String!
    status: String!
    statusDetail: String
    messageCount: Int!
    startedAt: String!
    lastMessageAt: String!
    lastText: String
    waiting: Boolean!
    workerCount: Int!
    pending: [ChatInteraction!]!
    settled: [ChatSettled!]!
    options: ChatTurnOptions
    reviewRound: ReviewRoundInfo
    "The dependency a ticket session waits on, set by createChatSession when the blocked-by rule tells."
    waitsOn: String
    "Judge's grade of the session; null before it is queued."
    judge: SessionJudge
  }

  type ReviewRoundInfo {
    id: ID!
    status: String!
    summary: String!
    threadUrl: String!
    at: String!
    "light or full: the runner the round prompt asked sous for; null for a round sent before this was kept."
    mode: String
    "The DOCK-FIX reply: pending, sending, sent, cancelled, failed; null when nothing was scheduled."
    replyStatus: String
    replyAt: String
    replyText: String
    replyMessageId: String
    replyDetail: String
    "The images of the reply, in number order."
    replyImages: [ReviewImage!]!
  }

  "An image of a review post or reply: the number it is labelled with, its file in screenshots/ and its caption."
  type ReviewImage {
    n: Int!
    file: String!
    caption: String!
  }

  type ChatSessionState {
    id: ID!
    title: String!
    status: String!
    statusDetail: String
    origin: String!
    ticketKey: String
  }

  type ChatWorker {
    id: String!
    parentId: String
    turnId: Int!
    name: String!
    label: String!
    status: String!
    startedAt: String!
    endedAt: String
  }

  type ChatMessage {
    id: Int!
    sessionId: ID!
    role: String!
    text: String!
    state: String!
    at: String!
    stopped: Boolean!
    attachments: [ChatAttachment!]!
  }

  type ChatSettled {
    id: Int!
    state: String!
    decision: String
  }

  type ChatInteraction {
    id: Int!
    sessionId: ID!
    turnId: Int!
    kind: String!
    title: String!
    body: String!
    state: String!
    createdAt: String!
    expiresAt: String!
    answeredAt: String
  }

  type ChatAttachment {
    id: ID!
    name: String!
    mime: String!
    size: Int!
    state: String!
  }

  type ChatTurnOptions {
    model: String
    effort: String
    permissionMode: String
    fast: Boolean
  }

  type ChatCommand {
    name: String!
    description: String!
    argumentHint: String!
    kind: String!
  }

  type ChatModel {
    value: String!
    label: String!
    efforts: [String!]!
    fast: Boolean!    auto: Boolean!
  }

  type ChatMachineDefaults {
    model: String
    effort: String
    permissionMode: String
  }

  type ChatMachineOptions {
    models: [ChatModel!]!
    modes: [String!]!
    fastAvailable: Boolean!
    defaults: ChatMachineDefaults!
  }

  input ChatTurnOptionsInput {
    model: String
    effort: String
    permissionMode: String
    fast: Boolean
  }

  input ChatAnswerInput {
    index: Int!
    labels: [String!]!
    other: String
  }

  input IssueAnswerInput {
    issue: Int!
    text: String!
  }

  input DecisionChangeInput {
    n: Int!
    choice: String!
  }

  type ChatActivity {
    id: Int!
    sessionId: ID!
    turnId: Int!
    eventId: String!
    parentId: String
    kind: String!
    agent: String!
    name: String!
    label: String!
    summary: String!
    status: String!
    hasDetail: Boolean!
    seq: Int!
    startedAt: String!
    endedAt: String
  }

  type ChatBridge {
    online: Boolean!
    lastSeenAt: String
  }

  type ChatMachine {
    name: String!
    online: Boolean!
    lastSeenAt: String
    capabilities: [String!]!
    claudeVersion: String
  }

  type ChatLimit {
    usedPercentage: Float!
    resetsAt: String
  }

  type ChatLimits {
    fiveHour: ChatLimit
    sevenDay: ChatLimit
    receivedAt: String!
    stale: Boolean!
  }

  type ChatFileChange {
    path: String!
    added: Int!
    removed: Int!
  }

  type ChatSessionStatus {
    sessionId: ID!
    machine: String
    model: String
    effort: String
    fastMode: Boolean
    contextPercentage: Float
    contextTokens: Float
    contextSize: Float
    costUsd: Float
    cacheWarm: Boolean
    cacheHitRatio: Float
    files: [ChatFileChange!]!
    receivedAt: String!
    stale: Boolean!
  }

  type ChatStatus {
    limits: ChatLimits
    sessions: [ChatSessionStatus!]!
  }

  type ChatSearchHit {
    session: ChatSession!
    messageId: Int!
    snippet: String!
    at: String!
  }

  type GitHubRepo {
    id: ID!
    name: String!
    fullName: String!
    private: Boolean!
    url: String!
    description: String
  }

  type JiraProject {
    id: ID!
    key: String!
    name: String!
  }

  input SettingsInput {
    jiraUrl: String
    jiraEmail: String
    jiraApiToken: String
    jiraProjectKeys: String
    githubToken: String
    githubRepos: String
    discordWebhookUrl: String
    discordMessageTemplate: String
    prTagEnabled: String
    prTagTemplate: String
    prTagRole: String
    forumTagsEnabled: String
    forumDoneTagEnabled: String
    discordBotToken: String
    discordGuildId: String
    discordUserId: String
    autoReviewOnIt: String
    autoLgtm: String
    autoReviewPostDiscord: String
    reviewPostDelayMinutes: Int
    reviewReReviewOnCommit: String
    reviewReReviewWaitMinutes: Int
    reviewMaxRounds: Int
    reviewOnItRetrigger: String
    reviewOnItRetriggerHours: Int
    reviewReminder: String
    reviewReminderHours: Int
    reviewFindingsToTask: String
    reviewFindingsAutoReply: String
    reviewPostFormat: String
    reviewPostSkill: String
    reviewPostTemplate: String
    reviewReplyFormat: String
    reviewReplySkill: String
    reviewReplyTemplate: String
    reviewPostPersonality: String
    reviewReplyPersonality: String
    lightRunnerOn: String
    lightForFindings: String
    lightForParty: String
    lightForRetro: String
    lightMaxLines: Int
    lightMaxFiles: Int
    lightWorkerModel: String
    lightBrowserCheck: String
    lightBlastCheck: String
    lightBlastLoops: Int
    lightPublish: String
    lightForConflicts: String
    googleClientId: String
    googleClientSecret: String
    googleCalendarId: String
    serviceHealthRefreshSeconds: Int
    chatDefaultModel: String
    chatDefaultEffort: String
    chatDefaultMode: String
    chatRtk: String
    chatCaveman: String
    chatParallelTurns: String
    ownerReplySession: String
    storagePlugin: String
    voicePlugin: String
    storageLocalDir: String
    notificationPrefs: String
    planningConfluenceParent: String
    planningPlanner: String
  }

  input QuickLinkInput {
    title: String!
    url: String!
    color: String
  }

  input MonitorTargetInput {
    name: String!
    url: String!
    expectedStatus: Int
    timeoutMs: Int
  }

  type SprintSummary {
    id: Int!
    name: String!
    state: String!
    startDate: String!
    endDate: String!
    computedAt: String
    lastError: String
  }

  type SprintRefreshState {
    status: String!
    label: String!
    done: Int!
    total: Int!
    error: String
  }

  type SprintDashboard {
    summary: SprintSummary
    result: String
    refreshState: SprintRefreshState!
  }

  type SprintDashboardSettings {
    boardId: String!
    config: String!
  }

  type OrchestratorCronSettings {
    config: String!
    lastFill: String!
  }

  type DockIssueAuthor {
    login: String!
    avatarUrl: String!
  }

  type DockIssue {
    number: Int!
    title: String!
    state: String!
    author: DockIssueAuthor!
    createdAt: String!
    updatedAt: String!
    comments: Int!
    url: String!
    body: String!
  }

  type DockIssueComment {
    id: ID!
    author: DockIssueAuthor!
    createdAt: String!
    body: String!
  }

  type DockIssueDetail {
    number: Int!
    title: String!
    state: String!
    author: DockIssueAuthor!
    createdAt: String!
    updatedAt: String!
    comments: Int!
    url: String!
    body: String!
    commentList: [DockIssueComment!]!
  }

  type DockIssueList {
    tokenMissing: Boolean!
    viewer: String
    issues: [DockIssue!]!
  }

  type PostedDockIssue {
    number: Int!
    url: String!
  }

  enum DockIssueFilter {
    OPEN
    CLOSED
    MINE
  }

  "A review DOCK started when the owner said on it in a pr-review thread."
  type AutoReview {
    id: ID!
    ticketKey: String!
    prUrl: String!
    headSha: String!
    threadUrl: String!
    sessionId: String
    status: String!
    detail: String
    startedAt: String!
    finishedAt: String
    round: Int!
    "pending, sent, cancelled, failed or skipped; null when nothing was scheduled."
    postStatus: String
    postAt: String
    postText: String
    postMessageId: String
    postDetail: String
    "The images of the post, in number order."
    postImages: [ReviewImage!]!
  }

  type ClaudeUsageWindow {
    usedPercentage: Float!
    resetsAt: String
  }

  "One account of /cycle on this machine, with the last usage seen while it was in use."
  type ClaudeAccount {
    name: String!
    active: Boolean!
    fiveHour: ClaudeUsageWindow
    sevenDay: ClaudeUsageWindow
    seenAt: String
    "The last usage probe's verdict: allowed, rejected, no-token or error."
    status: String
    "When the probe last ran for this account."
    checkedAt: String
    "Where the windows come from: probe (the usage probe) or status (a turn that ran on this account's token)."
    source: String
  }

  type ClaudeRotation {
    enabled: Boolean!
    fiveHour: Int!
    sevenDay: Int!
    backToMain: Boolean!
  }

  type ClaudeRotationEntry {
    at: String!
    from: String!
    to: String!
    reason: String!
    auto: Boolean!
  }

  type QaStep {
    id: String!
    label: String!
    state: String!
  }

  type QaTestCase {
    id: String!
    title: String!
    ac: [Int!]!
    "pending, running, passed, failed, skipped or blocked."
    state: String!
    seconds: Float
    "Path of the video inside the run folder, served by /api/qa-local/<key>/<runId>/<video>."
    video: String
    note: String
  }

  "The FE ticket a BE ticket's QA follows, with its Jira status when the QA session gave it."
  type QaFollowsFe {
    key: String!
    status: String
  }

  type QaRun {
    runId: String!
    "running, done or failed."
    state: String!
    step: String!
    steps: [QaStep!]!
    testCases: [QaTestCase!]!
    "LOLOS, REVISION, ESCALATED or FOLLOWS_FE: the QA agent's verdict this run predicts."
    verdict: String
    rule: String
    "With FOLLOWS_FE: the FE ticket this BE ticket follows; nothing was tested here."
    followsFe: QaFollowsFe
    passed: Int!
    failed: Int!
    blocked: Int!
    error: String
    startedAt: String
    updatedAt: String
    finishedAt: String
  }

  type QaTrigger {
    at: String!
    sessionId: String
    pullRequests: [String!]!
    error: String
    "Fix rounds already used after a REVISION; 0 at the first run."
    fixRound: Int!
  }

  "One merged pull request of a ticket and whether its repo's deploy workflow has shipped it."
  type RepoDeploy {
    repo: String!
    pull: Int!
    "deployed, deploying, failed, not-merged or unknown."
    state: String!
    mergeSha: String
    runUrl: String
    finishedAt: String
    detail: String!
  }

  "Whether a ticket's merged code is deployed, so it may move to UAT CHECK."
  type DeployGate {
    key: String!
    ready: Boolean!
    repos: [RepoDeploy!]!
    summary: String!
  }

  "One ticket's newest local QA run for the QA queue page."
  type QaLocalRow {
    key: String!
    title: String
    jiraStatus: String
    run: QaRun!
    "How many runs the ticket has."
    runs: Int!
    fixRound: Int!
    "The fix message of this run already went out."
    fixSent: Boolean!
    sessionId: String
    "What the Task session found for this run's failed test cases, from its QA-FIX line: 'TC013 fixed 18b53dd · TC015 not a bug'."
    fixResult: String
    "The ticket's Jira sprint."
    sprint: String
  }

  "One of the owner's tickets that never had a QA local run. openPrs counts open or draft pull requests, the ones Run QA tests."
  type QaNotRunRow {
    key: String!
    title: String
    jiraStatus: String
    sprint: String
    prs: Int!
    openPrs: Int!
    "A QA session started and ended before the first run."
    stopped: Boolean!
  }

  type QaLocalRuns {
    available: Boolean!
    rows: [QaLocalRow!]!
    "The owner's tickets with no run yet, hidden ones left out."
    notRun: [QaNotRunRow!]!
    "Tickets with runs left out because they are ReadyForProduction or Done."
    hidden: Int!
  }

  "Local QA with qonflo-qa-local; available only on a workspace DOCK where it is installed."
  type QaLocal {
    available: Boolean!
    autoRun: Boolean!
    trigger: QaTrigger
    run: QaRun
  }

  type ClaudeAccounts {
    "False when this machine has no /cycle: a laptop DOCK, or a workspace without it."
    available: Boolean!
    accounts: [ClaudeAccount!]!
    rotation: ClaudeRotation!
    log: [ClaudeRotationEntry!]!
  }

  """One item of a home folder on the workspace. A masked item holds secrets: it is listed but never opened."""
  type WorkspaceEntry {
    name: String!
    """Relative to the home folder, with forward slashes."""
    path: String!
    """dir, file, link (a link whose target is gone) or other"""
    kind: String!
    size: Float
    modifiedAt: String
    masked: Boolean!
  }

  type WorkspaceDir {
    path: String!
    """The folder above; null at the home folder."""
    parent: String
    entries: [WorkspaceEntry!]!
    """More items than the page lists."""
    truncated: Boolean!
  }

  type WorkspaceFile {
    path: String!
    size: Float!
    modifiedAt: String!
    """A secret: its text is never sent."""
    masked: Boolean!
    binary: Boolean!
    """Only the first 512 KB is sent."""
    truncated: Boolean!
    text: String
  }

  type ForumTagStatus {
    "The owner name DOCK looks for among the forum tags."
    name: String!
    "The forum tag that matches the owner's name; null when the forum has none."
    nameTag: String
    "False when the bot could not read the forum's tags."
    read: Boolean!
    "When Discord last refused the done tag; null when it was not refused."
    doneRefusedAt: String
  }

  type Query {
    kamus: Kamus!
    authStatus: AuthStatus!
    dockMode: String!
    ownerName: String!
    "The forum tags of the pull request forum DOCK posts to, read with the bot."
    forumTagStatus: ForumTagStatus!
    dashboard: [TicketGroup!]!
    ticketDetail(key: String!): Ticket
    """The planning agent's summary of the ticket; null when none was written."""
    ticketSummary(key: String!): TicketSummary
    """What the readiness of each ticket needs beyond Jira (summary, test case approval, AC decisions), and the Jira status of refs."""
    ticketReadiness(keys: [String!]!, refs: [String!]): TicketReadinessFacts!
    """The ticket's grade before it starts; AC relevance is asked again only when the title, user story or AC changed."""
    ticketGrade(key: String!): TicketGrade
    ticketRelationGroup(ticketKey: String!): TicketRelationGroup!
    needsAttention: [NeedsAttentionItem!]!
    githubQuota: GitHubQuota!
    discordThreads: DiscordThreads!
    prReview: PrReview!
    """The ticket's pull requests with the files of the one in tab (the first when not given) and its review findings."""
    ticketChanges(ticketKey: String!, tab: String): TicketChanges!
    """One file with its patch, for a file the size guard sent without one."""
    pullFilePatch(ticketKey: String!, url: String!, path: String!): PullChangeFile
    """Lines from..to (1-based, at most 500) of a file at a commit, for Expand."""
    pullFileLines(ticketKey: String!, url: String!, path: String!, ref: String!, from: Int!, to: Int!): [String!]!
    autoReviews: [AutoReview!]!
    "The names of the Claude skills installed where the sessions read them, for the Discord message format picker."
    installedSkills: [String!]!
    "Every review round of a ticket, newest first."
    reviewRoundsForTicket(key: String!): [ReviewRoundInfo!]!
    claudeAccounts: ClaudeAccounts!
    "The local QA state, and the newest run and QA session of a ticket when one is given."
    qaLocal(ticketKey: String): QaLocal!
    "Every ticket's newest local QA run on this DOCK; tickets in ReadyForProduction or Done are left out and counted in hidden."
    qaLocalRuns: QaLocalRuns!
    "Whether the ticket's merged pull requests are deployed (Settings deployWorkflows names each repo's deploy workflow)."
    deployGate(ticketKey: String!): DeployGate!
    """Pull requests and Jira labels of up to 10 tickets by key; extra keys are ignored."""
    ticketPullRequests(keys: [String!]!): [TicketPullRequests!]!
    settings: Settings
    jiraProjects(url: String, email: String, token: String): [JiraProject!]!
    githubRepos(token: String): [GitHubRepo!]!
    quickLinks: [QuickLink!]!
    calendarEvents(timeMin: String, timeMax: String, maxResults: Int): [CalendarEvent!]!
    monitors(refresh: Boolean = false): [MonitorTarget!]!
    dockerRuntime(includeStats: Boolean = false): DockerRuntime!
    dockerContainerLogs(id: ID!, tail: Int = 100): String!
    orchestrations: [Orchestration!]!
    orchestration(key: String!): Orchestration
    ticketLog(key: String!): TicketLog
    ingestTokens: [IngestToken!]!
    doctorReports: [DoctorReport!]!
    claudeUsage(from: String!, to: String!): ClaudeUsage!
    claudeSessionUsage(sessionId: ID!): ClaudeSessionUsage!
    claudeTicketUsage(key: String!): ClaudeTicketUsage!
    agentLooks: [AgentLook!]!
    libraryAgents(machine: String): [LibraryAgent!]!
    libraryAgent(slug: String!, machine: String): LibraryAgentDetail!
    librarySkillFiles(machine: String): [LibrarySkillFile!]!
    librarySkillFile(path: String!, machine: String): LibrarySkillFileDetail!
    kitMergeReports: [KitMergeReport!]!
    kitConflictFile(path: String!): KitConflictFile!
    guildMasterLog: [GuildMasterLogEntry!]!
    guildMasterParty(key: String!): GuildMasterParty
    demoVideos: DemoVideoList!
    demoStorage: DemoStorage!
    devServers: DevServers!
    devServerLog(name: String!, bytes: Int): String!
    elevenLabsKeys: [ElevenLabsKey!]!
    elevenLabsQuota: [ElevenLabsQuota!]!
    chatSessions(source: String, limit: Int): [ChatSession!]!
    chatSession(id: ID!): ChatSession
    chatSessionStates(limit: Int): [ChatSessionState!]!
    chatMessages(sessionId: ID!, afterId: Int, beforeId: Int, limit: Int): [ChatMessage!]!
    chatActivity(sessionId: ID!, afterSeq: Int, fromTurnId: Int, beforeTurnId: Int, limit: Int): [ChatActivity!]!
    chatSessionWorkers(sessionId: ID!): [ChatWorker!]!
    chatActivityDetail(sessionId: ID!, id: Int!): String
    chatSearch(query: String!, limit: Int): [ChatSearchHit!]!
    chatBridge: ChatBridge!
    chatMachines: [ChatMachine!]!
    chatStatus(machine: String): ChatStatus!
    chatBalloons: [ChatMessage!]!
    chatCommands(machine: String!, query: String, limit: Int): [ChatCommand!]!
    chatMachineOptions(machine: String!): ChatMachineOptions
    sprintList: [SprintSummary!]!
    sprintDashboard(sprintId: Int): SprintDashboard!
    sprintTrend: String!
    sprintIssueEvents(sprintId: Int!): String!
    sprintDashboardSettings: SprintDashboardSettings!
    orchestratorCronSettings: OrchestratorCronSettings!
    """JSON: cron slots in use, today's count against the cap, and the last fill (started, parked, deferred)."""
    orchestratorCronStatus: String!
    pushPublicKey: String!
    dockBuild: String!
    dockIssues(filter: DockIssueFilter!): DockIssueList!
    dockIssue(number: Int!): DockIssueDetail
    """The GitHub new-issue address filled with the same title and body that reportDockIssue posts."""
    dockIssueDraftUrl(title: String!, happened: String!, steps: String, expected: String, imageLinks: [String!], page: String!): String!
    """What each agent of the run asked, decided and did, with the events around it, newest first."""
    runThinking(key: String!): [ThinkingRow!]!
    """The retro of a sprint from the sprint dashboard's list; no id is the active sprint."""
    retro(sprintId: Int): Retro
    sprintPlan: SprintPlan
    """The board's active and future sprints, read from Jira."""
    planningSprints: [PlanningSprint!]!
    """The stored draft of a sprint by name, null before it is loaded."""
    sprintDraft(sprint: String!): SprintDraft
    "The HTML visuals the planning agent made for the sprint's draft, oldest first."
    sprintDraftVisuals(sprint: String!): [SprintDraftVisual!]!
    "The sprint-planner prompt of the Planning chat: the sprint and the epics of its draft."
    planningChatPrompt(sprint: String!): String!
    sprintPlanSignal(sprint: String!): SprintPlanSignal
    "The Planning flow as JSON (stages, owner, approve); null when none is saved and every stage runs."
    planningFlow: String
    "The Confluence page (id, URL or title) holding the ticket to week table; null when none is set."
    planningSplitPage: String
    "Days of the sprint Judge read, newest first, and the sprint sheet; no name is the active sprint."
    judgeDays(sprint: String): JudgeDays
    "One day's sheet: the findings grouped by session."
    judgeDay(day: String!): JudgeDaySheet!
    "Days of the last two weeks still waiting on the owner's answer."
    judgeWaiting: [JudgeWaitingDay!]!
    "Settings › Judge as JSON (on, account, windows, idleMinutes, noonCutoff), defaults filled in."
    judgeSettings: String!
    "Agents › Lessons: every lesson that is not deleted and the source counts."
    lessons: LessonsView!
    "The ticket's checkpoints, oldest first."
    checkpoints(key: String!): [Checkpoint!]!
    "The Sous flow settings as JSON (profiles, mine, checkpoint, qaGuide, qaGuideField), defaults filled in."
    sousFlow: String!
    "The Sous flow profile the ticket was given; null when it follows the person's own profile."
    ticketSousFlow(key: String!): String
    "CI, approvals, conflict and the light run of the ticket's pull requests."
    mergeGate(key: String!): MergeGate!
    "Light runs of the last 7 days and their average time from stage times."
    lightRunStats: LightRunStats!
    "What a profile adds to the sous prompt; key names the ticket in the preview."
    sousFlowPrompt(profile: String!, key: String): SousFlowPrompt!
    opsRules: OpsRules!
    "The sprint's start state and preview; no sprint is the active one. Null without such a sprint."
    sprintStart(sprint: String): SprintStart
    "Contract, storyboard, Figma and notes of a sprint, kept in DOCK only."
    sprintSources(sprint: String!): SprintSources!
    sprintSourcesPreview(sprint: String!, ticketKey: String!): SprintSourcesPreview!
    "Memory, CPU, disk and processes of the workspace; null on a laptop DOCK."
    workspaceResources: WorkspaceResources
    "The QA bot's queue from Jira: UAT CHECK plus QA-WAIT-DEPENDENCY tickets, oldest in UAT CHECK first. One Jira search a minute at most."
    qaQueue: QaQueue!
    "The ticket's place in the QA queue; null when it is not in it."
    qaQueuePosition(key: String!): Int
    "The linked worktrees of the repos under the kit's ROOT, with their cleanup checks. Workspace DOCK only."
    worktrees: WorktreeList!
    """The changes Publish would make, each ticket read from Jira again; writes nothing."""
    previewSprintDraftPublish(sprint: String!): [SprintDraftChange!]!
    "The owner's held AC lines in the active sprint's published plan; null when it was not published from Planning."
    sprintDrift: SprintDrift
    "AC lines teammates offer to the owner's tickets, waiting for accept or decline."
    acIncoming: [AcIn!]!
    """The tools, agents and thinking notes behind one Thinking row, from two minutes before it to until."""
    runThinkingRaw(key: String!, at: String!, until: String): [ThinkingRawLine!]!
    """A folder under the home of the workspace; no path is the home itself."""
    workspaceDir(path: String): WorkspaceDir!
    """The text of a file under the home of the workspace."""
    workspaceFile(path: String!): WorkspaceFile!
    duetStatus: DuetStatus!
    duetPlan(date: String): DuetPlan!
    duetMessages(limit: Int): [DuetMessage!]!
    duetActions(limit: Int): [DuetAction!]!
    duetEvents(limit: Int): [DuetEvent!]!
    duetAgent: DuetAgentInfo!
    duetProgress: DuetProgress!
    "The Duet scorecard of the last days (newest first); a metric the data cannot tell is null."
    duetScore(days: Int): [DuetScoreDay!]!
    "One entry per own ticket with its state machine state."
    duetPipeline: [DuetPipelineTicket!]!
    "The QA slot timeline and each own ticket's ETA with its warnings (past the Coder off-time, merge order, blockers)."
    duetCapacity: DuetCapacity!
    "The sprint burndown and the own tickets at risk."
    duetRisk: DuetRisk!
    "Drafted team nudges and UAT replies, sent with one click."
    duetDrafts: [DuetDraft!]!
    "The stored Duet policies: owner rules, seeded and added."
    duetPolicies: [DuetPolicy!]!
    "Level 2 items of the last day, grouped in windows of digestHours."
    duetDigest: [DuetDigestBucket!]!
    "The head SHA and title of an open pull request of an own ticket; the override binds to that SHA."
    duetOverridePreview(key: String!, prNumber: Int!): DuetOverridePreview!
    "The dossier of an own ticket; any other ticket is refused."
    duetDossier(key: String!): DuetDossier!
    "The local QA run, queue, preflight, auto-heals and quarantined flaky TCs; reads files and the job table only."
    duetQaControl: DuetQaControl!
    duetClaims(key: String): [DuetClaim!]!
    "What Duet did on its own, newest first."
    duetFeed(limit: Int): [DuetFeedItem!]!
    "The last 7 days against the 7 before, from real rows, with up to 3 rule-based changes. Workspace DOCK only."
    duetRetro(weekStart: String): DuetRetro
    duetHealth: DuetHealth!
    conductorStatus: ConductorStatus!
    duetDaily: DuetDaily!
    duetPersona: DuetPersona!
    duetAgenda: DuetAgenda
    previewDuetAgenda(template: String!): DuetAgenda!
    duetStartDecision(ticketKey: String!): DuetStartDecision
  }

  type Mutation {
    "Rewrites kamus-pengucapan.md at the blackboard root; refused when a cell holds | or a newline, is empty or over 80 characters, repeats a written form, or the list passes 500 rows. Workspace DOCK only."
    saveKamus(sections: [KamusSectionInput!]!, intro: String!): Kamus!
    lockSession: Boolean!
    """Asks sous for a new Keep / Problem / Try draft of the sprint, in a new session. Returns the session id."""
    retroBuild(sprintId: Int!): String!
    sprintPlanMap: String!
    sprintPlanEdgeAction(id: ID!, action: String!): SprintPlanEdge!
    """Reads the sprint's tickets from Jira into its draft and runs the QA prediction."""
    loadSprintDraft(sprintId: Int!): SprintDraft!
    """Changes a draft ticket. wave 0 goes back to the wave its dependencies give; ac replaces every line."""
    updateSprintDraftTicket(sprint: String!, key: String!, dev: String, wave: Int, sp: Float, ac: [String!]): SprintDraft!
    """Records a decision on a finding, a qa|KEY prediction or the scope|cut note; action clear removes it."""
    decideSprintDraft(sprint: String!, id: ID!, action: String!, note: String): SprintDraft!
    refreshSprintDraftQa(sprint: String!): SprintDraft!
    """Opens a read-only session that has sous-explorer scout the ticket and write its Scout line; false when one already runs for the ticket."""
    runScout(key: String!): Boolean!
    "Reads the newest storyboard of each epic of the draft from Confluence and saves it under the blackboard."
    checkSprintStoryboards(sprint: String!): SprintDraft!
    "Save an uploaded storyboard HTML as the newest version for the epic (used until the Confluence page exists)."
    uploadSprintStoryboard(sprint: String!, epic: String!, html: String!): SprintDraft!
    "Marks an open question of the planning chat answered, or open again."
    answerSprintDraftQuestion(sprint: String!, id: ID!, answered: Boolean!, text: String): SprintDraft!
    "Replaces a ticket's draft test cases."
    setSprintDraftTcs(sprint: String!, key: String!, tcs: [SprintDraftTcInput!]!): SprintDraft!
    "Keeps a visual past Publish; an unsaved visual is deleted when the sprint is published."
    saveSprintDraftVisual(sprint: String!, id: ID!): [SprintDraftVisual!]!
    "Deletes a visual's file and row."
    dropSprintDraftVisual(sprint: String!, id: ID!): [SprintDraftVisual!]!
    "Assign cards to another developer in the draft only; Jira changes on Publish."
    moveSprintDraftCards(sprint: String!, keys: [String!]!, to: String!): SprintDraft!
    "Drafts a new ticket (no id) or changes one; Publish creates it in Jira."
    saveSprintDraftNewTicket(sprint: String!, id: ID, input: SprintDraftNewTicketInput!): SprintDraft!
    "Removes a drafted new ticket; its NEW-n id is not given out again."
    removeSprintDraftNewTicket(sprint: String!, id: ID!): SprintDraft!
    "Creates drafted new tickets in Jira in the draft's sprint without publishing the plan; no ids takes every one not created yet."
    createSprintDraftNewTickets(sprint: String!, ids: [ID!], flag: WritingFlagInput): [SprintDraftPublishResult!]!
    "Creates or replaces the pending revision of a ticket; a field left out is not part of it, null removes it from the revision."
    saveSprintDraftRevision(sprint: String!, key: ID!, input: SprintDraftRevisionInput!): SprintDraft!
    "Writes the pending revision's fields that differ from Jira; refused when the ticket changed in Jira after the revision was written."
    applySprintDraftRevision(sprint: String!, key: ID!, flag: WritingFlagInput): SprintDraftPublishResult!
    "Discards the pending revision; it is kept as history and left out of the draft."
    discardSprintDraftRevision(sprint: String!, key: ID!): SprintDraft!
    """Writes AC lines and assignees that differ from Jira. Refused while a blocker has no decision."""
    publishSprintDraft(sprint: String!): [SprintDraftPublishResult!]!
    "move, not-tested, wait, needs-po or clear on a held AC line of the owner's ticket."
    sprintDriftAction(id: ID!, action: String!, note: String): SprintDrift!
    "accept (adds the line to the AC of to) or decline (with a reason) an AC line a teammate offers."
    acInAction(to: String!, id: ID!, action: String!, reason: String): [AcIn!]!
    "Creates the chat session Planning-<sprint> on the workspace without sending anything. Returns the session id."
    openPlanningChat(sprint: String!): String!
    """accept, close, reopen or edit (with text). Accepting a line that goes to kit, memory or dock asks sous to apply it."""
    retroItemAction(id: ID!, action: String!, text: String): RetroItem!
    """A new folder under the home of the workspace. Secrets stay read only; file content goes through PUT /api/workspace/file."""
    workspaceMkdir(path: String!): WorkspaceEntry!
    """Renames or moves a file or folder to a path that does not exist yet."""
    workspaceRename(from: String!, to: String!): WorkspaceEntry!
    """Deletes a file, or a folder with everything in it; refused when a secret is inside."""
    workspaceDelete(path: String!): Boolean!
    saveDemoLink(ticketKey: String!, url: String!): Boolean
    sendToDiscord(ticketKey: String!, customMessage: String, threadId: String, threadName: String, notes: String): Boolean
    setTicketDependency(ticketKey: String!, dependsOnKey: String!): TicketRelationGroup!
    clearTicketDependency(ticketKey: String!): TicketRelationGroup!
    setTicketWorkOrder(ticketKey: String!, position: Int!): Boolean!
    clearTicketWorkOrder(ticketKey: String!): Boolean!
    setTicketManual(ticketKey: String!, manual: Boolean!): Boolean!
    """Grades the ticket again, AC relevance included."""
    gradeTicketAgain(key: String!): TicketGrade
    """Lifts the cron hold of a ticket graded Needs fixes, for this ticket only."""
    startTicketAnyway(key: String!): TicketGrade
    updateSettings(input: SettingsInput!): Boolean
    updateReviewPersonalities(personalities: String!, pin: String!): Boolean!
    validateJira(url: String, email: String, token: String): ValidationResult
    validateGitHub(token: String): ValidationResult
    validateDiscord(webhookUrl: String): ValidationResult
    testDiscordReader: ValidationResult!
    refreshDiscord: DiscordThreads!
    """Hides the thread until a message newer than lastActivity arrives."""
    dismissDiscordThread(id: ID!, lastActivity: String!): Boolean!
    """Follows a channel or a thread from its id or a discord.com/channels link."""
    addDiscordChannel(input: String!, kind: String!): DiscordThreads!
    updateDiscordChannel(id: ID!, kind: String!, enabled: Boolean!): DiscordThreads!
    removeDiscordChannel(id: ID!): DiscordThreads!
    setMasterPin(pin: String!): Boolean
    changeMasterPin(oldPin: String!, newPin: String!): Boolean
    verifyMasterPin(pin: String!): Boolean
    removeMasterPin(oldPin: String!): Boolean
    refreshData: Boolean
    checkConflicts(owner: String!, repo: String!, pullNumber: Int!): ConflictDetail
    addQuickLink(input: QuickLinkInput!): QuickLink!
    removeQuickLink(id: ID!): Boolean!
    disconnectGoogleCalendar: Boolean!
    addMonitor(input: MonitorTargetInput!): MonitorTarget!
    updateMonitor(id: ID!, input: MonitorTargetInput!): MonitorTarget!
    removeMonitor(id: ID!): Boolean!
    checkMonitors: [MonitorTarget!]!
    createIngestToken(name: String!, machine: String): IngestTokenSecret!
    revokeIngestToken(id: ID!): Boolean!
    deleteDemoVideo(ticketKey: String!): Boolean!
    saveDemoStorage(input: DemoStorageInput!): DemoStorage!
    clearDemoStorage: Boolean!
    startDevServer(name: String!): Boolean!
    stopDevServer(name: String!): Boolean!
    restartDevServer(name: String!): Boolean!
    startAllDevServers: Boolean!
    stopAllDevServers: Boolean!
    stopWorktreeServer(port: Int!): Boolean!
    addElevenLabsKey(name: String!, key: String!): Boolean!
    removeElevenLabsKey(name: String!): Boolean!
    unparkElevenLabsKey(name: String!): Boolean!
    dismissOrchestration(key: String!): Boolean!
    "mode gm opens a Guild Master session and needs the master PIN."
    createChatSession(title: String, ticketKey: String, forkFrom: ID, machine: String, mode: String, pin: String): ChatSession!
    "Sends a summary of a Work session's structured state (no transcript, ticket or PR text) to the newest Guild Master session."
    askGuildMaster(sessionId: ID!): ChatSession!
    guildMasterRollback(id: Int!): GuildMasterLogEntry!
    sendChatMessage(sessionId: ID!, text: String!, attachmentIds: [ID!], options: ChatTurnOptionsInput, mode: String): ChatMessage!
    answerChatInteraction(sessionId: ID!, id: Int!, decision: String!, answers: [ChatAnswerInput!], note: String): ChatInteraction!
    answerTicket(ticketKey: String!, text: String!, issue: Int): Boolean!
    """
    The owner's answer sheet for one ticket: confirmations are recorded (no session), answers and changes go to one new sous session.
    A build with nothing left for the owner has its draft PRs marked ready. Returns the confirmed decisions.
    """
    submitDecisions(ticketKey: String!, answers: [IssueAnswerInput!]!, changes: [DecisionChangeInput!]!, confirms: [Int!]!): [Int!]!
    approveReview(ticketKey: String!): [ApprovalStep!]!
    useClaudeAccount(name: String!): ClaudeAccounts!
    "Probe every account's usage now; within a minute of the last probe it returns the stored data."
    refreshClaudeUsage: ClaudeAccounts!
    "Start a QA-<key> session that writes the ticket's tests when needed and runs qonflo-qa-local."
    runQa(ticketKey: String!): QaLocal!
    "QA from the start in a new QA session; the fix rounds already used stay counted."
    qaRunAgain(ticketKey: String!): QaLocal!
    "Sends the newest REVISION run's failed test cases to the ticket's Task session; force sends one past the fix-round limit."
    qaSendFix(ticketKey: String!, force: Boolean): QaLocal!
    "Run QA on its own when a ticket built on this workspace gets its pull requests."
    setQaAutoRun(on: Boolean!): QaLocal!
    setClaudeRotation(enabled: Boolean!, fiveHour: Int!, sevenDay: Int!, backToMain: Boolean!): ClaudeAccounts!
    stopChatTurn(sessionId: ID!): ChatSession!
    requestDoctorRun(machine: String!): Boolean!
    saveAgentLook(input: AgentLookInput!): AgentLook!
    previewLibraryAgent(input: LibraryAgentInput!, machine: String): LibraryAgentPreview!
    saveLibraryAgent(input: LibraryAgentInput!, machine: String): LibraryAgentSave!
    deleteLibraryAgent(slug: String!, machine: String): LibraryAgentSave!
    previewLibrarySkillFile(path: String!, text: String!, machine: String): LibrarySkillPreview!
    saveLibrarySkillFile(path: String!, text: String!): LibraryAgentSave!
    "Settles an install conflict on the chat machine: action local, kit, or edit with the merged text. Logged like a Guild Master write."
    resolveKitConflict(path: String!, action: String!, text: String): KitConflictResolve!
    renameChatSession(id: ID!, title: String!): ChatSession!
    setChatSessionOptions(id: ID!, options: ChatTurnOptionsInput!): ChatSession!
    deleteChatSession(id: ID!): Boolean!
    refreshSprintDashboard(sprintId: Int!): SprintRefreshState!
    backfillSprintDashboards(count: Int!): SprintRefreshState!
    updateSprintDashboardSettings(boardId: String!, config: String!): Boolean!
    updateOrchestratorCronSettings(config: String!): Boolean!
    "Saves the Planning flow JSON after validation and returns it normalized; an empty string clears it."
    setPlanningFlow(flow: String!): String
    "Saves the split page (a page id, URL or title); an empty string clears it."
    setPlanningSplitPage(page: String!): String
    "Reads the split page as typed and says what it found: version and rows, or the reason it gave none."
    testPlanningSplitPage(page: String!): ValidationResult!
    "Moves one ticket to the week the split page gives."
    useSprintDraftSplit(sprint: String!, key: String!): SprintDraft!
    "Keeps one ticket in the week the draft has, against the week the split page gives."
    keepSprintDraftSplit(sprint: String!, key: String!): SprintDraft!
    "The owner's call on a Judge finding, mistake or not, with an optional note."
    setJudgeCall(findingId: ID!, call: String!, note: String): JudgeFinding!
    confirmJudgeDay(day: String!, note: String): JudgeDaySheet!
    "Runs the Judge queue now, outside its windows; it still waits while DOCK is busy."
    judgeNow: JudgeTick!
    "Asks for the sprint summary: it waits for an empty queue until 23:30, then runs."
    judgeSprint(sprint: String!): JudgeSprintSummary!
    "Judges the session again from the start."
    judgeAgain(sessionId: ID!): JudgeTick!
    "Saves Settings › Judge after validation and returns it normalized."
    setJudgeSettings(settings: String!): String!
    "Changes a lesson's sentence; its target file and the ticket files are written again."
    editLesson(id: ID!, text: String!, textId: String): Lesson!
    "Moves a lesson to another target (skill, agent, flow, repo, fact or code)."
    retargetLesson(id: ID!, kind: String!, name: String!): Lesson!
    "Deletes a lesson; it leaves every file it was written to."
    deleteLesson(id: ID!): Boolean!
    "Jadikan aturan di kode: approves the lesson's make-it-code card and starts its sous session."
    approveLessonCode(id: ID!): Lesson!
    "Imports the existing .evidence/judge/*.json results and the closed ledgers of the named sprints into the lesson queue."
    importLessons(sprints: [String!]!): LessonImport!
    "Saves the Sous flow JSON after validation and returns it normalized; an empty string resets it."
    setSousFlow(flow: String!): String!
    "Gives the ticket a Sous flow profile; null makes it follow the person's own profile again."
    setTicketSousFlow(key: String!, profile: String): String
    "Writes the QA guide block in the ticket's Developer Context now, whatever the Sous flow switch says."
    writeQaGuide(key: String!): QaGuideResult!
    "Sends the pull request's conflict with its base branch to the light runner."
    resolveConflictWithLight(key: String!, pr: String!): LightRunStart!
    "Saves the status-after-merge rule JSON after validation and returns it normalized; an empty string resets it."
    setStatusAfterMerge(value: String!): String!
    "Saves the worktree-merged rule JSON after validation and returns it normalized; an empty string resets it."
    setWorktreeMerged(value: String!): String!
    "Saves the hold-new-sprint rule JSON after validation and returns it normalized; an empty string resets it."
    setHoldNewSprint(value: String!): String!
    "Saves the UAT bug fix rule JSON after validation and returns it normalized; an empty string resets it."
    setUatBugFix(value: String!): String!
    "Start sprint work: the cron may take the sprint's tickets from now on."
    startSprintWork(sprint: String!): SprintStart!
    "Saves the sprint's sources JSON (contract, storyboard, figma, notes) in DOCK; nothing is written to Jira."
    setSprintSources(sprint: String!, value: String!): SprintSources!
    "SIGTERM to the dev servers left running in the ticket's worktrees; refused while it is In Progress. Returns how many were told to stop."
    stopWorktreeServers(ticketKey: String!): Int!
    "Stops an auto review post that has not gone out yet."
    cancelAutoReviewPost(id: ID!): Boolean!
    "Replaces the text of an auto review post that has not gone out yet; the DOCK-REVIEW marker line stays."
    editAutoReviewPost(id: ID!, text: String!): Boolean!
    "Sends an auto review post held on a blocker the author argued, with the blocker as written."
    keepAutoReviewBlocker(id: ID!): Boolean!
    "Drops an auto review post held on a blocker the author argued; the review session resolves it and writes the follow-up."
    acceptAutoReviewArgument(id: ID!): Boolean!
    "Stops the DOCK-FIX reply of a review round that has not gone out yet."
    cancelReviewReplyPost(id: ID!): Boolean!
    "Replaces the text of a DOCK-FIX reply that has not gone out yet; the DOCK-FIX marker line stays."
    editReviewReplyPost(id: ID!, text: String!): Boolean!
    "Removes merged worktrees through the kit's wt.sh; each one with local changes, a live session, a dev server or no merge is REFUSED and left alone."
    cleanWorktrees(paths: [String!]!): [WorktreeCleanResult!]!
    runOrchestratorCronNow: String!
    confirmOrchestration(key: String!): Boolean!
    stopAllAgents: Int!
    subscribePush(endpoint: String!, p256dh: String!, auth: String!): Boolean!
    unsubscribePush(endpoint: String!): Boolean!
    sendTestPush: Int!
    reportDockIssue(title: String!, happened: String!, steps: String, expected: String, imageLinks: [String!], page: String!): PostedDockIssue!
    startDuet: DuetStatus!
    setDuetPaused(paused: Boolean!): DuetStatus!
    setDuetSettings(input: DuetSettingsInput!, pin: String): DuetSettings!
    sendDuetMessage(text: String!, replyToId: ID): DuetMessage!
    answerDuet(messageId: ID!, actionId: String!): DuetMessage!
    markDuetSeen: Boolean!
    "The developer's DOCK activity: active (heartbeat) or end (Done for today)."
    duetActivity(kind: String!): Boolean!
    movePlanItem(id: ID!, toIndex: Int!): DuetPlan!
    lockPlanItem(id: ID!, locked: Boolean!): DuetPlanItem!
    addPlanItem(input: DuetPlanItemInput!): DuetPlan!
    removePlanItem(id: ID!): DuetPlan!
    setPlanItemState(id: ID!, state: String!): DuetPlanItem!
    setConductorLimits(input: ConductorLimitsInput!): ConductorLimits!
    setDuetDaily(input: DuetDailyInput!): DuetDaily!
    setDuetPersona(input: DuetPersonaInput!): DuetPersona!
    holdDuetStart(ticketKey: String!): DuetStartDecision
    askDuetStartAgain(ticketKey: String!): DuetStartDecision
    "Stops the QA run and queued QA jobs of an own ticket."
    duetQaStop(key: String!): DuetQaResult!
    "Runs the inverse of a reversible Duet action younger than 24 hours, once."
    duetUndoAction(id: ID!): DuetQaResult!
    duetAddPolicy(input: DuetPolicyInput!): DuetPolicy!
    duetSetPolicy(id: ID!, enabled: Boolean!): DuetPolicy!
    "Owner button: merges a ticket's pull request without the approval count. Needs the master PIN and the ownerOverride setting."
    duetOverrideApprovals(key: String!, prNumber: Int!, reason: String!, expectedSha: String!, pin: String!): DuetOverrideResult!
    "Moves the queued QA job of an own ticket to the front of the QA queue."
    duetQaPrioritize(key: String!): DuetQaResult!
    "Sends a drafted nudge or UAT reply. Needs the master PIN; only drafts of own tickets."
    duetSendDraft(id: ID!, pin: String!): DuetDraft!
    "Removes a failed draft of an own ticket from the list for good."
    duetDismissDraft(id: ID!): Boolean!
  }
`;
