import { registerPresetRoutes } from "../presets/presetRoutes.js"
import type { PresetStore } from "../presets/presetStore.js"
import { presetRoleModels } from "../../shared/presets.js"
import path from "node:path"
import os from "node:os"
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify"
import { SUPPORTED_AGENT_TYPES, type AccountUsage, type NoteHandover, type NoteJob, type Reaction } from "../../shared/types.js"
import { movedNote, recentChatText } from "../../shared/accountSwitch.js"
import { readingTokens } from "../../shared/handoverLine.js"
import { registerAgentRoutes } from "../engine/agentRoutes.js"
import { registerCommandRoute } from "../engine/commandRoutes.js"
import type { EngineCommandList } from "../engine/engineCommandList.js"
import { createChangesReader, type ChangesReader } from "../worktrees/changesReader.js"
import { registerChangesRoutes } from "../worktrees/changesRoutes.js"
import { readOwnChangelog, registerChangelogRoutes, type ChangelogReader } from "../updates/changelogRoutes.js"
import { accountOwner, connectionAdapters, providerHidden } from "../engine/adapters.js"
import { registerConnectionsRoutes } from "../settings/connectionsRoutes.js"
import { createConnectionsStore, type ConnectionsStore } from "../settings/connectionsStore.js"
import { createMemoryAgentSettings, type AgentSettings } from "../engine/agentSettings.js"
import { instructionFor } from "../engine/instructions.js"
import { createAgentFolders, type AgentFolders } from "../engine/agentFolders.js"
import { ghMergeCheck, noAgentPrs, readOriginUrl, type AgentPrs } from "../prs/agentPrs.js"
import type { Engine, EngineSnapshot, EngineSpace } from "../engine/engine.js"
import type { Profile } from "../settings/profile.js"
import { createFormerNames, type FormerNames } from "../messages/formerNames.js"
import { createStandupLimiter, registerStandupRoute, type StandupLimiter } from "../lead/standup.js"
import { registerManageRoutes } from "../spaces/manageRoutes.js"
import { registerGroupRoutes } from "../spaces/groupRoutes.js"
import { createMemorySpaceGroups, type SpaceGroups } from "../spaces/spaceGroups.js"
import { registerImageRoutes } from "../messages/imageRoutes.js"
import type { ImageStore } from "../messages/images.js"
import { createHomeResolver, type SpaceHomes } from "../spaces/spaceHomes.js"
import { stricterMode } from "../../shared/permissionMode.js"
import { createFreshStatus } from "../lead/freshStatus.js"
import { createStartContext, decisionsContextText, folderSpaceText, NO_NESTED_CLONES, spaceContextText } from "../spaces/spaceContext.js"
import type { Store } from "../messages/store.js"
import { createMemoryReadState, type ReadStateStore } from "../messages/readState.js"
import { createSubagentTracker, type SubagentTracker } from "../engine/subagents.js"
import { createUsageTracker, type UsageTracker } from "../usage/usage.js"
import { runGit, runGitBounded, runGitClone, type BoundedGitRunner } from "../core/git.js"
import { createWorktreeCleaner, type WorktreeCleaner } from "../worktrees/worktreeCleanup.js"
import { createMemoryWorktreeRecords, type WorktreeRecords } from "../worktrees/worktreeRecords.js"
import { createOpenLinks, type OpenLinks } from "../core/openLinks.js"
import { registerOpenPathRoute, type Launcher } from "../shell/openPath.js"
import type { EditorFinder } from "../shell/vsCode.js"
import { COOKIE_NAME, FULL_DENIED_ROUTES, registerSessionGate, TOKEN_ROUTES, type SignIn } from "./sessionGate.js"
import { pendingFollowUps, registerStateRoutes } from "./stateRoutes.js"
import { registerKitRoutes } from "../kit/kitRoutes.js"
import { createChangeCheck, createStateEvents, DESK_OWNER } from "./stateEvents.js"
import { createPresence } from "../core/presence.js"
import { presenceClient, registerPresenceRoutes } from "./presenceRoutes.js"
import { DESK_DEVICE_NAME } from "../../shared/presence.js"
import { registerProfileRoutes } from "../settings/profileRoutes.js"
import { registerBugReportRoutes } from "../core/bugReportRoutes.js"
import type { BugReports } from "../core/bugReport.js"
import { createSharedGuard } from "../engine/sharedGuard.js"
import { runFreshUnderGuard } from "../engine/freshGuard.js"
import { registerLeadMessagesRoutes } from "../lead/leadMessagesRoutes.js"
import { createTalkWaits, registerTalkRoutes } from "../lead/talkRoutes.js"
import { registerRepoTrustRoutes } from "../repos/repoTrustRoutes.js"
import { repoStanding } from "../lead/repoStanding.js"
import { createCloneApprovals } from "../repos/repoTrust.js"
import { createCloneSources, recordedSource, createGhLogin, gitRemoteOf, createNewRepoTrust } from "../repos/repoTrustPolicy.js"
import type { TrustedOrgs } from "../repos/trustedOrgs.js"
import type { ApprovedFolders } from "../repos/approvedFolders.js"
import { registerApprovedFolderRoutes } from "../repos/approvedFolderRoutes.js"
import { defaultRules } from "../repos/outsideFolders.js"
import { leadLimitsOf } from "../lead/leadLimits.js"
import { createCloneJobs } from "../repos/cloneJobs.js"
import { createCloner, repoPresent, type ManagedWorkspace } from "../repos/managedRepo.js"
import { isPlainSpaceFolder } from "../spaces/folderSpaces.js"
import { followPickups, storePickups } from "../engine/pickups.js"
import { createSendPath } from "../engine/sendPath.js"
import { createCompactionSave, type CompactionSave } from "../handover/compactionSave.js"
import { saveNotebookTool } from "../agentTools/saveNotebookTool.js"
import { MAX_TEXT_LENGTH, registerMessageRoutes } from "../messages/messageRoutes.js"
import { createStartSteps, registerStartRoutes } from "../spaces/startRoutes.js"
import { registerRepoRoutes } from "../repos/repoRoutes.js"
import { registerPermissionRoutes, type PermissionRouteDeps } from "../permissions/permissionRoutes.js"
import { registerSetupRoutes, type SetupDeps } from "../settings/setupRoutes.js"
import { registerInstallRoutes, type InstallRouteDeps } from "../install/installRoutes.js"
import type { ActivityLog } from "../messages/activityLog.js"
import { registerActivityRoutes } from "../messages/activityRoutes.js"
import { cachedMergeCheck } from "../usage/costReadout.js"
import type { EngineEvents } from "../engine/engineEvents.js"
import { storeEngineReplies } from "../engine/engineReplies.js"
import { agentAsks, createOpenSteps, trackEngineTodos } from "../agentTools/stallWatch.js"
import { createStepNudger, STEPS_NUDGE_TEXT } from "../engine/stepNudge.js"
import { createBusyCheck, createBusyGuard } from "../engine/leadBusy.js"
import type { StepStore } from "../agentTools/stepStore.js"
import { createSpaceAutoLinks } from "../spaces/spaceAutoLinks.js"
import { createReposOf } from "../repos/spaceRepos.js"
import { createPrClaims, type PrClaims } from "../spaces/prClaims.js"
import { createPrWatchList, type PrWatchList } from "../spaces/prWatchList.js"
import type { PostedBook } from "../prs/postedComments.js"
import { dropFinished, registerFinishRoutes, type FinishDeps } from "../spaces/finishRoutes.js"
import { createSpaceStatus, noSpaceStatus } from "../spaces/spaceStatus.js"
import type { GhRunner } from "../core/gh.js"
import { redactSecrets } from "../messages/activityLog.js"
import { adapterFor, effortOption, modelOption, canWorkInFolder, leadConnectorsNote, knownKinds, leadIsHeld, planAccounts, savedRunArgs, startKinds, worktreeIncludeFile } from "../engine/adapters.js"
import { createPlaceSwitches, type PlaceDeps } from "../engine/placeRoutes.js"
import type { PlaceSwitch } from "../handover/handover.js"
import { freshFolder } from "../handover/freshStart.js"
import { isDirectory } from "../core/folders.js"
import { copyIntoWorktree, includedFiles, mainCheckout } from "../worktrees/worktreeFiles.js"
import { registerSharedCloneRoutes } from "../repos/sharedCloneRoutes.js"
import { createDeferredWorktrees } from "../worktrees/deferredWorktree.js"
import { registerStartInMainRoutes } from "../spaces/startInMainRoutes.js"
import { registerWorktreeHookRoutes } from "../engine/claude/worktreeHookRoutes.js"
import type { GitRunner } from "../core/git.js"
import { createSetupRunner, type RunSetup } from "../worktrees/setupCommand.js"
import { createSetupGate } from "../worktrees/worktreeSetupRun.js"
import { registerWorktreeSetupRoutes } from "../worktrees/worktreeSetupRoutes.js"
import { registerPermissionModeRoutes } from "../permissions/permissionModeRoutes.js"
import { registerSettingsRoutes } from "../settings/settingsRoutes.js"
import { registerAccountRoutes, type AccountTools } from "../usage/accountRoutes.js"
import type { AccountProcesses } from "../usage/accountLogin.js"
import { withUsageNote } from "../usage/accountStatus.js"
import { pickFoundFolders, type HomeEntry } from "../usage/foundFolders.js"
import { signInShell } from "../../shared/accounts.js"
import type { TerminalResult } from "../shell/terminalWindow.js"
import type { AccountsStore } from "../usage/accountsStore.js"
import { agentAccount, type AgentAccountView } from "../usage/agentAccounts.js"
import { accountChoiceView } from "../usage/accountChoice.js"
import { ownLoginFacts } from "./ownLoginFacts.js"
import { shownAccounts } from "../usage/shownAccounts.js"
import { resolveLeadEngine, type LeadFacts } from "../settings/leadEngine.js"
import { registerLeadEngineRoutes } from "../settings/leadEngineRoutes.js"
import { leadFacts } from "../settings/leadFacts.js"
import type { LeadEngineStore } from "../settings/leadEngineStore.js"
import { registerProviderRoutes, startProvider } from "../settings/providerRoutes.js"
import type { ProvidersStore } from "../settings/providersStore.js"
import { deliverOneHeld, type HeldPrompts, type RefusedStarts } from "../updates/heldPrompts.js"
import { settleOutbox, type Outbox } from "../restart/outbox.js"
import { cutOffNotice, tellCutOff, type CutOff, type CutOffEntry, type NotTold } from "../restart/cutOff.js"
import { createSelfUpdate, RESTART_WAIT_MS, type SelfUpdate, type SelfUpdateDeps } from "../updates/selfUpdate.js"
import { registerRestartRoute, registerUpdateRoutes } from "../updates/updateRoutes.js"
import type { SettingsService } from "../settings/settingsService.js"
import { registerSpaceLimitsRoutes } from "../spaces/spaceLimitsRoutes.js"
import { registerRoleModelRoutes } from "../spaces/roleModelRoutes.js"
import type { SpendCap } from "../usage/spendCap.js"
import { registerSpendCapRoutes } from "../usage/spendCapRoutes.js"
import { registerSpendLimitRoutes } from "../usage/spendLimitRoutes.js"
import { registerLimitsHistoryRoutes } from "../usage/limitsHistoryRoutes.js"
import type { LimitsHistory } from "../usage/limitsHistory.js"
import { checkSettingValue, LEAD_BUSY_SECONDS_DEFAULT, SETTING_DEFAULTS, speechRuntimeOn } from "../../shared/got6Settings.js"
import { registerExtraReposRoutes } from "../repos/extraReposRoutes.js"
import { attachExtraRepo, createExtraAttacher, type AttachDeps } from "../repos/attachExtraRepo.js"
import { extraWorktreesText } from "../worktrees/extraWorktrees.js"
import { createIntegrationGrants } from "../extensions/integrationGrants.js"
import type { Extensions } from "../extensions/extensions.js"
import { registerExtensionRoutes } from "../extensions/extensionRoutes.js"
import { createMemoryFolderAgents, type FolderAgents } from "../worktrees/folderAgents.js"
import { agentRepos, createFolderGuard } from "../worktrees/folderGuard.js"
import { createFolderWorktrees, worktreeMcpTool } from "../worktrees/folderWorktrees.js"
import type { McpTool } from "../permissions/permissionMcp.js"
import type { CommandRunner } from "../lead/commandRunner.js"
import type { SearchRunner } from "../lead/searchRunner.js"
import type { PermissionAskOptions } from "../permissions/permissions.js"
import type { PermissionAsk } from "../engine/headless.js"
import { createCloneFetcher, type FetchOutcome } from "../repos/cloneFetch.js"
import { repoStatusText, unrecordedRepoText } from "../lead/leadRepoText.js"
import { createRepoFacts } from "../lead/leadRepoFacts.js"
import { createMemoryRepoRecords, repoLabel, type RepoRecords } from "../repos/repoRecords.js"
import { registerSpaceRepoRoutes } from "../repos/spaceRepoRoutes.js"
import { registerRepoNamesRoutes } from "../repos/repoNamesRoutes.js"
import { foldersHolding, registerCommitCheckRoutes } from "../repos/commitCheckRoutes.js"
import { registerDesignPageRoute } from "../previews/designPageRoutes.js"
import type { GuardAction } from "../worktrees/writeGuard.js"
import { createShellFolders, onlyWorktree } from "../shell/shellFolders.js"
import { registerShellRoutes } from "../shell/shellRoutes.js"
import { registerLeftoverRoutes } from "../processes/leftoverRoutes.js"
import type { Leftovers } from "../processes/leftovers.js"
import type { Resources } from "../usage/resources.js"
import { lowResourcesLine, realMachineLoad, type MachineLoad } from "../usage/lowResources.js"
import type { ShellRuns } from "../shell/shellRuns.js"
import type { LeadDesk } from "../lead/leadDesk.js"
import type { NewDecision } from "../../shared/leadDesk.js"
import type { LeadDone } from "../lead/leadDone.js"
import { agentTarget } from "../../shared/leadDone.js"
import type { WakeStore } from "../lead/leadWakeStore.js"
import type { LeadQueueStore } from "../lead/leadQueue.js"
import { createLeadPlans, type LeadPlansStore } from "../lead/leadPlans.js"
import { createLimitWaits, type LimitWaitStore } from "../engine/limitWait.js"
import { registerLimitWaitRoutes } from "./limitWaitRoutes.js"
import type { PrSnapshotStore } from "../prs/prSnapshotStore.js"
import { leadQuietStart } from "../lead/leadRestart.js"
import { agentOutcome, agentReportLine, parseRunView, runViewArgs } from "../lead/followUpWatch.js"
import { createScheduler, type Scheduler } from "../lead/scheduler.js"
import type { FollowAgent, FollowUpInput, LeadNotice } from "../../shared/followUp.js"
import { registerScheduleRoutes } from "../lead/scheduleRoutes.js"
import type { ScheduleStore } from "../lead/scheduleStore.js"
import type { CustomThemes } from "../settings/customThemes.js"
import { registerVoiceRoutes } from "../settings/voiceRoutes.js"
import type { VoiceModels } from "../settings/voiceModels.js"
import { registerThemeRoutes } from "../settings/themeRoutes.js"
import { registerOwnerProfileRoutes } from "../settings/ownerProfileRoutes.js"
import type { OwnerProfileStore } from "../settings/ownerProfileStore.js"
import { registerStyleNotesRoutes } from "../settings/styleNotesRoutes.js"
import type { StyleNotes } from "../settings/styleNotes.js"
import { inGot6Turn, takesLeadMessage } from "../../shared/agentIdle.js"
import type { RecordSpace } from "../lead/recordSearch.js"
import { createLeadDeskRuntime, registerLeadDeskRoutes } from "../lead/leadDeskRoutes.js"
import type { ResearchStore } from "../lead/researchStore.js"
import { readResearchNotes, researchModelChoices } from "../lead/researchFiles.js"
import { registerResearchRoutes } from "../lead/researchRoutes.js"
import { DEFAULT_BUDGET, presetResearch, type ResearchBudget } from "../../shared/research.js"
import { registerProofRoute } from "../lead/proofRoute.js"
import { leadAgentCap, type ManageApi, type RouteCall } from "../lead/leadAgents.js"
import { accountDefaultFolder, accountNote, accountFolderLabel, accountKinds, accountLoginRun, accountSignIn, accountStatusRun, hasGot6Tools } from "../engine/adapters.js"
import { acknowledgedIds } from "../../shared/needsYou.js"
import { createHandovers } from "../handover/handover.js"
import { buildWaitNote, lastAskOf, lastReplyOf, waitReason } from "../handover/waitNote.js"
import { readGitFacts, readPrFacts } from "../handover/waitNoteRead.js"
import { prUrlsIn } from "../../shared/prWatch.js"
import { createHibernator, hibernateDelay, HIBERNATE_DEFAULT_MINUTES } from "../engine/hibernate.js"
import { hibernatedTotal } from "./appState.js"
import { autoHandoverPercent, HANDOVER_MARK_PERCENT, shouldAutoHandover } from "../handover/autoHandover.js"
import { compactContext, createCompactHook } from "../engine/claude/compactHook.js"
import { registerCompactHookRoutes } from "../engine/claude/compactHookRoutes.js"
import { registerDeniedHookRoutes } from "../engine/claude/deniedHookRoutes.js"
import { createCommandQueue, defaultSlots, type CommandQueue } from "../gates/commandQueue.js"
import { registerQueueCancelRoute, registerQueueHookRoutes } from "../engine/claude/queueHookRoutes.js"
import { availableParallelism } from "node:os"
import { registerHandoverRoutes } from "../handover/handoverRoutes.js"
import { registerWorkflowRoutes } from "../spaces/workflowRoutes.js"
import { registerGateRoutes } from "../gates/gateRoutes.js"
import { reportGateTool } from "../gates/gateTools.js"
import type { GateStore } from "../gates/gateStore.js"
import { createQualityGate, raiseCardWhenDone } from "../gates/qualityGate.js"
import type { PageChecker } from "../gates/visualBrowser.js"
import { createVisualGate, sendToSame, type VisualGate } from "../gates/visualGate.js"
import { registerVisualRoutes } from "../gates/visualRoutes.js"
import type { VisualStore } from "../gates/visualStore.js"
import { htmlAllowed } from "../previews/missingPath.js"
import { healthOfBranch } from "../../shared/prCard.js"
import { memoryNotebooks, type Notebooks } from "../handover/notebooks.js"
import { cardEntry, handoverDecisionsText, parseEntries, recentDecisionsText } from "../spaces/decisionLog.js"
import { createRecordLimiter, recordDecisionTool, type RecordedEntry } from "../agentTools/decisionTools.js"
import type { PrRef } from "../../shared/prWatch.js"
import { parsePrFacts, prInlineArgs, prViewArgs } from "../prs/prFacts.js"
import { createSeenBook } from "../prs/prSeen.js"
import { prTools, readPrWith } from "../agentTools/prTools.js"
import { registerJiraRoutes } from "../connectors/jira/jiraRoutes.js"
import { jiraToolsNow, type JiraFetch, type JiraStore } from "../connectors/jira/index.js"
import { createStepBook, reportStepsTool } from "../agentTools/stepTools.js"
import { createArtifactBook, showArtifactTool } from "../agentTools/artifactTools.js"
import { createMemoryArtifactStore, type ArtifactStore } from "../agentTools/artifactStore.js"
import { registerArtifactRoutes } from "../agentTools/artifactRoutes.js"
import { isNotebookReply, notebookFromReply, sessionStartedAt } from "../handover/handoverText.js"
import { PAUSED_TEXT } from "../lead/leadTools.js"
import { agentConnectorsText, connectorsLine } from "../lead/leadConnectors.js"
import { artifactsStatusText, recentArtifactLinks } from "../../shared/artifactLinks.js"
import { accountsLine, spaceAccountText, type LeadAccountKind } from "../lead/leadAccounts.js"
import { LEAD_HEADER } from "../core/leadHeader.js"
import { memorySpaceDecisions, type SpaceDecisions } from "../spaces/spaceDecisions.js"
import { got6Origins, previewRootsOf, registerHtmlPreviewRoute } from "../previews/htmlPreviewRoutes.js"
import { registerArtifactPreviewRoute } from "../previews/artifactPreviewRoutes.js"
import { registerDevicePreviewRoute } from "../previews/devicePreviewRoute.js"
import { registerLocalImageRoute } from "../previews/localImageRoutes.js"
import { registerMdPreviewRoute } from "../previews/mdPreviewRoutes.js"
import { createPreviewServer, createPreviewTokens } from "../previews/previewServer.js"
import { deviceFrameSources, NO_DEVICE_PREVIEWS, previewFrameAncestors, type DevicePreviewConfig } from "../previews/devicePreviews.js"
import type { NetworkInterfaceInfo } from "node:os"
import { createDeviceGate, trackRoutes } from "../phone/deviceGate.js"
import { createDeviceListener } from "../phone/deviceListener.js"
import type { PhoneStore } from "../phone/deviceStore.js"
import { createPairing, type Pairing } from "../phone/pairing.js"
import { registerPhoneRoutes } from "../phone/phoneRoutes.js"
import type { PingFetch, TailscaleStatusRunner } from "../phone/tailscale.js"
import type { HostSetup } from "../../shared/phoneServe.js"
import { phoneDecisions, phoneMessages, phoneSets, type PhoneLeadView } from "../../shared/phone.js"

// How often the device listener is checked against codes and sessions that ended.
const PHONE_SETTLE_MS = 30_000

export interface AppDeps {
  engine: Engine
  // The guidance an agent's last run start was told (the prompt view); absent: not shown.
  guidanceSent?: (paneId: string) => string | null
  store: Store
  poller: { current(): EngineSnapshot | null; shown?(): EngineSnapshot | null; tick(): Promise<EngineSnapshot | null>; onTick?(listener: (snapshot: EngineSnapshot) => Promise<void>): void }
  spaceHomes: SpaceHomes
  profile: Profile
  sessionKey: string
  // The session cookie's name; per data folder in real use, so instances don't sign each other out.
  cookieName?: string
  hookToken: string
  // What each engine reported at its runs' start, for the / list.
  engineCommands?: EngineCommandList
  // What running Claude Code agents reported about their connectors (sources only), for Settings > Connections.
  connections?: ConnectionsStore
  webRoot: string | null
  // Reads CHANGELOG.md for What's new; defaults to the install folder's own file.
  changelog?: ChangelogReader
  subagents?: SubagentTracker
  usage?: UsageTracker
  // The account limits kept over time (limits-history.jsonl); absent: the history route is not there.
  limitsHistory?: Pick<LimitsHistory, "read">
  formerNames?: FormerNames
  agentSettings?: AgentSettings
  standups?: StandupLimiter
  openLinks?: OpenLinks
  // Where `got6 open` links go; without it, that route does not exist.
  signIn?: SignIn
  // Attached images; without it, uploads and messages with images are refused.
  images?: ImageStore
  // Shows a local folder or file in the file manager; without it, /api/open-path does not exist.
  launch?: Launcher
  // Finds VS Code for "Open in VS Code"; without it, that action answers editor_not_found.
  findEditor?: EditorFinder
  worktrees?: WorktreeRecords
  worktreeCleaner?: WorktreeCleaner
  // Sidebar sections; kept in memory only when not given.
  spaceGroups?: SpaceGroups
  // When each space was last seen; kept in memory only when not given.
  readState?: ReadStateStore
  // Each live agent's checkout, cached per folder.
  agentFolders?: AgentFolders
  // Open PRs for the agents' branches; none are looked up when not given.
  agentPrs?: AgentPrs
  // gh for the PR states that keep space topics current; no lookups when not given.
  prStatusGh?: GhRunner
  // The last look at each PR, kept across a restart; in memory only when not given.
  prSnapshots?: PrSnapshotStore
  // The GitHub comments Got6's agents posted (postedComments.ts); the PR watch keeps those quiet.
  prPosted?: Pick<PostedBook, "has">
  // The PRs agents were tasked with or pushed, kept apart from the space's Links.
  prWatch?: PrWatchList
  // Epoch ms; for note times.
  now?: () => number
  // Finds a skill an extension action names, for an agent kind; that kind's adapter when not given.
  skillCommand?: (kind: string, name: string) => Promise<string | null>
  // The folder Got6 owns: clones and new projects. Without it, /api/repos/clone does not exist and a new space needs a folder.
  managed?: ManagedWorkspace
  // Permission prompts from agents Got6 runs itself; without it, those routes do not exist.
  permissions?: PermissionRouteDeps
  // Runs the held lead's run_command; without it (or without permissions) that tool does not exist.
  commandRunner?: CommandRunner
  // Runs the held lead's web_search; without it (or without permissions) that tool does not exist.
  searchRunner?: SearchRunner
  // First-run setup; without it, those routes do not exist.
  setup?: SetupDeps
  // The "What it did" logs of agents Got6 runs itself; without it, those routes ("What it did", the agent's screen) do not exist.
  activity?: Pick<ActivityLog, "read" | "lines" | "summaries">
  // Replies the engine pushes are stored. Without it, none are stored here.
  replies?: { events: Pick<EngineEvents, "subscribe">; linked?: (paneId: string, turnId: string, messageId: string) => void }
  // Reads each agent's changes with git; real git when not given.
  changes?: ChangesReader
  // Quality gate results and settings; without it, those routes and the report_gate tool do not exist.
  gateStore?: GateStore
  // The visual check of linked HTML pages; without both, no page is checked and no link is held.
  visualCheck?: { store: VisualStore; checker: PageChecker }
  // Runs a space's setup command in a new worktree; a real shell when not given.
  runSetup?: RunSetup
  // Git for worktree setup; real git when not given.
  git?: GitRunner
  // Waits between checks for a new worktree; a timer when not given.
  setupWait?: (ms: number) => Promise<void>
  // Whether an agent kind's guard and enter hooks are in place, so it may start in the main checkout; never when not given.
  worktreeHooksReady?: (kind: string) => Promise<boolean>
  // Extensions (beta); without it, those routes do not exist.
  extensions?: Extensions
  // Live updates for open pages (GET /api/events); one is made when not given.
  stateEvents?: ReturnType<typeof createStateEvents>
  // Repos attached to plain-folder spaces, and those spaces' agents with their worktrees; kept in memory only when not given.
  repoRecords?: RepoRecords
  folderAgents?: FolderAgents
  // `git fetch origin` in a shared clone, network-pinned; true when it worked. Without it, clones are never fetched.
  fetchClone?: (folder: string) => Promise<FetchOutcome>
  // "!command" runs from the message box; without it, those routes do not exist.
  shellRuns?: ShellRuns
  // Processes agents left running; without it, those routes do not exist.
  leftovers?: Leftovers
  resources?: Resources
  // This computer's free memory and load; the real one when left out.
  machineLoad?: () => MachineLoad
  // Lead desk; without it, those routes do not exist.
  leadDesk?: LeadDesk
  // The lead's own notes by its saved id, for its first message; none when not given.
  leadMemory?: (id: string | null) => Promise<string>
  // The lead's Done feed; nothing is logged without it.
  leadDone?: LeadDone
  // The lead wake's held state across a restart; kept in memory only when not given.
  leadWakeState?: WakeStore
  // The lead's held messages across a restart; kept in memory only when not given.
  leadQueue?: LeadQueueStore
  // The lead's plans per space (lead-plans.json); without it they last until Got6 stops.
  leadPlans?: LeadPlansStore
  // Agents waiting for their usage limit to reset, across a restart; kept in memory only when not given.
  limitWaits?: LimitWaitStore
  // Agents' step lists across a restart and new sessions; kept in memory only when not given.
  stepStore?: StepStore
  // Structured artifacts (show_artifact); kept in memory only when not given.
  artifactStore?: ArtifactStore
  // Scheduler: the jobs file; with the Lead desk, jobs wake the lead. Without either, no scheduler.
  schedule?: ScheduleStore
  // The owner's own colour themes; the lead's make_theme saves drafts here. Without it, no theme routes and no tool.
  customThemes?: CustomThemes
  voiceModels?: VoiceModels
  styleNotes?: StyleNotes
  // The owner profile and the first-run greeting mark; without it no routes and no set_owner_profile tool.
  ownerProfile?: OwnerProfileStore
  // Each agent's notebook for a handover to a fresh session; kept in memory only when not given.
  notebooks?: Notebooks
  // How long a handover waits for the notebook reply; about 5 minutes when not given.
  handoverWaitMs?: number
  // Each space's decisions file; kept in memory only when not given.
  decisions?: SpaceDecisions
  // The Settings page and the values runs read; without it, those routes do not exist and the defaults apply.
  got6Settings?: SettingsService
  // GitHub orgs whose repos start trusted in a new space; without it, only the owner's own login counts.
  trustedOrgs?: TrustedOrgs
  // Folders outside the managed root the owner approved, and the data folder (never approved itself); without it, such a folder is refused.
  // The data folder, for the lead's record search (decisions, notebook, memory); git is only given in tests. Without it the lead has no search_record.
  record?: { dataDir: string; git?: BoundedGitRunner }
  approvedFolders?: { store: ApprovedFolders; dataDir: string; keep?: readonly string[] }
  // The heavy-command queue; one is made when not given.
  commandQueue?: CommandQueue
  // Spending warning: new heads-ups for the lead from each poll.
  spendingNotices?: (snapshot: EngineSnapshot) => string[]
  // The spend cap: pauses an agent at its daily token cap and raises a card on the deck.
  spendCap?: SpendCap
  // Research first (research.json); without it start_agent starts straight away and the routes say off.
  research?: ResearchStore
  // Multiple accounts (beta); without it, those routes do not exist.
  accounts?: AccountsStore
  accountsChanged?: () => void
  // Multiple accounts' "Sign in": opens a terminal window on this computer. Absent: the page only shows the line to copy.
  openTerminal?: (run: { command: string; env: Record<string, string> }) => Promise<TerminalResult>
  // Setup's "Install" for an agent CLI (PC only). Absent: those routes do not exist.
  install?: Pick<InstallRouteDeps, "installer" | "signInRun">
  // Multiple accounts' browser sign-in, who is signed in, and found login folders. Absent: none of them.
  accountTools?: {
    processes: AccountProcesses
    // The plan-usage source's read-only "signed in?" check with this env; null when it cannot tell (macOS Keychain).
    usageSignedIn?: (kind: string, env: Record<string, string>) => Promise<boolean | null>
    homeEntries: () => Promise<HomeEntry[]>
    dataDir: string
    homedir: string
    platform: NodeJS.Platform
  }
  // API providers (beta); without it, those routes do not exist.
  providers?: ProvidersStore
  // The Jira connector: its sign-in (off until a token is pasted) and the HTTP layer it calls with (a fake in tests).
  jira?: { store: JiraStore; fetch?: JiraFetch }
  // What runs the lead (Settings); without it the lead runs as before: the first kind that can lead.
  leadEngine?: { store: LeadEngineStore; facts: () => LeadFacts }
  // Presets (server/presets/presetStore.ts); absent: the space's role choices as before, no preset routes.
  presets?: PresetStore
  // The kinds the model picker offers; startKinds (the installed ones) when not given. Tests pass their own.
  placeKinds?: () => readonly string[]
  // Every kind the picker names, installed or not; knownKinds when not given, none when placeKinds is given (tests).
  placeAllKinds?: () => readonly string[]
  // Report a bug (and the lead's bug-report draft); without it those routes and tools do not exist.
  bugReports?: BugReports
  // Loopback host for the HTML preview listener; one host, no fallback: 127.0.0.2 (127.0.0.1 on macOS) when not given.
  previewHosts?: string[]
  // How other devices reach previews: a public preview origin and an extra frame ancestor. Unset: previews only on the PC.
  devicePreviews?: () => DevicePreviewConfig
  // Update when idle and the update notice; without it, those routes do not exist and nothing is held.
  // checkEveryMs: check now and then this often; no checks by themselves when not given.
  updates?: Omit<SelfUpdateDeps, "heldCount" | "allIdle" | "busy" | "deliver"> & { held: HeldPrompts; checkEveryMs?: number }
  // How long `got6 restart` and the lead's restart wait for the others to be free; RESTART_WAIT_MS when not given.
  restartWaitMs?: number
  // What a stop cut off: prompts on their way (restart/outbox.ts) and agents that were working (restart/cutOff.ts).
  restart?: { outbox: Outbox; cutOff: CutOff; log?: (line: string) => void }
  // Phone access (opt-in): a second listener on one private address, Lead only. Without it there is no such listener.
  // allowAddress and portFor are for tests: two listeners on loopback.
  // servePorts, portFree, tailscale and ping are for tests too: no real `tailscale` and no network.
  phone?: {
    store: PhoneStore
    interfaces: () => NodeJS.Dict<NetworkInterfaceInfo[]>
    pairing?: Pairing
    allowAddress?: (address: string) => boolean
    portFor?: (port: number) => number
    now?: () => number
    servePorts?: readonly number[]
    portFree?: (port: number) => Promise<boolean>
    tailscale?: TailscaleStatusRunner
    hostSetup?: () => Promise<HostSetup>
    ping?: PingFetch
  }
}

type SnapshotAgent = EngineSnapshot["agents"][number]

// The composition root: builds the shared pieces and registers every route module.
// How often the scheduler looks for due jobs.
const SCHEDULE_CHECK_MS = 60_000
const BUSY_CHECK_MS = 2000

// The providers store as the model picker reads it: names, types and flags only, never a key.
const placeProviders = (store: ProvidersStore): NonNullable<PlaceDeps["providers"]> => ({
  list: () => store.view().map((view) => ({ id: view.id, shown: view.shown, type: view.type, enabled: view.config.enabled, ready: store.ready(view.id), model: view.config.model })),
  startedProvider: (agent) => store.startedProvider(agent),
  agentModel: (agent) => store.agentModel(agent),
  switchAgent: (agent, id, model) => store.switchAgent(agent, id, model),
})

const defaultLeadFacts = (): LeadFacts => leadFacts({ loginWorks: async () => null, providerReady: () => false })

export function buildApp(deps: AppDeps): FastifyInstance {
  const { engine, store, poller, spaceHomes, profile, sessionKey, hookToken, webRoot } = deps
  const subagents = deps.subagents ?? createSubagentTracker()
  const usage = deps.usage ?? createUsageTracker()
  const settings = deps.agentSettings ?? createMemoryAgentSettings()
  const groups = deps.spaceGroups ?? createMemorySpaceGroups()
  const readState = deps.readState ?? createMemoryReadState()
  const agentFolders = deps.agentFolders ?? createAgentFolders()
  const agentPrs = deps.agentPrs ?? noAgentPrs
  const now = deps.now ?? Date.now
  const openLinks = deps.openLinks ?? createOpenLinks()
  // Panes whose model is being switched right now.
  const switching = new Set<string>()
  const worktrees = deps.worktrees ?? createMemoryWorktreeRecords()
  const worktreeCleaner = deps.worktreeCleaner ?? createWorktreeCleaner(runGit)
  // The desk's lead, as it stands now.
  const isDeskLead = (agent: SnapshotAgent): boolean => {
    const data = deps.leadDesk?.data()
    return data !== undefined && data.paneId === agent.paneId && data.workspaceId === agent.workspaceId
  }
  const instructionOf = (agent: SnapshotAgent): string | null => instructionFor(settings.delegate(agent), !isDeskLead(agent))
  const homes = createHomeResolver(spaceHomes, { managedRoot: deps.managed?.root })
  const repoRecords = deps.repoRecords ?? createMemoryRepoRecords()
  const repoFacts = createRepoFacts(deps.git ?? runGit)
  // The repo records that cover a space: the attached ones, else the record at its home folder.
  const recordsOf = (space: EngineSpace) => {
    const home = spaceHomes.get(space)
    const attached = repoRecords.attached(space.id)
    return attached.length > 0 ? attached : repoRecords.all().filter((repo) => home !== null && repo.path === home)
  }
  // What Got6's records say of the repos and spaces, for run_command's Auto list (repoStanding.ts). Read at each call.
  const standingFacts = (): Parameters<typeof repoStanding>[1] => ({
    spaces: () => (poller.current()?.spaces ?? []).map((space) => ({ id: space.id, home: spaceHomes.get(space), extraRepos: spaceHomes.extraRepos(space), trusted: spaceHomes.trusted(space), mode: spaceHomes.permissionMode(space), source: spaceHomes.source(space) })),
    records: () => repoRecords.all().map((record) => ({ path: record.path, ...(record.github === undefined ? {} : { github: record.github }), users: repoRecords.users(record.id) })),
    sourceTrusted: (source) => repoTrust.trusted(source),
  })
  // What the lead sees of a space's repos. With no record, what is on disk is shown, never trusted. Other spaces are named.
  const repoStatus = (space: EngineSpace): string => {
    const records = recordsOf(space)
    if (records.length === 0) {
      const home = spaceHomes.get(space)
      return home === null ? "" : unrecordedRepoText(repoFacts.of(home))
    }
    const labels = new Map((poller.current()?.spaces ?? []).map((other) => [other.id, other.label]))
    const repos = records.map((repo) => ({ name: repoLabel(repo), path: repo.path, sharedWith: repoRecords.users(repo.id).filter((id) => id !== space.id).map((id) => labels.get(id)).filter((label): label is string => label !== undefined) }))
    return repoStatusText(repos, spaceHomes.trusted(space))
  }
  const prepareRepoStatus = async (snapshot: EngineSnapshot): Promise<void> => {
    const folders = snapshot.spaces.flatMap((space) => {
      const home = spaceHomes.get(space)
      return home === null || recordsOf(space).length > 0 ? [] : [home]
    })
    await repoFacts.warm(folders)
  }
  const folderAgents = deps.folderAgents ?? createMemoryFolderAgents()
  const app = Fastify({ logger: false })
  trackRoutes(app)
  const phoneStore = deps.phone?.store
  // The device page's own origin counts as the frame ancestor, so a public preview origin equal to it is refused.
  const devicePreviews = (): DevicePreviewConfig => {
    const config = deps.devicePreviews?.() ?? NO_DEVICE_PREVIEWS
    return { ...config, frameAncestor: config.frameAncestor ?? deviceListener?.expected()?.origin ?? null }
  }
  const deviceListener = phoneStore ? createDeviceListener(() => app.routing, { allowAddress: deps.phone?.allowAddress }) : null
  const deviceGate = phoneStore && deviceListener ? createDeviceGate({ listener: deviceListener, store: phoneStore, cookieName: `${deps.cookieName ?? COOKIE_NAME}_device`, now: deps.phone?.now ?? now, fullDenied: FULL_DENIED_ROUTES, frameSources: () => ["'self'", ...deviceFrameSources(devicePreviews())], voiceOn: () => speechRuntimeOn((id) => deps.got6Settings?.value(id)) }) : undefined

  const startContext = createStartContext(now)
  const notebooks = deps.notebooks ?? memoryNotebooks()
  const leadLimits = leadLimitsOf(() => deps.leadDesk?.data().paneId ?? null)
  // Each space's decisions file: cards the owner answered and record_decision calls.
  const decisions = deps.decisions ?? memorySpaceDecisions(deps.managed?.root)
  const recordLimiter = createRecordLimiter(now)
  const artifactStore = deps.artifactStore ?? createMemoryArtifactStore()
  const artifactBook = createArtifactBook(now)
  const stepBook = createStepBook(now, deps.stepStore && { initial: deps.stepStore.initial.lists, save: deps.stepStore.saveList })
  const deskWorkspaceId = (): string | null => deps.leadDesk?.data().workspaceId ?? null
  const decisionsFileOf = (workspaceId: string): string | null => {
    const space = poller.current()?.spaces.find((candidate) => candidate.id === workspaceId)
    return space ? decisions.fileFor(space.id, spaceHomes.get(space)) : null
  }
  const recordDecision = async ({ workspaceId, ...entry }: RecordedEntry): Promise<string> => {
    const file = decisionsFileOf(workspaceId)
    if (file === null) throw new Error("no_space")
    await decisions.append(file, { ...entry, at: new Date(now()) })
    return file
  }
  // A handover's first message carries the decisions since its old session started (that start, per pane); the start
  // context that goes with it then lists only older ones, so none is sent twice. Cleared on each fresh start.
  const handedDecisions = new Map<string, number>()
  // The last decisions for a new agent's first prompt; never for the desk.
  const decisionsOf = (agent: SnapshotAgent): string | null => {
    const before = handedDecisions.get(agent.paneId) ?? null
    handedDecisions.delete(agent.paneId)
    if (agent.workspaceId === deskWorkspaceId()) return null
    const file = decisionsFileOf(agent.workspaceId)
    return decisionsContextText(file === null ? null : recentDecisionsText(decisions.readNow(file), file, before), hasGot6Tools(agent.agentType))
  }
  const spaceContextOf = (agent: SnapshotAgent): string | null => {
    const space = poller.current()?.spaces.find((candidate) => candidate.id === agent.workspaceId)
    const record = worktrees.find(agent)
    const enter = record?.deferred && record.enteredAt === undefined ? (adapterFor(agent.agentType)?.enterWorktreeText?.(record.name) ?? null) : null
    const folder = folderAgents.find(agent)
    const folderText = folder === null ? null : folderSpaceText(agentRepos(folder, repoRecords).map(({ repo }) => ({ name: repoLabel(repo), path: repo.path })), adapterFor(agent.agentType)?.worktreeToolText?.() ?? null)
    const parts = [leadRuntime?.introOf(agent.paneId, deps.providers?.startedProvider(agent) != null) ?? null, space ? spaceContextText(space.label, spaceHomes.promptAbout(space)) : null, decisionsOf(agent), enter, extraWorktreesText(record), folderText, record === null && folder === null ? null : NO_NESTED_CLONES]
    const text = parts.filter((part) => part !== null).join("\n\n")
    return text === "" ? null : text
  }

  const findAgent = (paneId: string): SnapshotAgent | undefined =>
    poller.current()?.agents.find((agent) => agent.paneId === paneId)
  const formerNames = deps.formerNames ?? createFormerNames()
  const { guard, withFreshSnapshot, withStandupGuard } = createSharedGuard(poller)

  // Called without awaiting first, a note is queued in call order. A lost note only loses the channel line.
  const addNote = async (source: { workspaceId: string; paneId: string; name: string }, text: string, shift = false, leadAction = false, handover?: NoteHandover, job?: NoteJob, limit?: { id: string }): Promise<void> => {
    await store.addNote({ workspaceId: source.workspaceId, paneId: source.paneId, agentName: source.name, text, ...(shift ? { shift: true } : {}), ...(leadAction ? { leadAction: true } : {}), ...(handover === undefined ? {} : { handover }), ...(job === undefined ? {} : { job }), ...(limit === undefined ? {} : { limit }) }, now()).catch(() => undefined)
  }

  // end_agent runs $end's own steps; set once the manage routes are registered below.
  let manage: ManageApi | null = null
  const notReady: ManageApi["endAgent"] = async () => ({ ok: false, status: 503, error: "not_ready" })
  // The lead's start_agent goes through the page's own start route, with its guard and checks, as the owner's request would.
  const ownRoute: RouteCall = async (method, url, body) => {
    const host = "127.0.0.1"
    const headers = { host, origin: `http://${host}`, "sec-fetch-site": "same-origin", "x-standup": "1", [LEAD_HEADER]: "1", cookie: `${deps.cookieName ?? COOKIE_NAME}=${encodeURIComponent(sessionKey)}`, "content-type": "application/json" }
    const response = await app.inject({ method, url, headers, payload: JSON.stringify(body) })
    let parsed: unknown = null
    try {
      parsed = response.body === "" ? null : JSON.parse(response.body)
    } catch {
      parsed = null
    }
    return { status: response.statusCode, body: parsed }
  }

  // The owner's one-time card permissions for the lead to clone a repo.
  const cloneApprovals = createCloneApprovals(now)
  // Multiple accounts as the lead sees them: kinds with added accounts, read fresh; none while the setting is off.
  const leadAccountKinds = (): LeadAccountKind[] => {
    const store = deps.accounts
    if (!store?.enabled()) return []
    return accountKinds().map((kind) => {
      const found = store.kind(kind)
      return { kind, label: adapterFor(kind)?.label ?? kind, defaultId: found.defaultId, accounts: found.accounts.map((a) => ({ id: a.id, label: a.label })) }
    })
  }
  // The same one-time, 24-hour kind of permission, by space id: the lead deleting a space.
  const deleteApprovals = createCloneApprovals(now)
  // The lead's background clones, one per repo; shown in the space header.
  const cloneJobs = createCloneJobs()

  const openSteps = createOpenSteps(now, deps.stepStore && { initial: deps.stepStore.initial.progress, save: deps.stepStore.saveProgress })
  if (deps.replies) trackEngineTodos(deps.replies.events, openSteps)
  // Scheduler: a due job hands its message to the lead through the owner's job path (set once the Lead desk routes exist).
  let scheduled: ((notice: LeadNotice) => Promise<{ ok: true } | { ok: false; reason: string }>) | null = null
  // Follow-ups: an agent's message goes through the lead's send path (set once the runtime exists).
  let followSend: ((to: FollowAgent, text: string) => Promise<{ ok: true } | { ok: false; reason: string }>) | null = null
  // Set once spaceStatus exists (below); the lead's sends use it at call time.
  let prClaims: PrClaims | null = null
  const ghForRuns = deps.prStatusGh
  const leadPlans = createLeadPlans(deps.leadPlans, now)
  const scheduler: Scheduler | null =
    deps.schedule && deps.leadDesk
      ? createScheduler({
          initial: deps.schedule.initial,
          save: deps.schedule.save,
          now,
          fire: async (notice) => (scheduled ? scheduled(notice) : { ok: false, reason: "not_ready" }),
          followUps: {
            agentOutcome: (paneId, since) => agentOutcome(store.all(), paneId, since),
            ...(ghForRuns ? { runView: async (repo: string, runId: string) => { const answer = await ghForRuns(runViewArgs(repo, runId)); return answer.code === 0 ? parseRunView(answer.stdout) : null } } : {}),
            ...(ghForRuns ? { prFacts: async (ref: PrRef) => { const answer = await ghForRuns(prViewArgs(ref)); if (answer.code !== 0) return null; const inline = ref.inline === true ? await ghForRuns(prInlineArgs(ref)).catch(() => null) : null; return parsePrFacts(answer.stdout, inline !== null && inline.code === 0 ? inline.stdout : null) } } : {}),
            sendToAgent: async (to, text) => (followSend ? followSend(to, text) : { ok: false, reason: "not_ready" }),
            leadPaused: () => deps.leadDesk?.data().paused === true,
          },
        })
      : null
  const leadRuntime =
    deps.leadDesk
      ? createLeadDeskRuntime({
          desk: deps.leadDesk,
          ...(deps.restart ? { cutOff: deps.restart.cutOff.paneIds } : {}),
          fileReads: { roots: () => previewRoots(), held: leadIsHeld },
          ...(deps.commandRunner && deps.permissions
            ? (() => {
                const { requests } = deps.permissions
                const runner = deps.commandRunner
                return { runCommands: { runner, program: () => ({ env: process.env, platform: process.platform, execPath: process.execPath }), env: () => process.env, secrets: () => [sessionKey, hookToken, ...(deps.providers?.secretValues() ?? []), ...(deps.jira?.store.secretValues() ?? [])], mode: (space) => (space === null ? "ask" : stricterMode(deps.got6Settings?.value("leadPermissionMode") === "auto" ? "auto" : "ask", spaceHomes.permissionMode(space))), standing: (top) => repoStanding(top, standingFacts()), ask: (paneId: string, ask: PermissionAsk, options: PermissionAskOptions) => requests.ask(paneId, ask, options) } }
              })()
            : {}),
          ...(deps.searchRunner && deps.permissions
            ? (() => {
                const { requests } = deps.permissions
                const runner = deps.searchRunner
                return { webSearches: { runner, args: (agent: EngineSnapshot["agents"][number]) => savedRunArgs(agent.agentType, settings.model(agent), settings.effort(agent)), accountFolder: (paneId: string) => (deps.engine.accountFolderOf ? deps.engine.accountFolderOf(paneId) : null), secrets: () => [sessionKey, hookToken, ...(deps.providers?.secretValues() ?? []), ...(deps.jira?.store.secretValues() ?? [])], ask: (paneId: string, ask: PermissionAsk, options: PermissionAskOptions) => requests.ask(paneId, ask, options) } }
              })()
            : {}),
          ...(deps.spendingNotices ? { spendingNotices: deps.spendingNotices } : {}),
          ...(deps.got6Settings ? { leadMode: () => deps.got6Settings?.value("leadMode") } : {}),
          current: () => poller.current(),
          messages: () => store.all(),
          notes: () => store.notes(),
          secrets: () => [sessionKey, hookToken],
          acknowledged: () => acknowledgedIds(store.reactions()),
          addLeadReaction: async (messageId, emoji) => (await store.addLeadReaction(messageId, emoji)) !== null,
          pending: () => deps.permissions?.requests.pending() ?? [],
          ...(deps.bugReports ? { bugReports: deps.bugReports } : {}),
          addNote,
          leadNote: (source, text) => addNote(source, text, false, true),
          // Called only from the lead's tools, after everything below is built.
          sends: {
            run: runFreshUnderGuard(guard, poller),
            isMine: (agent) => settings.mine(agent),
            isIdle: (agent) => !switching.has(agent.paneId) && idleForOthers(agent),
            // Held while it waits for its usage limit (limitWait.ts); they go once it resets.
            takesMessage: (agent) => !switching.has(agent.paneId) && send.takesMessage(agent) && !handovers.active(agent.paneId) && !limitWaits.holds(agent.paneId),
            leadTakes: (agent) => !limitWaits.holds(agent.paneId) && !switching.has(agent.paneId) && !handovers.active(agent.paneId) && !send.pendingWrites.has(agent.paneId) && takesLeadMessage(agent, adapterFor(agent.agentType)?.takesMidTurn === true && !inGot6Turn(store.all(), agent.paneId)),
            background: (agent) => subagents.running(agent.paneId, agent.sessionId, Date.now()).length > 0 || subagents.shells(agent.paneId, agent.sessionId, Date.now()) > 0,
            permissionModeOf: (agent, space) => leadLimits(agent.paneId)?.mode ?? spaceHomes.permissionMode(space),
            leadMessagesIn: (space) => spaceHomes.leadMessages(space),
            send: async (agent, text, leadName) => {
              const sent = await send.sendPrompt(agent, text, undefined, undefined, false, [], false, leadName)
              // The PRs a task names become this agent's: watched, and their events told to it too.
              if (sent.ok) void prClaims?.taskSent(agent, text, sent.message.id)
              return sent
            },
            workFolder: async (agent) => (await freshFolderOf(agent)) ?? onlyWorktree(folderAgents.find(agent)) ?? agent.cwd,
            wake: (lead, text, tag) => send.sendPrompt(lead, text, undefined, undefined, false, [], false, undefined, [], tag),
            owner: (agent, text) => send.sendPrompt(agent, text, undefined),
            watchdog: (agent, text) => send.sendSystem(agent, text),
            now,
          },
          spaces: {
            groups: (snapshot) => groups.view(snapshot.spaces),
            about: (space) => spaceHomes.about(space),
            attached: (workspaceId) => repoRecords.attached(workspaceId).map((repo) => ({ id: repo.id, name: repoLabel(repo), path: repo.path, ...(repo.github === undefined ? {} : { github: repo.github }) })),
            clones: cloneApprovals,
            deletes: deleteApprovals,
            ...(deps.accounts ? { accounts: leadAccountKinds } : {}),
            // A repo space (not a plain folder) takes Extra repos, on a card. `homes` is built further down; used at call time.
            repoSpace: async (space) => {
              const home = await homes.currentHomeFolder(space, poller.current()?.agents ?? [])
              return !(await isPlainSpaceFolder(deps.managed?.root, home))
            },
            // `clone` is built further down; it is only used when the lead calls attach_repo.
            ...(deps.managed
              ? { background: { jobs: cloneJobs, present: (spec) => repoPresent(deps.managed!.root, spec, deps.managed!.git), clone: async (spec) => (clone ? clone(spec) : ({ ok: false, error: "clone_failed" } as const)) } }
              : {}),
          },
          settingsOf: (agent) => ({ model: settings.model(agent), effort: settings.effort(agent), delegate: settings.delegate(agent) }),
          // Read when status is called, after everything below is built.
          status: {
            prepare: prepareRepoStatus,
            spaceInfo: (space) => ({ repo: repoStatus(space), topic: spaceHomes.about(space).topic, prs: spaceStatus.known(space), account: deps.accounts ? spaceAccountText(leadAccountKinds(), (kind) => deps.accounts?.spaceChoice(space, kind) ?? null) : "" }),
            agentInfo: (agent) => {
              const pr = agentPrs.get(agent.cwd) ?? null
              return { pr: pr === null ? null : `#${pr.number} ${pr.url}${pr.isDraft ? " (draft)" : ""}`, context: usage.usage(agent.paneId, agent.sessionId)?.contextPercent ?? null, limit: limitWaits.view(agent.paneId), connectors: agentConnectorsText(adapterFor(agent.agentType)?.connections ?? null, deps.connections?.of(agent.paneId) ?? null), artifacts: artifactsStatusText(recentArtifactLinks(store.all().flatMap((message) => (message.kind === "reply" && message.paneId === agent.paneId && message.artifacts !== undefined ? [message] : [])))) }
            },
            accounts: () => accountsLine(leadAccountKinds()),
            connectors: () => connectorsLine({ lead: { off: deps.connections?.leadOff() ?? null, found: (() => { const lead = deps.leadDesk?.data().paneId ?? null; return lead === null ? null : (deps.connections?.of(lead) ?? null) })() }, kinds: connectionAdapters().map((adapter) => ({ facts: adapter.facts })) }),
          },
          agents: { cap: () => leadAgentCap(deps.got6Settings?.value("leadMaxAgents")), route: ownRoute, startable: () => SUPPORTED_AGENT_TYPES.filter((kind) => adapterFor(kind)?.available?.() !== false), presetPlace: (spaceId, role) => { const pick = deps.presets?.presetFor(spaceId).roles[role]; return pick === undefined || pick.kind === null ? null : { kind: pick.kind, provider: pick.provider } }, endAgent: () => manage?.endAgent ?? notReady, handoffNotes: async (agent) => (await notebooks.where?.(agent.paneId)) ?? null },
          ...(deps.research
            ? {
                research: {
                  store: deps.research,
                  setting: (spaceId: string, budget: ResearchBudget) => {
                    const preset = deps.presets?.presetFor(spaceId)
                    return presetResearch(preset?.id ?? "standard", preset?.research, budget)
                  },
                  place: (spaceId: string, asked: string | null) => {
                    const startable = SUPPORTED_AGENT_TYPES.filter((kind) => adapterFor(kind)?.available?.() !== false)
                    const pick = deps.presets?.presetFor(spaceId).roles.builder
                    if (asked !== null) return startable.includes(asked) ? { kind: asked, provider: pick?.kind === asked ? pick.provider : null } : null
                    if (pick !== undefined && pick.kind !== null) return { kind: pick.kind, provider: pick.provider }
                    const first = startable[0]
                    return first === undefined ? null : { kind: first, provider: null }
                  },
                  models: (kind: string) => researchModelChoices(adapterFor(kind)),
                  stop: async (agent: { paneId: string; name: string }) => {
                    // The guard may be busy for a moment; a few tries before giving up.
                    for (let tries = 0; tries < 4; tries += 1) {
                      const ran = await runFreshUnderGuard(guard, poller)(async (fresh) => {
                        const same = fresh.agents.find((one) => one.paneId === agent.paneId)
                        if (same === undefined || same.name !== agent.name) return false
                        await engine.stopRun(agent.paneId)
                        return true
                      })
                      if (ran.ok) return ran.value
                      await new Promise((done) => setTimeout(done, 250))
                    }
                    return false
                  },
                  readNotes: readResearchNotes,
                  changed: () => stateEvents.changed(),
                  now,
                },
              }
            : {}),
          hasTools: (agent) => hasGot6Tools(agent.agentType),
          done: deps.leadDone,
          ...(deps.leadWakeState ? { wakeState: deps.leadWakeState } : {}),
          ...(deps.leadQueue ? { queueStore: deps.leadQueue } : {}),
          plans: leadPlans,
          helpersOf: (agent: SnapshotAgent) => subagents.running(agent.paneId, agent.sessionId, Date.now()),
          atLimit: (paneId: string) => limitWaits.has(paneId),
          ...(deps.updates ? { restart: (paneId: string, force: boolean) => updates?.restartWhenIdle({ except: paneId, force, waitMs: deps.restartWaitMs ?? RESTART_WAIT_MS }) ?? Promise.resolve({ ok: false, error: "not_supported" } as const) } : {}),
          ...(scheduler ? { schedule: { create: (raw: unknown) => scheduler.create(raw, "lead"), jobs: () => scheduler.view().jobs, manage: { view: () => scheduler.view(), setPaused: (id: string, paused: boolean) => scheduler.setPaused(id, paused), remove: (id: string) => scheduler.remove(id) } }, followUp: { create: (input: FollowUpInput) => scheduler.createFollowUp(input) } } : {}),
          ...(deps.customThemes ? { themes: deps.customThemes } : {}),
          ...(deps.styleNotes ? { styleNotes: deps.styleNotes } : {}),
          ...(deps.ownerProfile ? { ownerProfile: deps.ownerProfile } : {}),
          ...(deps.record
            ? {
                record: {
                  dataDir: deps.record.dataDir,
                  decisionsFolder: path.join(deps.record.dataDir, "decisions"),
                  git: deps.record.git ?? runGitBounded,
                  spaces: async (): Promise<RecordSpace[]> =>
                    Promise.all(
                      (poller.current()?.spaces ?? []).map(async (space) => {
                        const home = await homes.currentHomeFolder(space, poller.current()?.agents ?? [])
                        const plain = home !== null && (await isPlainSpaceFolder(deps.managed?.root, home))
                        return { id: space.id, label: space.label, decisionsFile: decisions.fileFor(space.id, spaceHomes.get(space)), plainHome: plain ? home : null, repos: repoRecords.attached(space.id).map((repo) => ({ name: repoLabel(repo), path: repo.path, ...(repo.github === undefined ? {} : { github: repo.github }) })) }
                      }),
                    ),
                },
              }
            : {}),
          // write_note: only a plain space folder, checked now; `homes` is built further down and used at call time.
          spaceNotes: {
            on: () => deps.got6Settings?.value("leadNotesWithoutAsking") === true,
            plainHome: async (space) => {
              const home = await homes.currentHomeFolder(space, poller.current()?.agents ?? [])
              return home !== null && (await isPlainSpaceFolder(deps.managed?.root, home)) ? home : null
            },
          },
          ...(deps.replies ? { openSteps: (agent: SnapshotAgent) => openSteps.get(agent) } : {}),
          waitingOnJob: (agent: SnapshotAgent) => subagents.shells(agent.paneId, agent.sessionId, Date.now()) > 0,
        })
      : null

  const refreshSnapshot = async (): Promise<void> => {
    try {
      await poller.tick()
    } catch {
      // The regular poll catches up; the engine change itself already succeeded.
    }
  }

  const steps = createStartSteps({ settings, worktrees, spaceHomes })
  const setupGate = createSetupGate()
  const git = deps.git ?? runGit
  const held = deps.updates?.held
  let updates: SelfUpdate | null = null
  const hold = held ? { on: () => updates?.holding() === true, put: async (prompt: { paneId: string; name: string; text: string; images?: string[] }) => void (await held.add({ ...prompt, at: new Date(now()).toISOString() })) } : undefined
  // Without the engine's events nothing would ever mark a prompt as taken in, so none is tracked.
  const pickups = deps.replies ? storePickups(store) : undefined
  // Made below, once the handovers exist; the send path asks it for the text that restores a notebook after a compaction.
  let compactionSave: CompactionSave | undefined
  // The lead's status after the owner's New session, built when its first message goes.
  const freshStatus = createFreshStatus((paneId, from) => leadRuntime?.restartStatus(paneId, from) ?? Promise.resolve(null))
  const send = createSendPath({ engine, store, switching: (paneId) => switching.has(paneId), subagents, startContext, spaceContextOf, instructionOf, reminder: leadRuntime ? { take: (agent) => leadRuntime.takeReminder(agent.paneId), giveBack: (agent) => leadRuntime.giveBackReminder(agent.paneId) } : undefined, restore: { take: (agent) => compactionSave?.takeRestore(agent) ?? null, giveBack: (agent, text) => compactionSave?.giveBackRestore(agent, text) }, startStatus: freshStatus, images: deps.images, settingUp: setupGate.running, handingOver: (paneId) => handovers.blocks(paneId), hold, pickups, ...(deps.restart ? { outbox: deps.restart.outbox } : {}), capPass: deps.spendCap ? (agent) => deps.spendCap?.pass(agent) ?? null : undefined })
  const { sendPrompt, sendSystem, paneBusy } = send
  // The share of the window at which the agent hands over: its kind's compaction point (Claude) or the token mark.
  const handoverThresholdFor = (agent: SnapshotAgent, windowSize: number | null): number => {
    const lead = deps.leadDesk?.data().paneId === agent.paneId
    const point = adapterFor(agent.agentType)?.headless?.compactionPoint?.({ lead, ...(deps.got6Settings === undefined ? {} : { settings: deps.got6Settings.tokenSettings() }) }) ?? null
    const markPercent = deps.got6Settings === undefined ? HANDOVER_MARK_PERCENT : Number(deps.got6Settings.value("handoverPercent"))
    return autoHandoverPercent(windowSize, lead, deps.got6Settings === undefined ? undefined : Number(deps.got6Settings.value("handoverTokens")), { point, markPercent })
  }
  // Made below, with the compact hook: true when a session compacted twice within ten minutes.
  let compactThrashing: ((paneId: string, sessionId: string | null) => boolean) | undefined
  const handovers = createHandovers({
    linkSession: (paneId, from, to) => store.linkHandoverSession(paneId, from, to),
    run: runFreshUnderGuard(guard, poller),
    isIdle: (agent) => !switching.has(agent.paneId) && send.isIdle(agent),
    switching,
    canStartFresh: (agent) => engine.startFresh !== undefined && adapterFor(agent.agentType) !== null,
    startFresh: (paneId, cwd, to) => engine.startFresh?.(paneId, cwd, to) ?? Promise.resolve({ ok: false, error: "failed", detail: "The engine cannot start fresh." }),
    freshFolderOf: (agent) => freshFolderOf(agent),
    placeTo: (agent, plan) => placeTo(agent, plan),
    freshStarted: (agent) => {
      handedDecisions.delete(agent.paneId)
      freshStatus.cancel(agent.paneId)
      startContext.started({ paneId: agent.paneId, workspaceId: agent.workspaceId })
    },
    send: (agent, text, options) => (options.system === true ? sendSystem(agent, text, options) : sendPrompt(agent, text, options.replyTo, undefined, false, options.images ?? [], options.bare ?? false, undefined, options.pastes, undefined, false, false, options.context)),
    messages: () => store.all(),
    notes: () => store.notes(),
    notebooks,
    addNote,
    tokens: (agent) => readingTokens(usage.usage(agent.paneId, agent.sessionId)),
    now,
    waitMs: deps.handoverWaitMs,
    // Named only once the file has entries.
    decisionsFileOf: (agent) => {
      const file = agent.workspaceId === deskWorkspaceId() ? null : decisionsFileOf(agent.workspaceId)
      return file !== null && parseEntries(decisions.readNow(file)).length > 0 ? file : null
    },
    decisionsSince: (agent, oldSessionId) => {
      const file = agent.workspaceId === deskWorkspaceId() ? null : decisionsFileOf(agent.workspaceId)
      const since = sessionStartedAt(store.all(), agent.paneId, oldSessionId)
      const text = file === null || since === null ? null : handoverDecisionsText(decisions.readNow(file), file, since)
      if (text !== null && since !== null) handedDecisions.set(agent.paneId, since)
      return text
    },
    isLead: isDeskLead,
    leadStart: (agent, askedAt) => leadQuietStart(store.all(), store.leadReactions(), agent.paneId, askedAt),
    leadStatus: leadRuntime ? (agent) => leadRuntime.restartStatus(agent.paneId, agent.sessionId) : undefined,
    moveTo: (agent, id) => deps.accounts?.moveTo({ paneId: agent.paneId, name: agent.name }, agent.agentType, id),
    clearMove: (agent) => deps.accounts?.clearMove({ paneId: agent.paneId, name: agent.name }),
    recentChat: (agent) => recentChatText(store.all(), agent.paneId),
    // Waiting, from Got6's own state: the turn ended saying it still runs, or something it asked is open, and nothing
    // waits to go to it. The lead is never asked here.
    waitReason: (agent) => {
      const messages = store.all()
      const asks = agentAsks(agent, messages, acknowledgedIds(store.reactions()), deps.leadDesk?.data().decisions ?? [], deps.permissions?.requests.pending() ?? [], null)
      const incoming = (leadRuntime?.queuedFor(agent.paneId) ?? null) !== null || limitWaits.has(agent.paneId)
      return waitReason({ messages, paneId: agent.paneId, asks, incoming })
    },
    buildWaitNote: async (agent, reason) => {
      const messages = store.all()
      const lastAsk = lastAskOf(messages, agent.paneId)
      const lastReply = lastReplyOf(messages, agent.paneId)
      const branchPr = agentPrs.get(agent.cwd)?.url
      const urls = [...new Set([...(branchPr === undefined ? [] : [branchPr]), ...prUrlsIn(lastReply ?? ""), ...prUrlsIn(lastAsk ?? "")])].slice(0, 3)
      const [gitFacts, prs] = await Promise.all([readGitFacts(git, agent.cwd), deps.prStatusGh ? readPrFacts(urls, readPrWith(deps.prStatusGh)) : Promise.resolve(urls.map((url) => ({ url, facts: null })))])
      // Unread git or PR state would leave out which comments got a reply: the agent writes its own notebook then.
      if (gitFacts === null || prs.some((pr) => pr.facts === null)) return null
      return buildWaitNote({ reason, steps: openSteps.progress(agent)?.items ?? null, git: gitFacts, prs, posted: (ref) => deps.prPosted?.has(ref) === true, lastAsk, lastReply })
    },
    autoPercent: (agent, snapshot) => {
      const reading = usage.usage(agent.paneId, agent.sessionId)
      const thrashing = compactThrashing?.(agent.paneId, agent.sessionId) ?? false
      const threshold = reading === null ? null : handoverThresholdFor(agent, reading.contextSize)
      if (!thrashing && (reading === null || threshold === null || reading.contextPercent === null || reading.contextPercent < threshold)) return null
      const space = snapshot.spaces.find((candidate) => candidate.id === agent.workspaceId)
      const lastPrompt = store.all().findLast((message) => message.kind === "prompt" && message.paneId === agent.paneId)
      const go = shouldAutoHandover({
        switchOn: space !== undefined && spaceHomes.autoHandover(space) && deps.got6Settings?.value("autoHandover") !== false,
        canStartFresh: engine.startFresh !== undefined && adapterFor(agent.agentType) !== null,
        sessionId: agent.sessionId,
        percent: reading?.contextPercent ?? null,
        readingAt: reading?.at ?? null,
        idle: !switching.has(agent.paneId) && send.isIdle(agent) && !limitWaits.has(agent.paneId),
        lastPromptAt: lastPrompt ? Date.parse(lastPrompt.at) : null,
        tried: agent.sessionId !== null && handovers.autoTried(agent.paneId, agent.sessionId),
        handingOver: handovers.active(agent.paneId),
        openSteps: openSteps.get(agent),
        ...(threshold === null ? {} : { threshold }),
        thrashing,
      })
      // 0 for a thrashing session: its note says it keeps compacting, not a percent.
      return go ? (thrashing ? 0 : (reading?.contextPercent ?? 0)) : null
    },
  })
  poller.onTick?.((snapshot) => handovers.check(snapshot))
  // A kind that compacts mid-turn with no gap (Codex) saves its notebook before it, by one steer a context window.
  const savesBefore = (agent: SnapshotAgent): boolean => adapterFor(agent.agentType)?.headless?.savesNotebookBeforeCompaction === true
  compactionSave = createCompactionSave({
    run: runFreshUnderGuard(guard, poller),
    on: (agent, snapshot) => {
      const space = snapshot.spaces.find((candidate) => candidate.id === agent.workspaceId)
      return savesBefore(agent) && engine.steer !== undefined && space !== undefined && spaceHomes.autoHandover(space) && deps.got6Settings?.value("autoHandover") !== false
    },
    handoverMark: (agent, windowSize) => (windowSize > 0 ? Math.floor((handoverThresholdFor(agent, windowSize) / 100) * windowSize) : null),
    quickMark: (paneId, windowSize) => {
      const agent = findAgent(paneId)
      return agent === undefined || !savesBefore(agent) || windowSize <= 0 ? null : Math.floor((handoverThresholdFor(agent, windowSize) / 100) * windowSize)
    },
    busy: (agent) => handovers.active(agent.paneId) || switching.has(agent.paneId),
    steer: (paneId, text) => engine.steer?.(paneId, text) ?? Promise.resolve(false),
    notebooks,
    restoreContext: (notebook, file) => compactContext(notebook, file, false),
    decisionsFileOf: (agent) => {
      const file = agent.workspaceId === deskWorkspaceId() ? null : decisionsFileOf(agent.workspaceId)
      return file !== null && parseEntries(decisions.readNow(file)).length > 0 ? file : null
    },
    addNote,
  })
  deps.replies?.events.subscribe(async (event) => {
    if (event.kind === "contextLive" || event.kind === "compaction" || event.kind === "limit") await compactionSave?.event(event)
  })
  // Hibernate: an idle agent's process stops after a while and its next message resumes it. Not the lead, whose wake path is its own.
  const hibernator = createHibernator({
    run: runFreshUnderGuard(guard, poller),
    hibernate: async (paneId, sessionId, minutes) => (await engine.hibernate?.(paneId, sessionId, minutes)) ?? { ok: false },
    settings: () => ({ on: deps.got6Settings?.value("hibernate") !== false, minutes: hibernateDelay(deps.got6Settings === undefined ? HIBERNATE_DEFAULT_MINUTES : Number(deps.got6Settings.value("hibernateMinutes")), deps.got6Settings === undefined ? undefined : String(deps.got6Settings.value("cacheTtl"))) }),
    facts: (agent) => ({
      canStop: engine.hibernate !== undefined,
      resumes: adapterFor(agent.agentType)?.headless?.resumes === true,
      helpers: subagents.running(agent.paneId, agent.sessionId, Date.now()).length,
      asking: deps.permissions?.requests.pending().some((ask) => ask.paneId === agent.paneId) === true,
      handingOver: handovers.active(agent.paneId),
      switching: switching.has(agent.paneId),
      pendingWrite: send.pendingWrites.has(agent.paneId),
      queued: leadRuntime?.queuedFor(agent.paneId) != null,
      mine: settings.mine(agent),
      lead: deps.leadDesk?.data().paneId === agent.paneId,
    }),
    lastActivityAt: (agent) => {
      const last = store.all().findLast((message) => message.paneId === agent.paneId && (message.kind === "prompt" || message.kind === "reply"))
      return last ? Date.parse(last.at) : null
    },
    now,
  })
  poller.onTick?.((snapshot) => hibernator.check(snapshot))
  const isLeadDesk = (workspaceId: string): boolean => deps.leadDesk?.data().workspaceId === workspaceId
  // A PR's events go to the lead, and through the lead's send path (guard, fresh snapshot, same agent, held when busy) to its agent.
  const prWatch = deps.prWatch ?? createPrWatchList()
  const spaceStatus = deps.prStatusGh ? createSpaceStatus({ run: deps.prStatusGh, spaceHomes, watch: prWatch, isLeadDesk, now, notify: (text) => leadRuntime?.notice(text), tellAgent: (agent, text) => void followSend?.(agent, text).catch(() => undefined), onMerged: (merged) => leadPlans.tick(merged, () => null), ...(deps.prPosted ? { posted: (ref: string) => deps.prPosted?.has(ref) === true } : {}), ...(deps.prSnapshots ? { snapshots: deps.prSnapshots } : {}) }) : noSpaceStatus
  prClaims = createPrClaims({ watch: prWatch, spaceOf: (workspaceId) => poller.current()?.spaces.find((space) => space.id === workspaceId), isLeadDesk, live: (paneId) => findAgent(paneId) !== undefined, reposOf: createReposOf(spaceHomes, gitRemoteOf(git)), prAdded: (space) => spaceStatus.soon(space), now })
  poller.onTick?.(async (snapshot) => {
    // An agent's PR chip (the PR of the branch it pushed) is its PR.
    for (const agent of snapshot.agents) {
      const pr = agentPrs.get(agent.cwd)
      if (pr) await prClaims?.pushed(agent, pr.url)
    }
    spaceStatus.check(snapshot.spaces)
  })
  const finishDeps: FinishDeps = { spaceHomes, plans: leadPlans.all, followUpSpaces: () => pendingFollowUps(scheduler?.view().followUps ?? []).keys() }
  poller.onTick?.((snapshot) => dropFinished(snapshot, finishDeps).catch(() => undefined))
  // A step tied to an agent ticks when that agent finishes a job.
  poller.onTick?.(async () => leadPlans.tick(new Set(), (paneId, since) => agentOutcome(store.all(), paneId, since), (paneId, since) => agentReportLine(store.all(), paneId, since)))
  if (leadRuntime) poller.onTick?.((snapshot) => leadRuntime.check(snapshot))
  // An agent stopped by its plan's usage limit goes on by itself once it resets; what waits for it goes first.
  const limitOwner = (agent: { paneId: string; name: string; agentType: string }): string | null => (deps.accounts ? accountOwner(deps.accounts, agent) : undefined) ?? adapterFor(agent.agentType)?.label ?? null
  const limitWaits = createLimitWaits({
    run: runFreshUnderGuard(guard, poller),
    ...(deps.limitWaits ? { store: deps.limitWaits } : {}),
    on: () => deps.got6Settings?.value("resumeAfterLimit") !== false,
    takes: (agent) => !switching.has(agent.paneId) && send.takesMessage(agent) && !handovers.active(agent.paneId),
    held: (agent) => leadRuntime?.heldFor(agent.paneId) === true,
    paused: (paneId) => deps.leadDesk?.data().paneId === paneId && deps.leadDesk.data().paused,
    accountOf: (pane) => {
      const agent = findAgent(pane.paneId)
      return agent === undefined ? null : limitOwner(agent)
    },
    reading: (agent) => {
      const owner = limitOwner(agent)
      const found = usage.accounts().find((account) => account.owner === owner)
      return found === undefined ? undefined : { id: null, windows: [found.fiveHour, found.sevenDay] }
    },
    send: (agent, text) => sendSystem(agent, text, { restore: true }),
    // At its limit and another account of the kind has room (Settings: use another account when this one is full): a handover there.
    move: deps.accounts === undefined ? undefined : {
      plan: (agent) => deps.accounts?.switchPlan({ paneId: agent.paneId, name: agent.name }, agent.agentType) != null,
      go: async (agent, fresh) => {
        const plan = deps.accounts?.switchPlan({ paneId: agent.paneId, name: agent.name }, agent.agentType)
        if (plan == null) return false
        return (await handovers.move(fresh, agent.paneId, agent.name, { id: plan.id, note: movedNote(plan.label, plan.from, plan.until) })).ok
      },
    },
    note: (source, text, limitId) => addNote(source, text, false, false, undefined, undefined, limitId === undefined ? undefined : { id: limitId }),
    now,
  })
  deps.replies?.events.subscribe((event) => limitWaits.event(event))
  poller.onTick?.((snapshot) => limitWaits.check(snapshot))
  registerLimitWaitRoutes(app, { cancel: limitWaits.cancel })
  // Idle for anything but the handover itself: a handover under way holds the agent.
  const idleForOthers = (agent: SnapshotAgent): boolean => send.isIdle(agent) && !handovers.active(agent.paneId)
  const isIdle = idleForOthers
  if (deps.updates && held) {
    const runHeld = runFreshUnderGuard(guard, poller)
    const log = deps.updates.log
    const refused: RefusedStarts = new Map()
    const selfUpdate = createSelfUpdate({
      ...deps.updates,
      heldCount: () => held.count(),
      // No agent and no helper runs, and nothing is being typed or switched.
      allIdle: (snapshot) => snapshot.agents.every((agent) => !switching.has(agent.paneId) && idleForOthers(agent)),
      busy: (snapshot) => snapshot.agents.filter((agent) => switching.has(agent.paneId) || !idleForOthers(agent)).map(({ paneId, name }) => ({ paneId, name })),
      deliver: () =>
        deliverOneHeld({
          held,
          run: runHeld,
          takesMessage: (agent) => !switching.has(agent.paneId) && send.takesMessage(agent) && !handovers.active(agent.paneId),
          prompt: async (paneId, text, images, quiet) => {
            const done = paneBusy(paneId)
            try {
              return await engine.prompt(paneId, text, { ...(images === undefined ? {} : { images }), ...(quiet ? { quietRefusal: true as const } : {}) })
            } finally {
              done()
            }
          },
          refused,
          now: () => Date.now(),
          log,
        }),
    })
    updates = selfUpdate
    poller.onTick?.(async (snapshot) => selfUpdate.tick(snapshot))
    const every = deps.updates.checkEveryMs
    if (every !== undefined) {
      void selfUpdate.checkNow()
      setInterval(() => void selfUpdate.checkNow(), every).unref()
    }
  }
  // 👍 reactions the engine took but the store could not save; shown for this process.
  const unsavedReactions: Reaction[] = []
  let visualGate: VisualGate | null = null
  // After a stop: prompts it cut off are settled once, and agents it left working are told once to continue.
  if (deps.restart) {
    const { outbox, cutOff } = deps.restart
    const log = deps.restart.log ?? ((): void => undefined)
    const runRestart = runFreshUnderGuard(guard, poller)
    const startedAt = Date.now()
    const takes = (agent: SnapshotAgent): boolean => !switching.has(agent.paneId) && send.takesMessage(agent) && !handovers.active(agent.paneId)
    const flag = (text: string): void => {
      log(text)
      leadRuntime?.notice(text)
    }
    const left = cutOff.left()
    let noticed = left.length === 0
    const notTold: NotTold[] = []
    let settling = false
    poller.onTick?.(async (snapshot) => {
      const at = Date.now()
      const busy: CutOffEntry[] = snapshot.agents.filter((agent) => !send.isIdle(agent)).map((agent) => ({ paneId: agent.paneId, name: agent.name, helpers: subagents.running(agent.paneId, agent.sessionId, at).length }))
      await cutOff.record(busy).catch(() => undefined)
      if (settling) return
      settling = true
      try {
        await settleOutbox({
          outbox,
          run: runRestart,
          takesMessage: takes,
          prompt: async (paneId, text, images, beforeSend) => {
            const done = paneBusy(paneId)
            try {
              return await engine.prompt(paneId, text, { ...(images === undefined ? {} : { images: [...images] }), beforeSend })
            } finally {
              done()
            }
          },
          keep: async (message) => {
            await store.setManaged(message.paneId)
            await store.add(message)
          },
          flag,
          log,
          startedAt,
          now: Date.now,
        })
        const told = await tellCutOff({ cutOff, run: runRestart, takesMessage: takes, send: (agent, text) => sendSystem(agent, text, { restore: true }), startedAt, now: Date.now })
        notTold.push(...told.notTold)
        // One line, once each was told or could not be.
        if (!noticed && cutOff.left().length === 0) {
          noticed = true
          flag(cutOffNotice(left, notTold))
        }
      } finally {
        settling = false
      }
    })
  }
  // The busy guard: an owner message waits on a working lead (see engine/leadBusy.ts).
  const busyGuard = createBusyGuard()
  const leadBusyMs = (): number => {
    const checked = checkSettingValue("leadBusySeconds", deps.got6Settings?.value("leadBusySeconds"))
    return (typeof checked === "number" ? checked : LEAD_BUSY_SECONDS_DEFAULT) * 1000
  }
  if (deps.replies) {
    // One nudge a session to an agent that has made about 8 tool calls without a step list.
    const stepNudger = createStepNudger()
    const runNudge = runFreshUnderGuard(guard, poller)
    deps.replies.events.subscribe(async (event) => {
      if (event.kind !== "toolCalls") return
      await runNudge(async (fresh) => {
        const agent = fresh.agents.find((candidate) => candidate.paneId === event.paneId && candidate.sessionId === event.sessionId)
        if (!agent || agent.status !== "working" || deps.leadDesk?.data().paneId === agent.paneId || settings.mine(agent)) return
        if (!hasGot6Tools(agent.agentType) || adapterFor(agent.agentType)?.takesMidTurn !== true) return
        if (!stepNudger.due(`${agent.paneId}:${agent.sessionId}`, event.count, stepBook.has(agent.paneId, agent.sessionId))) return
        await send.sendSystem(agent, STEPS_NUDGE_TEXT)
      })
    })
    // A timer, not tool-call events: a long step makes no events. Decides again on a fresh snapshot, for the same agent.
    const checkBusy = createBusyCheck({
      guard: busyGuard,
      leadPaneId: () => deps.leadDesk?.data().paneId ?? null,
      current: (paneId) => poller.current()?.agents.find((agent) => agent.paneId === paneId),
      messages: () => store.all(),
      runFresh: runFreshUnderGuard(guard, poller),
      takesMidTurn: (agent) => adapterFor(agent.agentType)?.takesMidTurn === true,
      send: (agent, text) => send.sendSystem(agent, text),
      waitMs: leadBusyMs,
      now: () => Date.now(),
    })
    const busyTimer = setInterval(() => void checkBusy().catch(() => undefined), BUSY_CHECK_MS)
    busyTimer.unref()
    app.addHook("onClose", async () => clearInterval(busyTimer))
    const interim =(agent: SnapshotAgent, sessionId: string | null): boolean => subagents.running(agent.paneId, sessionId, Date.now()).length > 0
    const autoLinks = createSpaceAutoLinks({
      spaceHomes,
      spaceOf: (workspaceId) => poller.current()?.spaces.find((space) => space.id === workspaceId),
      isLeadDesk,
      reposOf: createReposOf(spaceHomes, gitRemoteOf(git)),
      shownPrs: (paneId) => {
        const agent = findAgent(paneId)
        const pr = agent === undefined ? null : agentPrs.get(agent.cwd)
        return pr ? [pr.url] : []
      },
      addNote,
      prAdded: (space) => spaceStatus.soon(space),
    })
    if (pickups) followPickups(deps.replies.events, pickups)
    // Research first: its agent's spend, notes file and turn ends.
    if (leadRuntime?.research) {
      const research = leadRuntime.research
      deps.replies.events.subscribe((event) => research.event(event))
    }
    storeEngineReplies(deps.replies.events, { store, findAgent, linked: deps.replies.linked, paneBusy, interim, isLead: isDeskLead, addLeadReaction: (messageId, emoji) => store.addLeadReaction(messageId, emoji), keepQuiet: (agent, text) => isDeskLead(agent) && handovers.awaitsNotebook(agent.paneId) && isNotebookReply(text), transcriptRef: (kind, sessionId, agent) => adapterFor(kind)?.transcriptRef?.(sessionId, deps.accounts?.startedAccount(agent, kind)?.id) ?? "", turnSpaces: leadRuntime ? (paneId) => leadRuntime.takeSpaces(paneId) : undefined, turnChecks: leadRuntime ? (paneId) => leadRuntime.takeChecks(paneId) : undefined, stored: (message) => {
      void autoLinks.replyStored(message)
      void visualGate?.replyStored(message).catch(() => undefined)
    } })
  }

  registerSessionGate(app, { sessionKey, hookToken, webRoot, openLinks, cookieName: deps.cookieName, signIn: deps.signIn, now, voiceOn: () => speechRuntimeOn((id) => deps.got6Settings?.value(id)), device: deviceGate })
  registerKitRoutes(app)
  // One "state changed" signal: saved message writes, successful API calls (onResponse) and a changed engine view.
  const stateEvents = deps.stateEvents ?? createStateEvents()
  stateEvents.register(
    app,
    (request) => deviceGate?.deviceOf(request)?.id ?? DESK_OWNER,
    (owner) => owner === DESK_OWNER || phoneStore?.devices().some((device) => device.id === owner && device.scope === "full") === true,
  )
  store.onWrite?.(stateEvents.changed)
  // Pages in use, who types where and where Talk is on; a change others see tells the stream.
  const presence = createPresence(now, stateEvents.changed)
  const whoAsks = (request: FastifyRequest): { owner: string; device: string } => {
    const device = deviceGate?.deviceOf(request) ?? null
    return device === null ? { owner: DESK_OWNER, device: DESK_DEVICE_NAME } : { owner: device.id, device: device.name }
  }
  // Only signed-in pages count: the desk's session (never a token route) or a Full access device. An unpaired phone
  // call, a hook-token call or a Lead-only device never adds a page, so none can push the owner's pages out.
  const signedInPage = (request: FastifyRequest): boolean => {
    const route = request.routeOptions.url
    if (route === undefined || !route.startsWith("/api/")) return false
    if (deviceGate?.isDevice(request.raw) === true) return deviceGate.deviceOf(request)?.scope === "full"
    return !TOKEN_ROUTES.includes(route)
  }
  const clientOf = (request: FastifyRequest) => (signedInPage(request) ? presenceClient(request, whoAsks) : null)
  registerPresenceRoutes(app, { presence, clientOf })
  const talkOn = (): boolean => deps.got6Settings?.value("talkOn") === true
  const viewChanged = createChangeCheck()
  poller.onTick?.(async (snapshot) => {
    deps.spendCap?.sync(snapshot)
    leadRuntime?.research?.tick()
    if (viewChanged(JSON.stringify([snapshot, deps.permissions?.requests.pending().map((ask) => ask.id) ?? [], deps.spendCap?.cards().map((card) => card.id) ?? []]))) stateEvents.changed()
  })
  // A kind's own login (its plan usage and sign-in note) shows only while the owner uses it.
  const leadEngine = deps.leadEngine
  const shownLogins = leadEngine && ((accounts: AccountUsage[], snapshot: EngineSnapshot | null) => {
    const sources = { picks: () => deps.setup?.firstRun.progress().picks ?? [], leadEngine, ...(deps.providers ? { providers: deps.providers } : {}), past: () => store.all().map((message) => ({ paneId: message.paneId, name: message.agentName, agentType: message.agentType })) }
    return shownAccounts(accounts, planAccounts(), ownLoginFacts(sources, snapshot))
  })
  registerStateRoutes(app, { poller, store, readState, subagents, unsavedReactions, profile, usage, shownAccounts: shownLogins, settings, agentFolders, agentPrs, homes, groups, permissions: deps.permissions?.requests, spendCaps: deps.spendCap ? () => deps.spendCap?.cards() ?? [] : undefined, worktrees, folderAgents, repoRecords, cloning: cloneJobs.forSpace, handoverOf: (paneId) => handovers.view(paneId), limitWaitOf: limitWaits.view, queuedOf: (paneId) => {
      const wait = commandQueue.waitingFor(paneId)
      if (wait === null) return null
      const names = new Map((poller.current()?.agents ?? []).map((agent) => [agent.paneId, agent.name]))
      return { command: wait.label, at: new Date(wait.since).toISOString(), waitingFor: wait.holders.map((holder) => names.get(holder) ?? holder), busy: wait.busy, slots: wait.slots }
    }, onHost: (req) => deviceGate?.isDevice(req) !== true, update: updates ? updates.view : undefined, stepsOf: deps.replies ? (agent) => openSteps.progress(agent) : undefined, accountOf: deps.accounts || deps.providers ? (agent) => deps.accounts?.startedAccount(agent, agent.agentType)?.label ?? deps.providers?.startedLabel(agent) : undefined, leadDesk: leadRuntime && deps.leadDesk ? { view: leadRuntime.view, deskId: () => deps.leadDesk?.data().workspaceId ?? null, queuedFor: leadRuntime.queuedFor, queuedAll: leadRuntime.queuedAll } : undefined, plans: leadPlans.all, prsOf: spaceStatus.prs, followUps: () => scheduler?.view().followUps ?? [], presence: (request) => {
      const view = presence.view(clientOf(request))
      return talkOn() ? view : { ...view, talk: null }
    } })
  // The login each running agent started on (Usage tab); empty while the setting is off.
  const agentAccounts = (): Map<string, AgentAccountView> => {
    const found = new Map<string, AgentAccountView>()
    const store = deps.accounts
    const current = poller.current()
    if (!store || !current) return found
    const leadPane = deps.leadDesk?.data().paneId ?? null
    for (const agent of current.agents) {
      const space = current.spaces.find((one) => one.id === agent.workspaceId)
      if (space === undefined) continue
      const view = agentAccount({ kind: agent.agentType, agent, space, lead: agent.paneId === leadPane }, store, accountDefaultFolder(agent.agentType) ?? "", deps.accountTools?.homedir ?? os.homedir())
      if (view !== null) found.set(agent.paneId, view)
    }
    return found
  }
  if (deps.activity) registerActivityRoutes(app, { store, log: deps.activity, readout: { spaces: { spaceOf: (paneId) => (poller.current()?.agents ?? []).find((agent) => agent.paneId === paneId)?.workspaceId ?? null, labelOf: (id) => (poller.current()?.spaces ?? []).find((space) => space.id === id)?.label ?? null }, leadPaneId: () => deps.leadDesk?.data().paneId ?? null, ...(deps.accounts ? { accounts: () => agentAccounts() } : {}), names: () => new Map((poller.current()?.agents ?? []).map((agent) => [agent.paneId, agent.name])), now, cost: { modelOf: (paneId) => { const agent = (poller.current()?.agents ?? []).find((one) => one.paneId === paneId); return agent === undefined ? null : (usage.reportedModel(agent.paneId, agent.sessionId) ?? settings.model(agent)) }, cacheTtl: () => (deps.got6Settings?.value("cacheTtl") === "5m" ? "5m" : "1h"), ...(deps.prStatusGh ? { merged: cachedMergeCheck(ghMergeCheck(deps.prStatusGh), now) } : {}) } } })
  registerProfileRoutes(app, { profile })
  if (deps.bugReports) registerBugReportRoutes(app, deps.bugReports)
  registerChangelogRoutes(app, { read: deps.changelog ?? readOwnChangelog })
  registerConnectionsRoutes(app, { store: deps.connections ?? createConnectionsStore(), gh: deps.prStatusGh ?? null, adapters: connectionAdapters })
  const talkWaits = createTalkWaits()
  registerMessageRoutes(app, { store, poller, findAgent, formerNames, send, unsavedReactions, holdForHandover: handovers.hold, handoverUnderway: handovers.underway, isLead: isDeskLead, doneEntries: leadRuntime ? () => leadRuntime.done() : undefined, leadOnly: deviceGate ? (request) => deviceGate.leadOnly(request) : undefined, talkOn, talkSent: talkWaits.add, leadSent: leadRuntime ? (text) => leadRuntime.discussed(text) : undefined, leadRecord: leadRuntime && deps.record ? (paneId, words) => leadRuntime.lookup(paneId, words) : undefined, leadChecked: leadRuntime ? (paneId, check) => leadRuntime.addCheck(paneId, check) : undefined, deviceName: deviceGate ? (request) => deviceGate.deviceOf(request)?.name : undefined })
  const setup = {
    gate: setupGate,
    run: deps.runSetup ?? createSetupRunner(),
    git,
    redact: (text: string) => redactSecrets(text, [sessionKey, hookToken]),
    addNote,
    commandOf: (space: { id: string; label: string }) => spaceHomes.setupCommand(space),
    extraReposOf: (space: { id: string; label: string }) => spaceHomes.extraRepos(space),
    wait: deps.setupWait,
  }
  const grants = createIntegrationGrants()
  // Where each folder Got6 cloned came from; org trust reads only this, never a folder's remote.
  const cloneSources = createCloneSources()
  // This run's sources first, else the repo records' (a clone after a restart); none means untrusted.
  const cloneSourceOf = (folder: string): string | null => cloneSources.of(folder) ?? recordedSource(repoRecords.all(), folder)
  const clone = deps.managed ? createCloner(deps.managed, cloneSources) : undefined
  // One fetch updates every space that uses a shared clone.
  const cloneFetcher = deps.fetchClone ? createCloneFetcher({ run: deps.fetchClone, now: Date.now, setFetched: (id, at) => repoRecords.setFetched(id, at) }) : undefined
  const worktreeHooksReady = deps.worktreeHooksReady ?? (async () => false)
  const startInMain = { on: (space: { id: string; label: string }) => spaceHomes.startInMain(space), ready: worktreeHooksReady }
  const repoTrust = createNewRepoTrust({ trustAll: () => deps.got6Settings?.value("repoTrustDefault") === true, trustedOrgs: () => deps.trustedOrgs?.list() ?? [], ownLogin: createGhLogin(deps.prStatusGh ?? null) })
  const outside = deps.approvedFolders && deps.managed ? { store: deps.approvedFolders.store, rules: defaultRules(deps.approvedFolders.dataDir, deps.managed.root, deps.approvedFolders.keep), isOutside: (space: { id: string; label: string }) => spaceHomes.outside(space), homeOf: (space: { id: string; label: string }) => spaceHomes.get(space) } : undefined
  registerStartRoutes(app, { outside, fromDevice: (request) => deviceGate?.isDevice(request.raw) === true, engine, poller, guard, homes, worktreeCleaner, startContext, findAgent, refreshSnapshot, steps, managed: deps.managed, repoTrust, cloneSourceOf, setup, startInMain, grants, folderAgents: { started: folderAgents.started, supports: canWorkInFolder }, grantStarted: async (grant, agent) => {
      if (grant.action !== undefined) await deps.extensions?.started(grant.action.extension, grant.action.id, agent)
    }, limits: { get: (space) => spaceHomes.limits(space), set: (space, limits) => spaceHomes.setLimits(space, limits) }, roleModels: (space) => (deps.presets ? presetRoleModels(deps.presets.presetFor(space.id === deps.leadDesk?.data().workspaceId ? null : space.id)) : spaceHomes.roleModels(space)), accountFolder: deps.accounts ? (kind, name, space) => deps.accounts?.folderPreview({ kind, agent: { paneId: "", name }, space }) ?? null : undefined, provider: deps.providers ? startProvider(deps.providers, (kind) => adapterFor(kind)?.headless?.apiProviders === true) : undefined })
  const anyKindReady = async (): Promise<boolean> => (await Promise.all(SUPPORTED_AGENT_TYPES.map((kind) => worktreeHooksReady(kind)))).some(Boolean)
  registerStartInMainRoutes(app, { poller, withFreshSnapshot, spaceHomes, ready: anyKindReady })
  registerLeadMessagesRoutes(app, { poller, withFreshSnapshot, spaceHomes })
  registerTalkRoutes(app, { engine, waits: talkWaits, leadPane: () => deps.leadDesk?.data().paneId ?? null, talkOn, owner: { presence, clientOf } })
  if (outside) registerApprovedFolderRoutes(app, { store: outside.store, rules: outside.rules })
  registerRepoTrustRoutes(app, { poller, withFreshSnapshot, spaceHomes, orgs: deps.trustedOrgs })
  const deferred = createDeferredWorktrees({
    ...setup,
    findAgent,
    spaceOf: (agent) => poller.current()?.spaces.find((space) => space.id === agent.workspaceId),
    worktrees,
    worktreeCleaner,
    now,
  })
  // Spaces as folders: an agent in a plain space folder is guarded by its repos; any other by the start-in-main rules.
  const folderGuard = createFolderGuard({ findAgent, agents: folderAgents, repos: repoRecords, askText: (kind, repo) => adapterFor(kind)?.askWorktreeText?.(repo) ?? null })
  const hookGuard = {
    guard: async (paneId: string, cwd: string, action: GuardAction) => {
      const folder = await folderGuard.guard(paneId, cwd, action)
      return folder === null ? deferred.guard(paneId, cwd, action) : folder.deny
    },
    enter: deferred.enter,
  }
  registerWorktreeHookRoutes(app, { hookToken, deferred: hookGuard })
  // A compaction saves the agent's notebook: the summary is steered to be one, saved, and handed back.
  const compactHook = createCompactHook({
    findAgent,
    notebooks,
    notebookFromReply,
    decisionsFileOf: (agent) => {
      const file = agent.workspaceId === deskWorkspaceId() ? null : decisionsFileOf(agent.workspaceId)
      return file !== null && parseEntries(decisions.readNow(file)).length > 0 ? file : null
    },
    decisionsText: (agent) => {
      const file = agent.workspaceId === deskWorkspaceId() ? null : decisionsFileOf(agent.workspaceId)
      return file === null ? null : handoverDecisionsText(decisions.readNow(file), file, null)
    },
    addNote,
  })
  compactThrashing = compactHook.thrashing
  registerCompactHookRoutes(app, { hookToken, compact: compactHook })
  // Auto mode blocked a call: the owner answers on a card (Claude only; the route is in its folder).
  registerDeniedHookRoutes(app, { hookToken, engine: deps.engine, runFresh: runFreshUnderGuard(guard, poller) })
  // Heavy commands (tests, builds, installs) wait for a free slot when the Settings switch is on.
  const commandQueue =
    deps.commandQueue ??
    createCommandQueue({
      slots: () => {
        const chosen = Number(deps.got6Settings?.value("commandQueueSlots"))
        return chosen > 0 ? chosen : defaultSlots(availableParallelism())
      },
      now,
    })
  registerQueueHookRoutes(app, { hookToken, queue: commandQueue, enabled: () => deps.got6Settings?.value("commandQueue") === true, lead: { isDeskLead: (paneId) => deps.leadDesk?.data().paneId === paneId, on: () => deps.got6Settings?.value("leadChoresOff") !== false } })
  registerQueueCancelRoute(app, { queue: commandQueue })
  // An agent that is not working holds no slot (it stopped, was interrupted or died); a changed slot count takes effect.
  poller.onTick?.(async (snapshot) => {
    for (const agent of snapshot.agents) if (agent.status === "idle") commandQueue.releaseAll(agent.paneId)
    commandQueue.wake()
  })
  // The lead is read-only.
  const readOnlyJob = (paneId: string): boolean => leadLimits(paneId) !== null
  const folderWorktrees = createFolderWorktrees({
    ...setup,
    slowGit: deps.git ?? runGitClone,
    guard,
    tick: () => poller.tick(),
    agents: folderAgents,
    repos: repoRecords,
    worktreeFolderOf: (kind) => adapterFor(kind)?.worktreeFolder ?? null,
    branchPrefixOf: (kind, name) => adapterFor(kind)?.branchPrefix?.(name) ?? "",
    includeFileOf: (kind) => adapterFor(kind)?.worktreeIncludeFile ?? null,
    readOnly: readOnlyJob,
    ...(cloneFetcher ? { refresh: (repo) => cloneFetcher.refreshIfStale(repo) } : {}),
  })
  const changesReader = deps.changes ?? createChangesReader()
  const gateStore = deps.gateStore
  const gateCards = gateStore
    ? { store: gateStore, raise: deps.leadDesk ? (card: NewDecision) => deps.leadDesk?.addDecision(card) ?? Promise.resolve(null) : undefined, spaceOf: (agent: SnapshotAgent) => poller.current()?.spaces.find((space) => space.id === agent.workspaceId)?.label ?? "", say: async (agent: SnapshotAgent, line: string) => void (await deps.leadDone?.record({ tool: "quality_gate", targets: [agentTarget(agent)], summary: line, result: "done" })) }
    : null
  const gate =
    gateCards === null
      ? null
      : createQualityGate({
          ...gateCards,
          changes: changesReader,
          worktrees,
          readOrigin: (cwd) => readOriginUrl(cwd),
          prOf: (cwd) => agentPrs.get(cwd),
          gh: deps.prStatusGh ?? null,
          workflowPackOf: (agent) => {
            const space = poller.current()?.spaces.find((candidate) => candidate.id === agent.workspaceId)
            return space !== undefined && spaceHomes.workflow(space) === "owner"
          },
          skillFinder: (kind) => async (name) => (deps.skillCommand ? deps.skillCommand(kind, name) : (await adapterFor(kind)?.skillCommand?.(name)) ?? null),
          skillLister: (kind) => async () => (await adapterFor(kind)?.listSkills?.()) ?? [],
          health: async (branch) => (deps.extensions ? healthOfBranch({ enabled: deps.extensions.enabled(), panels: await deps.extensions.panels() }, branch) : null),
          send: (agent, text) => sendSystem(agent, text),
          sendRetry: async (paneId, sessionId, text) => {
            // Fresh snapshot under the shared guard; only the same agent session that reported.
            const ran = await runFreshUnderGuard(guard, poller)(async (fresh) => {
              const me = fresh.agents.find((candidate) => candidate.paneId === paneId)
              if (me === undefined || me.sessionId !== sessionId) return false
              return (await sendSystem(me, text)).ok
            })
            return ran.ok && ran.value
          },
        })
  // What each agent last saw of a PR's comments and reviews, in memory.
  const prSeen = createSeenBook()
  const toolsFor = (paneId: string): McpTool[] => {
    const agent = findAgent(paneId)
    // Listed from the pane's record, so a run that connects before the poll lists its agent still gets it; the call checks on fresh data.
    const record = agent ? folderAgents.find(agent) : folderAgents.ofPane(paneId)
    const worktree = record !== null && !readOnlyJob(paneId) ? [worktreeMcpTool((args) => folderWorktrees.make(paneId, args))] : []
    const lead = leadRuntime?.isLead(paneId) ?? false
    const recordTool = recordDecisionTool({
      paneId,
      role: lead ? "lead" : "agent",
      snapshot: () => poller.current(),
      deskWorkspaceId,
      blocked: lead ? () => (!leadRuntime?.isLead(paneId) ? "You are not the lead any more." : deps.leadDesk?.data().paused ? PAUSED_TEXT : null) : undefined,
      limiter: recordLimiter,
      record: recordDecision,
    })
    // ask_owner for every run but the lead's; the lead's own tools for it; record_decision for both.
    // report_steps feeds progress bars; the lead has no step bar.
    const stepsTool = lead ? [] : [reportStepsTool({ paneId, snapshot: () => poller.current(), book: stepBook, publish: (pane, session, counts) => openSteps.set(pane, session, counts.open, { done: counts.done, total: counts.total, ...(counts.now === undefined ? {} : { now: counts.now }), items: counts.items }) })]
    const artifactTool = showArtifactTool({
      paneId,
      role: lead ? "lead" : "agent",
      snapshot: () => poller.current(),
      store: artifactStore,
      book: artifactBook,
      ...(lead || !leadRuntime ? {} : { raiseCard: (pane: string, card: { title: string; options: string[]; why: string }) => leadRuntime.raiseAgentCard(pane, card) }),
      blocked: lead ? () => (!leadRuntime?.isLead(paneId) ? "You are not the lead any more." : deps.leadDesk?.data().paused ? PAUSED_TEXT : null) : undefined,
    })
    const gateTool =
      lead || gate === null || gateCards === null
        ? []
        : [
            reportGateTool({
              paneId,
              snapshot: () => poller.current(),
              record: async (pane, session, report) => {
                const refused = await gate.record(pane, session, report)
                const me = findAgent(pane)
                if (refused === null && me) void raiseCardWhenDone(gateCards, gate, me).catch(() => false)
                return refused
              },
            }),
          ]
    // PR and CI as one line each; wait_for blocks, so the lead (which has follow_up_job) does not get it.
    const prToolList = deps.prStatusGh ? prTools({ gh: deps.prStatusGh, now, owner: paneId, seen: prSeen }, { wait: !lead }) : []
    const jiraList = deps.jira ? jiraToolsNow(deps.jira.store, deps.jira.fetch ?? ((url, init) => fetch(url, init))) : []
    const saveTool = agent !== undefined && savesBefore(agent) ? [saveNotebookTool({ paneId, snapshot: () => poller.current(), save: (pane, session, text) => compactionSave?.save(findAgent(pane) ?? agent, session, text) ?? Promise.resolve(false) })] : []
    return [...worktree, ...saveTool, ...(leadRuntime?.toolsFor(paneId) ?? []), ...(leadRuntime?.agentToolsFor(paneId) ?? []), recordTool, artifactTool, ...stepsTool, ...gateTool, ...prToolList, ...jiraList]
  }
  if (deps.permissions) registerPermissionRoutes(app, deps.permissions, toolsFor, { withFreshSnapshot, save: (space, rule) => spaceHomes.addAllowRule(space, rule) })
  registerRepoNamesRoutes(app, { poller, repos: repoRecords, git })
  registerCommitCheckRoutes(app, { poller, git, foldersOf: (space, repo) => foldersHolding(repo, repoRecords.attached(space.id), spaceHomes.get(space), git) })
  registerDesignPageRoute(app, { poller, foldersOf: (space) => [...(spaceHomes.get(space) === null ? [] : [spaceHomes.get(space) ?? ""]), ...repoRecords.attached(space.id).map((repo) => repo.path)] })
  registerSpaceRepoRoutes(app, { fromDevice: (request) => deviceGate?.isDevice(request.raw) === true, poller, withFreshSnapshot, homes, repos: repoRecords, agents: folderAgents, git, managedRoot: deps.managed?.root, clone, fetcher: cloneFetcher, untrust: (space) => spaceHomes.setTrusted(space, false), includeFile: worktreeIncludeFile() })
  registerSharedCloneRoutes(app, { poller, withFreshSnapshot, homes, repos: repoRecords, agents: folderAgents, git, slowGit: deps.git ?? runGitClone, fetch: async (folder) => (deps.fetchClone === undefined ? false : (await deps.fetchClone(folder)) === "ok"), copyIncluded: async (from, to) => void (worktreeIncludeFile() === null ? undefined : await copyIntoWorktree(from, to, await includedFiles(from, worktreeIncludeFile() ?? "", git))), managedRoot: deps.managed?.root, now })
  registerWorktreeSetupRoutes(app, { poller, withFreshSnapshot, spaceHomes, homes, git, includeFile: worktreeIncludeFile() })
  registerPermissionModeRoutes(app, { poller, withFreshSnapshot, spaceHomes, engine: deps.engine })
  // The lead's mode reaches its running process from its next turn, as a space's does.
  if (deps.got6Settings) registerSettingsRoutes(app, deps.got6Settings, (id) => (id === "leadPermissionMode" ? deps.engine.applyModes?.(null) : undefined))
  const accountTools = deps.accountTools
  const tools: AccountTools | undefined = accountTools && {
    processes: accountTools.processes,
    login: accountLoginRun,
    status: async (kind, folder) => {
      const run = accountStatusRun(kind, folder)
      if (run === null) return null
      const usageSignedIn = accountTools.usageSignedIn
      return withUsageNote(await accountTools.processes.runOnce(run, run.parse), accountTools.platform, usageSignedIn && (() => usageSignedIn(kind, run.env)))
    },
    found: async (kind, taken) => pickFoundFolders(await accountTools.homeEntries(), { platform: accountTools.platform, homedir: accountTools.homedir, defaultFolder: accountDefaultFolder(kind), dataDir: accountTools.dataDir, taken, labelOf: (name) => accountFolderLabel(kind, name) }),
  }
  if (deps.accounts) registerAccountRoutes(app, { store: deps.accounts, kinds: accountKinds, withFreshSnapshot, ...(deps.accountsChanged ? { changed: deps.accountsChanged } : {}), kindLabel: (kind) => adapterFor(kind)?.label ?? kind, kindNote: accountNote, signIn: accountSignIn, shell: signInShell(process.platform), ...(deps.openTerminal ? { openSignIn: deps.openTerminal } : {}), ...(tools ? { tools } : {}) })
  if (deps.leadEngine) registerLeadEngineRoutes(app, { store: deps.leadEngine.store, facts: deps.leadEngine.facts, label: (kind) => adapterFor(kind)?.label ?? kind, connectorsNote: leadConnectorsNote, ...(deps.providers ? { providers: () => (deps.providers?.view() ?? []).filter((view) => !providerHidden(view.type)).map((view) => ({ id: view.id, label: view.shown, enabled: view.config.enabled, ready: deps.providers?.ready(view.id) === true })) } : {}) })
  if (deps.providers) registerProviderRoutes(app, { store: deps.providers, supports: (kind) => adapterFor(kind)?.headless?.apiProviders === true, kinds: SUPPORTED_AGENT_TYPES.filter((kind) => adapterFor(kind)?.headless?.apiProviders === true), withFreshSnapshot })
  if (deps.jira) registerJiraRoutes(app, deps.jira.store)
  if (updates) registerUpdateRoutes(app, updates)
  registerRestartRoute(app, updates ?? null, hookToken, deps.restartWaitMs)
  registerSpaceLimitsRoutes(app, { withFreshSnapshot, spaceHomes })
  // Before presets: per-space role choices. With a preset store, a project's preset holds them.
  if (!deps.presets) registerRoleModelRoutes(app, { poller, withFreshSnapshot, spaceHomes })

  if (deps.images) registerImageRoutes(app, deps.images)
  // The same cloner as the clone route, so one repo is never cloned twice at once.
  registerExtraReposRoutes(app, { poller, withFreshSnapshot, spaceHomes, homes, git, clone, repoTrust, cloneSourceOf, managedRoot: deps.managed?.root })
  const attachDeps: AttachDeps = { current: () => poller.current(), runFresh: runFreshUnderGuard(guard, poller), spaceHomes, homes, git, clone, ownerTrusted: (folder) => repoTrust.trusted(cloneSourceOf(folder)) }
  const extraAttacher = createExtraAttacher({
    extraCount: (id) => {
      const space = poller.current()?.spaces.find((candidate) => candidate.id === id)
      return space ? spaceHomes.extraRepos(space).length : 0
    },
    attach: (id, repo) => attachExtraRepo(attachDeps, id, repo),
    notice: (id, text) => void addNote({ workspaceId: id, paneId: "", name: "Got6" }, text),
  })
  if (deps.managed && clone) registerRepoRoutes(app, clone)
  if (deps.install) registerInstallRoutes(app, { ...deps.install, ...(deps.openTerminal ? { openTerminal: deps.openTerminal } : {}) })
  if (deps.setup) registerSetupRoutes(app, { setup: deps.setup, fromDevice: (request) => deviceGate?.isDevice(request.raw) === true, poller, spaceHomes: () => (poller.current()?.spaces ?? []).flatMap((space) => spaceHomes.get(space) ?? []) })
  if (deps.launch) registerOpenPathRoute(app, { launch: deps.launch, findEditor: deps.findEditor })
  // Started on the first preview; ends with the app, and its tokens with it.
  const previewTokens = createPreviewTokens(now)
  // The device page's own origin, so it may frame a public preview.
  const devicePageOrigin = (): string | null => deviceListener?.expected()?.origin ?? null
  const previewServer = createPreviewServer({ tokens: previewTokens, hosts: deps.previewHosts, devicePreviews, frameAncestors: () => previewFrameAncestors(got6Origins(app.server.address()), devicePreviews(), devicePageOrigin()) })
  app.addHook("onClose", async () => previewServer.close())
  const previewRoots = (): string[] => previewRootsOf(poller.current(), { managedRoot: deps.managed?.root, homeOf: (space) => spaceHomes.get(space), extraFoldersOf: (agent) => (worktrees.find(agent)?.extras ?? []).map((extra) => extra.folder) })
  registerHtmlPreviewRoute(app, { managedRoot: deps.managed?.root, server: previewServer, tokens: previewTokens, roots: previewRoots, devicePreviews, fromDevice: deviceGate ? (req) => deviceGate.isDevice(req) : undefined })
  if (deviceGate) registerDevicePreviewRoute(app, { tokens: previewTokens, fromDevice: (req) => deviceGate.isDevice(req), frameAncestors: () => [devicePageOrigin()].filter((origin): origin is string => origin !== null) })
  registerArtifactRoutes(app, { store: artifactStore, cardOf: (id) => deps.leadDesk?.data().decisions.find((card) => card.id === id), leadOnly: deviceGate ? (request) => deviceGate.leadOnly(request) : undefined })
  registerArtifactPreviewRoute(app, { roots: previewRoots, managedRoot: deps.managed?.root, tokens: previewTokens, fromDevice: deviceGate ? (req) => deviceGate.isDevice(req) : undefined })
  registerLocalImageRoute(app, { roots: previewRoots })
  if (deps.visualCheck) {
    visualGate = createVisualGate({
      ...deps.visualCheck,
      roots: previewRoots,
      allowed: htmlAllowed,
      isLead: (workspaceId) => workspaceId === deps.leadDesk?.data().workspaceId,
      sendFix: async (paneId, sessionId, text) => {
        // Fresh snapshot under the shared guard; only the same agent session that linked the page.
        const ran = await runFreshUnderGuard(guard, poller)((fresh) => sendToSame(fresh, paneId, sessionId, (me) => sendSystem(me, text)))
        return ran.ok && ran.value
      },
    })
    registerVisualRoutes(app, { gate: visualGate })
  }
  registerMdPreviewRoute(app, { roots: previewRoots })
  manage = registerManageRoutes(app, { prWatch, engine, poller, previewRoots, spaceHomes, groups, formerNames, withFreshSnapshot, refreshSnapshot, settings, worktrees, worktreeCleaner, addNote, folderAgents, repoRecords, isIdle, ...(deps.accounts ? { accounts: deps.accounts } : {}) })
  registerGroupRoutes(app, { groups, poller, withFreshSnapshot })
  registerCommandRoute(app, { poller, engineCommands: deps.engineCommands, modelOf: (agent) => settings.model(agent) })
  registerChangesRoutes(app, { findAgent, worktrees, reader: changesReader })
  if (gate && gateCards) registerGateRoutes(app, { gate, cards: gateCards, poller, withFreshSnapshot, isIdle, hasPr: (agent) => agentPrs.get(agent.cwd) != null })
  // A place switch saves where the agent's next session runs, and gives back what puts it where it was.
  async function placeTo(agent: SnapshotAgent, plan: PlaceSwitch): Promise<(() => Promise<void>) | null> {
    const was = { model: settings.model(agent), effort: settings.effort(agent), provider: deps.providers?.startedProvider(agent) ?? null, providerModel: deps.providers?.agentModel(agent) ?? null }
    const lead = deps.leadDesk?.data().paneId === agent.paneId
    const leadWas = lead ? (deps.leadEngine?.store.get() ?? null) : null
    if (deps.providers) {
      if (!(await deps.providers.switchAgent(agent, plan.provider, plan.provider === null ? null : plan.model))) return null
    } else if (plan.provider !== null) return null
    await settings.setModel(agent, plan.provider === null ? plan.model : null)
    await settings.setEffort(agent, plan.effort)
    if (lead && deps.leadEngine) await deps.leadEngine.store.set({ kind: plan.kind, provider: plan.provider, model: plan.model, ...(plan.effort === null ? {} : { effort: plan.effort }) })
    const key = { paneId: agent.paneId, name: agent.name }
    const pickWas = plan.account === undefined ? null : (deps.accounts?.pickOf(key, agent.agentType) ?? null)
    if (plan.account !== undefined && !(await deps.accounts?.setPick(key, agent.agentType, plan.account.pick))) return null
    return async () => {
      if (plan.account !== undefined) await deps.accounts?.setPick(key, agent.agentType, pickWas)
      await deps.providers?.switchAgent(agent, was.provider, was.providerModel)
      await settings.setModel(agent, was.model)
      await settings.setEffort(agent, was.effort)
      if (lead && deps.leadEngine) await deps.leadEngine.store.set(leadWas)
    }
  }
  const freshFolderOf = (agent: SnapshotAgent): Promise<string | null> =>
    freshFolder(worktrees.find(agent), {
      folderFor: adapterFor(agent.agentType)?.worktreeFolder,
      mainCheckout: (folder) => mainCheckout(folder, git),
      isDirectory,
    })
  registerAgentRoutes(app, {
    settings,
    poller,
    withFreshSnapshot,
    isIdle,
    switching,
    stopRun: (paneId) => engine.stopRun(paneId),
    addNote,
    startFresh: engine.startFresh?.bind(engine),
    freshFolderOf,
    freshStarted: (agent) => {
      freshStatus.started(agent)
      startContext.started({ paneId: agent.paneId, workspaceId: agent.workspaceId })
    },
  })
  const placeSwitches = createPlaceSwitches({
    settings,
    poller,
    withFreshSnapshot,
    run: runFreshUnderGuard(guard, poller),
    isIdle,
    switching,
    stopRun: (paneId) => engine.stopRun(paneId),
    addNote,
    handovers,
    shiftsOf: (paneId) => engine.shiftsOf?.(paneId) ?? [],
    ...(deps.providers ? { providers: placeProviders(deps.providers) } : {}),
    kinds: deps.placeKinds ?? (() => startKinds()),
    allKinds: deps.placeAllKinds ?? (deps.placeKinds ? () => [] : () => knownKinds()),
    loginWorks: (kind) => deps.leadEngine?.facts().loginWorks(kind) ?? Promise.resolve(null),
    isLead: (agent) => deps.leadDesk?.data().paneId === agent.paneId,
    leadPicked: async (pick) => {
      if (deps.leadEngine) await deps.leadEngine.store.set({ kind: pick.kind, provider: pick.provider, model: pick.model, ...(pick.effort === null ? {} : { effort: pick.effort }) })
    },
    ...(deps.accounts
      ? {
          accounts: (agent, lead) => {
            const space = poller.current()?.spaces.find((one) => one.id === agent.workspaceId)
            return deps.accounts && space ? accountChoiceView({ kind: agent.agentType, agent: { paneId: agent.paneId, name: agent.name }, space, lead }, deps.accounts) : null
          },
        }
      : {}),
  })
  placeSwitches.register(app)
  if (deps.presets)
    registerPresetRoutes(app, {
      store: deps.presets,
      poller,
      withFreshSnapshot,
      places: placeSwitches,
      roleOf: (agent) => settings.role(agent),
      isLead: (agent) => deps.leadDesk?.data().paneId === agent.paneId,
      has: (kind, what, id) => (what === "model" ? modelOption(kind, id) : effortOption(kind, id)) !== null,
      deskId: () => deps.leadDesk?.data().workspaceId ?? null,
    })
  poller.onTick?.((snapshot) => placeSwitches.check(snapshot))
  registerResearchRoutes(app, {
    research: () => leadRuntime?.research ?? null,
    leadOnly: deviceGate ? (request) => deviceGate.leadOnly(request) : undefined,
    home: () => {
      const pick = deps.presets?.presetFor(null).roles.builder
      const kind = pick?.kind ?? SUPPORTED_AGENT_TYPES.find((one) => adapterFor(one)?.available?.() !== false) ?? null
      return { models: kind === null ? [] : researchModelChoices(adapterFor(kind)), login: (pick?.provider ?? null) === null }
    },
    presets: () => {
      const budget = leadRuntime?.research?.budget() ?? DEFAULT_BUDGET
      return Object.fromEntries((deps.presets?.all() ?? []).map((preset) => [preset.id, presetResearch(preset.id, preset.research, budget)]))
    },
  })
  registerHandoverRoutes(app, { poller, withFreshSnapshot, handovers, notebooks, spaceHomes, isMine: (agent) => settings.mine(agent) })
  registerWorkflowRoutes(app, {
    poller,
    withFreshSnapshot,
    spaceHomes,
    kinds: SUPPORTED_AGENT_TYPES.map((kind) => {
      const headless = adapterFor(kind)?.headless
      return { kind, delivered: headless?.takesGuidance === true, session: headless?.session !== undefined, tools: hasGot6Tools(kind) }
    }),
    ...(deps.guidanceSent ? { sent: deps.guidanceSent } : {}),
  })
  if (deps.limitsHistory) registerLimitsHistoryRoutes(app, { history: deps.limitsHistory })
  if (deps.spendCap) registerSpendCapRoutes(app, { poller, withFreshSnapshot, spaceHomes, spendCap: deps.spendCap })
  registerFinishRoutes(app, { ...finishDeps, withFreshSnapshot })
  registerSpendLimitRoutes(app, { poller, withFreshSnapshot, spaceHomes, globalTokens: () => Number(deps.got6Settings?.value("spendingSpaceTokens") ?? SETTING_DEFAULTS.spendingSpaceTokens) })
  if (deps.shellRuns) {
    const shellRuns = deps.shellRuns
    const folderOf = createShellFolders<EngineSpace, SnapshotAgent>({
      homeFolder: (space, agents) => homes.currentHomeFolder(space, agents),
      ownWorktree: async (agent) => (await freshFolderOf(agent)) ?? onlyWorktree(folderAgents.find(agent)),
    })
    registerShellRoutes(app, { poller, withFreshSnapshot, runs: shellRuns, folderOf, sendPrompt })
    app.addHook("onClose", async () => shellRuns.killAll())
  }
  if (deps.leftovers) registerLeftoverRoutes(app, { leftovers: deps.leftovers, withFreshSnapshot })
  // Sampled only when the page asks; the page asks only while it is visible.
  // Read when the Lead settings page asks; nothing runs on a timer.
  app.get("/api/low-resources", async () => ({ line: lowResourcesLine((deps.machineLoad ?? realMachineLoad)()) }))
  if (deps.resources) {
    const { resources } = deps
    // hibernated: the memory the sleeping agents' stopped processes held, as measured just before each stopped.
    app.get("/api/resources", async () => ({ report: await resources.read(), ...hibernatedTotal(poller.current()?.agents ?? []) }))
  }
  registerStandupRoute(app, {
    withFreshSnapshot: withStandupGuard,
    poller,
    limiter: deps.standups ?? createStandupLimiter(),
    isIdle: (agent) => !switching.has(agent.paneId) && isIdle(agent),
    promptedSince: (paneId, since) => store.all().some((message) => message.kind === "prompt" && message.paneId === paneId && message.at >= since),
    send: (agent, text) => sendPrompt(agent, text, undefined, undefined, true),
    maxTextLength: MAX_TEXT_LENGTH,
  })

  if (deps.extensions) {
    const skillCommand = deps.skillCommand ?? (async (kind: string, name: string) => (await adapterFor(kind)?.skillCommand?.(name)) ?? null)
    const actions = { grants, git, managedRoot: deps.managed?.root, acceptArgs: (kind: string) => adapterFor(kind)?.integrationArgs, skillCommand, isKind: (kind: string) => adapterFor(kind) !== null }
    registerExtensionRoutes(app, deps.extensions, actions)
    // An extension turned off, removed or changed keeps no folder it prepared ready to open.
    deps.extensions.onStop((name) => grants.revokeWhere((grant) => name === null || grant.source.startsWith(`${name} `)))
  }
  if (deps.leadDesk && leadRuntime && deps.activity) {
    const desk = deps.leadDesk
    registerProofRoute(app, {
      card: (id) => desk.data().decisions.find((card) => card.id === id),
      agent: (paneId) => {
        const agent = (poller.current()?.agents ?? []).find((one) => one.paneId === paneId)
        return agent === undefined ? null : { cwd: agent.cwd, branch: agent.folder?.branch ?? null }
      },
      leadPaneId: () => desk.data().paneId,
      messages: () => store.all(),
      log: deps.activity,
      gh: deps.prStatusGh ?? null,
      now,
    })
  }
  if (deps.leadDesk && leadRuntime) {
    const registered = registerLeadDeskRoutes(app, {
      desk: deps.leadDesk,
      runtime: leadRuntime,
      memoryOf: (id) => deps.leadMemory?.(id) ?? Promise.resolve(""),
      engine,
      withFreshSnapshot,
      guard,
      run: runFreshUnderGuard(guard, poller),
      current: () => poller.current(),
      managedRoot: deps.managed?.root,
      homeFolder: (space, agents) => homes.currentHomeFolder(space, agents),
      rememberHome: steps.rememberHome,
      rememberStart: (agent, run) => steps.rememberStart(agent, run?.provider === null ? (run.model ?? null) : null, false, run?.effort ?? null),
      // A provider sets its model through its environment, so only the effort goes on the command line then.
      leadArgs: (run) => savedRunArgs(run.kind, run.provider === null ? run.model : null, run.effort ?? null),
      rememberAvatar: steps.rememberAvatar,
      startContext,
      refreshSnapshot,
      leadRun: () => resolveLeadEngine(deps.leadEngine?.store.get() ?? null, (deps.leadEngine?.facts ?? defaultLeadFacts)(), deps.leadEngine?.store.unusable() === true),
      leadReady: (run) => run.provider === null || deps.providers?.ready(run.provider) === true,
      leadHeld: leadIsHeld,
      leadConnectors: () => deps.got6Settings?.tokenSettings().leadConnectors !== false,
      pinLead: async (agent, run) => (run.provider === null ? true : (deps.providers?.setAgent(agent, run.provider, run.model) ?? Promise.resolve(false))),
      send: (agent, text, tag) => sendPrompt(agent, text, undefined, undefined, false, [], false, undefined, [], tag),
      addNote,
      leadNote: (source, text) => addNote(source, text, false, true),
      now,
      actions: { homes: spaceHomes, settings, clones: cloneApprovals, deletes: deleteApprovals, extras: extraAttacher, ...(deps.bugReports ? { bugs: deps.bugReports } : {}) },
      fromDevice: deviceGate ? (request) => deviceGate.leadOnly(request) : undefined,
      deviceName: (request) => whoAsks(request).device,
      plans: leadPlans,
      answered: async (decision) => {
        const card = cardEntry(decision)
        if (card !== null) await recordDecision({ workspaceId: card.workspaceId, ...card.entry })
      },
    })
    scheduled = registered.scheduled
    if (leadRuntime) followSend = (to, text) => leadRuntime.followUpSend(to, text)
  }
  if (deps.phone && phoneStore && deviceListener && deviceGate) {
    // The lead's chat and open cards, nothing else: what a phone reads.
    const phoneLead = (): PhoneLeadView => {
      const data = deps.leadDesk?.data()
      const workspaceId = data?.workspaceId ?? null
      const paneId = data?.paneId ?? null
      const agent = paneId === null ? undefined : poller.current()?.agents.find((candidate) => candidate.paneId === paneId && candidate.workspaceId === workspaceId)
      const lead = paneId === null ? null : { name: agent?.name ?? "Got6", paneId, status: agent?.status ?? "gone", running: agent !== undefined }
      const lines = workspaceId === null ? [] : [...store.all(), ...store.notes()].filter((line) => line.workspaceId === workspaceId).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
      return { lead, paused: data?.paused ?? false, messages: workspaceId === null ? [] : phoneMessages(lines, workspaceId), decisions: phoneDecisions(leadRuntime?.view().decisions ?? [], paneId), sets: phoneSets(leadRuntime?.view().sets ?? [], paneId) }
    }
    const port = (): number | null => {
      const address = app.server.address()
      return typeof address === "object" && address !== null ? address.port : null
    }
    const phone = registerPhoneRoutes(app, { store: phoneStore, pairing: deps.phone.pairing ?? createPairing(deps.phone.now ?? now), listener: deviceListener, gate: deviceGate, interfaces: deps.phone.interfaces, port, allowAddress: deps.phone.allowAddress, portFor: deps.phone.portFor, lead: phoneLead, now: deps.phone.now ?? now, servePorts: deps.phone.servePorts, portFree: deps.phone.portFree, tailscale: deps.phone.tailscale, hostSetup: deps.phone.hostSetup, ping: deps.phone.ping, cut: (deviceId) => {
      // At once: its open streams end and its pages leave presence, in the same call as the removal or scope change.
      stateEvents.closeOwner(deviceId)
      presence.dropOwner(deviceId)
    } })
    // Once the desktop listener has its port: the saved phone listener comes back, or turns off with a note.
    app.addHook("onListen", async () => {
      await phone.restore().catch(() => undefined)
    })
    // Codes and sessions end on their own: the listener stops soon after nothing needs it.
    const settleTimer = setInterval(() => void phone.settle().catch(() => undefined), PHONE_SETTLE_MS)
    settleTimer.unref()
    app.addHook("onClose", async () => clearInterval(settleTimer))
  }
  if (deps.customThemes) registerThemeRoutes(app, deps.customThemes)
  if (deps.voiceModels) registerVoiceRoutes(app, deps.voiceModels)
  if (deps.styleNotes) registerStyleNotesRoutes(app, deps.styleNotes)
  if (deps.ownerProfile) registerOwnerProfileRoutes(app, deps.ownerProfile)
  if (scheduler) {
    registerScheduleRoutes(app, { scheduler })
    // Checked at start (what is due, what was missed) and then every minute.
    let timer: NodeJS.Timeout | null = null
    app.addHook("onReady", () => {
      void scheduler.tick().catch(() => undefined)
      timer = setInterval(() => void scheduler.tick().catch(() => undefined), SCHEDULE_CHECK_MS)
      timer.unref()
    })
    app.addHook("onClose", async () => {
      if (timer) clearInterval(timer)
    })
  }

  // Before the first request: a handover the last run was cut off in is claimed again, so no message slips in before its
  // notebook and the new session's first message go. It reads the engine, not a poll: a poll runs the tick listeners, and one
  // that sends waits for the MCP address, which comes only after this hook, so Got6 stopped at Fastify's 10 s limit.
  app.addHook("onReady", async () => {
    const snapshot = poller.current() ?? (await engine.snapshot().catch(() => null))
    if (snapshot) handovers.adopt(snapshot)
  })

  return app
}
