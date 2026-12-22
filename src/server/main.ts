#!/usr/bin/env node
import { execFile } from "node:child_process"
import { createInterface } from "node:readline/promises"
import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { mkdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { FastifyInstance } from "fastify"
import { claudeFolderNow } from "./cli/claudeFolderNow.js"
import { defaultAccountEnvNow } from "./cli/accountEnvNow.js"
import { setClaudeFolderSource } from "./engine/claude/claudeFolderSource.js"
import { openAgentSettings, type AgentSettings } from "./engine/agentSettings.js"
import { readClaudeSources, readTextFile } from "./engine/claude/claudeSettingsRead.js"
import { notesWriteAllowed } from "./permissions/notesAccess.js"
import { isPlainSpaceFolder } from "./spaces/folderSpaces.js"
import { openSettingsStore } from "./settings/settingsStore.js"
import { openAccountsStore, type AccountsStore } from "./usage/accountsStore.js"
import { openLeadEngineStore } from "./settings/leadEngineStore.js"
import { openPresetStore } from "./presets/presetStore.js"
import { openResearchStore } from "./lead/researchStore.js"
import { NO_PICK } from "../shared/presets.js"
import { leadFacts } from "./settings/leadFacts.js"
import { leadChoices, type LeadChoice } from "./settings/leadEngineRoutes.js"
import { openJiraStore } from "./connectors/jira/index.js"
import { openProvidersStore, type ProvidersStore } from "./settings/providersStore.js"
import { createAccountUsage, readingsFrom } from "./usage/accountUsage.js"
import { createAccountProcesses, type AccountProcesses } from "./usage/accountLogin.js"
import { listHomeEntries } from "./usage/foundFolders.js"
import { createSpendCap } from "./usage/spendCap.js"
import { createSpending, spendingAgents, spentTodayFromLogs } from "./usage/spending.js"
import { createSettingsService, type SettingsService } from "./settings/settingsService.js"
import { buildApp, type AppDeps } from "./http/app.js"
import { spawnLauncher } from "./shell/openPath.js"
import { vsCodeFinder } from "./shell/vsCode.js"
import { findProgram } from "./shell/programPath.js"
import { isDirectory, readBoundedFile } from "./core/folders.js"
import { resolveDataDir } from "./core/dataDir.js"
import { checkDataFolder, dataCheckLines } from "./core/data/dataVersion.js"
import { readEnv } from "./core/env.js"
import type { Engine, EngineSnapshot } from "./engine/engine.js"
import { createMemoryEngineEvents } from "./engine/engineEvents.js"
import { storeEngineNotes, trackEngineHelpers } from "./engine/engineReplies.js"
import { createPermissionHost } from "./permissions/permissionHost.js"
import { PERMISSION_MCP_ROUTE } from "./permissions/permissionMcp.js"
import { createCommandRunner } from "./lead/commandRunner.js"
import { createSearchRunner } from "./lead/searchRunner.js"
import type { PermissionRouteDeps } from "./permissions/permissionRoutes.js"
import { createPermissionRequests } from "./permissions/permissions.js"
import { createSubagentTracker, type SubagentTracker } from "./engine/subagents.js"
import { openEngineSessions, openEngineSpaces } from "./engine/engineSessions.js"
import { ownedSpawn, realScopeWrap } from "./engine/ownedProcess.js"
import { createOpenLinks } from "./core/openLinks.js"
import { openPhoneStore } from "./phone/deviceStore.js"
import { createSignIn } from "./http/signIn.js"
import { createProcessEngine } from "./engine/processEngine.js"
import { createConnectionsStore, type ConnectionsStore } from "./settings/connectionsStore.js"
import { createEngineCommandList, type EngineCommandList } from "./engine/engineCommandList.js"
import { exitWhenClosed } from "./cli/stdinLifetime.js"
import { parseCommand, requestOpen, requestRestart, restartLines, setupLines, setupState, startLines, statusJson, statusLines, statusReport, uninstallLines, USAGE } from "./cli/cli.js"
import { runService } from "./service/serviceCommand.js"
import { mayOpenBrowser } from "./cli/browserOpen.js"
import { realServiceDeps } from "./service/serviceWiring.js"
import { DEFAULT_HOOK_SCRIPTS, claudeSettingsPath, setupItemLabel, type SetupItem } from "./engine/claude/installHook.js"
import { cookieNameFor } from "./http/sessionGate.js"
import { installSource, runUpdate, updateCheckout, type UpdateDeps } from "./updates/update.js"
import { updateNpm, type NpmUpdateDeps } from "./updates/npmUpdate.js"
import { checkForUpdate } from "./updates/updateCheck.js"
import { diskDistBackup } from "./updates/distBackup.js"
import { openHeldPrompts } from "./updates/heldPrompts.js"
import { forkServer, receiveHello, RESTART_EXIT_CODE, supervise, SUPERVISED_ENV, tell } from "./cli/supervisor.js"
import { isUpdateChannel, type UpdateChannel, type UpdateMode } from "../shared/update.js"
import { kokoroChosen } from "../shared/got6Settings.js"
import { runUpdateStep, updateRunnerWith } from "./updates/updateRunner.js"
import { fetchOutcome } from "./repos/cloneFetch.js"
import { alreadyRunningMessage, releaseServerFile, runningPort } from "./core/instance.js"
import { runningLine } from "./cli/startOutput.js"
import { exitOnSignals, exitSignals, runOnExit } from "./cli/exitSignals.js"
import { createPoller, type Poller } from "./engine/poller.js"
import { openProfile } from "./settings/profile.js"
import { openFirstRun } from "./settings/firstRunStore.js"
import { miseDeps, shimNotInstalled } from "./settings/miseShim.js"
import { readLinuxFamily } from "./settings/installCommands.js"
import { keepStatusFields } from "./usage/accountStatus.js"
import { isFile, runCheck, type Runnable } from "./settings/setupChecks.js"
import { createChoices } from "./settings/agentChoices.js"
import { findInstalled, openRealInstaller } from "./install/installWiring.js"
import { describeAgy, findAgy } from "./engine/antigravity/antigravityProgram.js"
import type { SetupDeps } from "./settings/setupRoutes.js"
import { openSpaceGroups } from "./spaces/spaceGroups.js"
import { openReadState } from "./messages/readState.js"
import { modesToAuto, openSpaceHomes, trustedSpaceFolders, type SpaceHomes } from "./spaces/spaceHomes.js"
import { hasWorkflowFolder } from "./spaces/workflowPack.js"
import { gitRemoteOf, seedTrustedOrgs } from "./repos/repoTrustPolicy.js"
import { openTrustedOrgs } from "./repos/trustedOrgs.js"
import { openApprovedFolders } from "./repos/approvedFolders.js"
import { defaultRules } from "./repos/outsideFolders.js"
import { openStore, type Store } from "./messages/store.js"
import { startedReply } from "./extensions/startedAgent.js"
import { realShellLaunch, shellEnv, spawnShell } from "./shell/shellCommand.js"
import { openTerminalWindow, realTerminalDeps } from "./shell/terminalWindow.js"
import { openShellRuns } from "./shell/shellRuns.js"
import { CHECK_MS, createLeftovers, killTree } from "./processes/leftovers.js"
import { createResources, realResourceSample } from "./usage/resources.js"
import { realProcessTools } from "./processes/processList.js"
import { createImageStore, scheduleImageSweep } from "./messages/images.js"
import { openLimitsFile } from "./usage/limitsFile.js"
import { openLimitsHistory } from "./usage/limitsHistory.js"
import { runGit, runGitClone } from "./core/git.js"
import { runGh } from "./core/gh.js"
import { createBugReports } from "./core/bugReport.js"
import { logFilePath, readFileEnd } from "./core/errorLog.js"
import { checkoutPlace, createAgentPrs, ghMergeCheck } from "./prs/agentPrs.js"
import { openGateStore } from "./gates/gateStore.js"
import { createPageChecker } from "./gates/visualBrowser.js"
import { openVisualStore } from "./gates/visualStore.js"
import { spaceLimitArgs } from "./extensions/integrationGrants.js"
import { resolveManagedRoot } from "./repos/managedRepo.js"
import { folderChecker, projectFinder } from "./repos/projectFinder.js"
import { createUsageTracker, reportEngineUsage, type UsageTracker } from "./usage/usage.js"
import { createWorktreeCleaner } from "./worktrees/worktreeCleanup.js"
import { sweepWorktrees } from "./worktrees/startupSweep.js"
import { openWorktreeRecords, type WorktreeRecords } from "./worktrees/worktreeRecords.js"
import { extraFolders } from "./worktrees/extraWorktrees.js"
import { leadLimitsOf } from "./lead/leadLimits.js"
import { leadNotesFolder, readLeadMemory } from "./lead/leadMemory.js"
import { diskNotebooks } from "./handover/notebooks.js"
import { diskSpaceDecisions } from "./spaces/spaceDecisions.js"
import { openExtensions } from "./extensions/extensions.js"
import { openLeadDesk, type LeadDesk } from "./lead/leadDesk.js"
import { openLeadDone } from "./lead/leadDone.js"
import { openLeadWake } from "./lead/leadWakeStore.js"
import { openOutbox } from "./restart/outbox.js"
import { openCutOff } from "./restart/cutOff.js"
import { openLeadQueue } from "./lead/leadQueueStore.js"
import { openLeadPlans } from "./lead/leadPlans.js"
import { openLimitWaits } from "./engine/limitWaitStore.js"
import { openPrSnapshots } from "./prs/prSnapshotStore.js"
import { openPrWatchList } from "./spaces/prWatchList.js"
import { createPostedWatch, openPostedBook, type PostedBook } from "./prs/postedComments.js"
import { openStepStore } from "./agentTools/stepStore.js"
import { openArtifactStore } from "./agentTools/artifactStore.js"
import { openSchedule } from "./lead/scheduleStore.js"
import { openCustomThemes } from "./settings/customThemes.js"
import { createVoiceModels } from "./settings/voiceModels.js"
import { openOwnerProfileStore } from "./settings/ownerProfileStore.js"
import { openStyleNotes } from "./settings/styleNotes.js"
import { openFolderAgents, type FolderAgents } from "./worktrees/folderAgents.js"
import { folderRunDirs } from "./worktrees/folderGuard.js"
import { openRepoRecords, type RepoRecords } from "./repos/repoRecords.js"
import { accountDefaultFolder, accountKindFacts, bindAccountFolders, startModelLists, accountOwner, accountStatusRun, adapterFor, agentsRecentFolders, installFolders, kindInstall, providerHostKind, setupKinds, planAccounts, savedRunArgs, startOptionsHelp } from "./engine/adapters.js"
import { noteArtifactsSeen } from "./engine/artifactsSeen.js"
import { createPlanUsagePoller } from "./engine/planUsage.js"
import { ownLoginUsed } from "./http/ownLoginFacts.js"
import { openActivityLog, redactSecrets, type ActivityLog } from "./messages/activityLog.js"
import { createActivityCleanup, scheduleActivitySweep } from "./messages/activityRetention.js"

const HOST = "127.0.0.1"
const FIRST_PORT = 4517
const PORT_ATTEMPTS = 50
const POLL_INTERVAL_MS = 2000
const PROJECT_ROOT = fileURLToPath(new URL("../../", import.meta.url))
const WEB_ROOT = path.join(PROJECT_ROOT, "dist", "web")

function newSecret(): string {
  return randomBytes(32).toString("hex")
}

function isAddressInUse(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "EADDRINUSE"
}

// preferred: the port before a restart, so the open page reconnects to the same address.
async function listenOnFreePort(app: FastifyInstance, preferred: number | null = null): Promise<number> {
  if (preferred !== null) {
    try {
      await app.listen({ host: HOST, port: preferred })
      return preferred
    } catch (error) {
      if (!isAddressInUse(error)) throw error
    }
  }
  for (let port = FIRST_PORT; port < FIRST_PORT + PORT_ATTEMPTS; port++) {
    try {
      await app.listen({ host: HOST, port })
      return port
    } catch (error) {
      if (!isAddressInUse(error)) throw error
    }
  }
  throw new Error(`No free port between ${FIRST_PORT} and ${FIRST_PORT + PORT_ATTEMPTS - 1}.`)
}

// Long enough for the first poll to list every agent.
const SWEEP_DELAY_MS = 20_000

function pollForever(poller: Poller): void {
  const tick = async (): Promise<void> => {
    try {
      await poller.tick()
    } catch (error) {
      console.error(`Poll failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    setTimeout(tick, POLL_INTERVAL_MS)
  }
  void tick()
}

function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]]
  execFile(command, args, (error) => {
    if (error) console.error(`Could not open a browser; open the URL above by hand.`)
  })
}

interface OpenedEngine {
  engine: Engine
  // The agents with a running process, and its id.
  runPids: () => { paneId: string; pid: number }[]
  // The guidance an agent's last run start was told.
  guidanceSentOf: (paneId: string) => string | null
  connect: (poller: Poller) => void
  // Permission prompts from the agents.
  permissions: PermissionRouteDeps
  // Tells the engine where Got6 listens, once it does.
  listening: (port: number) => void
  // "What it did" logs of the agents.
  activity: ActivityLog
  // Replies the engine pushes; the app stores them.
  replies: NonNullable<AppDeps["replies"]>
}

// The first-run setup's checks and hooks.
async function setupDeps(dir: string, processes: AccountProcesses, providers: ProvidersStore, lead: () => Promise<LeadChoice[]>): Promise<SetupDeps> {
  const linux = await readLinuxFamily(process.platform)
  const runnableNow = (name: string): Runnable => {
    const found = findProgram(name, process.env, process.platform, process.execPath, installFolders(name, process.env, process.platform, os.homedir()))
    return found.ok ? "found" : found.reason
  }
  // Which agents and providers the owner uses. Who can lead comes from the lead engine's list.
  const choices = createChoices({
    platform: process.platform,
    env: () => process.env,
    kinds: setupKinds,
    providerHost: providerHostKind,
    providers: () => providers.view(),
    kindCheck: async (kind) => {
      if (kind.describe !== null) return kind.describe(runnableNow(kind.command), process.env)
      const check = kind.checkId === null ? null : await setup.check(kind.checkId, { account: false })
      return check === null ? { state: "no-answer", text: `${kind.label} was not checked.`, fix: null, command: null, link: null } : { state: check.state, text: check.text, fix: check.fix, command: check.command, link: check.link }
    },
    program: runnableNow,
    install: kindInstall,
    lead,
    signedIn: (kind) => signedInFor(kind, dir),
  })
  const setup: SetupDeps = {
    firstRun: await openFirstRun(dir, () => choices.ids()),
    choices,
    check: (id, want) =>
      runCheck(
        id,
        {
          find: (name) => findInstalled(name, process.env, process.platform, os.homedir()),
          runnable: runnableNow,
          gh: runGh,
          shimNotInstalled: (name, file) => shimNotInstalled(name, file, miseDeps(process.env, process.platform)),
          codexSignedIn: async () => (await adapterFor("codex")?.planUsage?.signedIn?.({ env: { ...process.env, ...defaultAccountEnvNow(dir, "codex") }, homedir: os.homedir(), platform: process.platform, readFile: readBoundedFile, exists: isFile })) ?? null,
          agy: async () => describeAgy(findAgy(process.env, process.platform, os.homedir()) !== null, process.platform, process.env),
          claudeAccount: async () => {
            const folder = claudeFolderNow(dir)
            // The usual folder runs as the owner's own claude does: macOS looks for another Keychain entry once the variable is set.
            const run = accountStatusRun("claude", folder === accountDefaultFolder("claude") ? null : folder)
            const status = run === null ? null : await processes.runOnce(run, run.parse)
            return status === null ? null : keepStatusFields(status)
          },
          ghTokenInEnv: [process.env.GH_TOKEN, process.env.GITHUB_TOKEN].some((token) => token !== undefined && token !== ""),
          linux,
          claudeSignedIn: async () => (await adapterFor("claude")?.planUsage?.signedIn?.({ env: { ...process.env, CLAUDE_CONFIG_DIR: claudeFolderNow(dir) }, homedir: os.homedir(), platform: process.platform, readFile: readBoundedFile })) ?? null,
        },
        process.platform,
        want,
      ),
    // Exactly what `got6 setup` does, once the page has its confirm.
    hooks: { state: () => setupState(claudeSettingsPath(claudeFolderNow(dir)), DEFAULT_HOOK_SCRIPTS), apply: () => setupLines(claudeSettingsPath(claudeFolderNow(dir)), DEFAULT_HOOK_SCRIPTS, async () => true) },
    projects: projectFinder(),
    folder: folderChecker(defaultRules(dir, resolveManagedRoot(), [claudeFolderNow(dir)])),
  }
  return setup
}

// The model and effort the owner chose at start or switched to, as the agent kind's own start arguments.
function modelArgs(settings: AgentSettings, agent: { paneId: string; name: string; kind: string }, provider: { id: string; modelSet: boolean } | null = null): string[] {
  return savedRunArgs(agent.kind, settings.model(agent), settings.effort(agent), provider)
}

// Whether the kind's own login is there: false only when known missing, null when it cannot be told.
async function signedInFor(kind: string, dir: string): Promise<boolean | null> {
  const env = kind === "claude" ? { ...process.env, CLAUDE_CONFIG_DIR: claudeFolderNow(dir) } : { ...process.env, ...defaultAccountEnvNow(dir, kind) }
  return (await adapterFor(kind)?.planUsage?.signedIn?.({ env, homedir: os.homedir(), platform: process.platform, readFile: readBoundedFile, exists: isFile }).catch(() => null)) ?? null
}

// Spaces as folders (beta): an agent in a plain space folder gets its repos and the guard on each run; null for any other.
type FolderSpaceStores = { repos: RepoRecords; agents: FolderAgents }
function folderSpaceRun(stores: FolderSpaceStores, agent: { paneId: string; name: string }): { dirs: string[] } | null {
  const record = stores.agents.find(agent)
  return record === null ? null : { dirs: folderRunDirs(record, stores.repos) }
}

// Makes a folder a run may read before it starts; a failure leaves reading to ask.
function makeFolder(folder: string): void {
  try {
    mkdirSync(folder, { recursive: true })
  } catch {
    // Reading an image there then asks, as before.
  }
}

async function openEngine(dir: string, store: Store, usage: UsageTracker, subagents: SubagentTracker, ownSecrets: readonly string[], spaceHomes: SpaceHomes, worktrees: WorktreeRecords, agentSettings: AgentSettings, folder: FolderSpaceStores, leadDesk: LeadDesk, got6Settings: SettingsService, accounts: AccountsStore, providers: ProvidersStore, engineCommands: EngineCommandList, connections: ConnectionsStore, memory: { of: (paneId: string) => Promise<number | null> }, connectorSecrets: () => readonly string[], prPosted: PostedBook): Promise<OpenedEngine> {
  const sessions = await openEngineSessions(dir)
  const spaces = await openEngineSpaces(dir)
  const events = createMemoryEngineEvents((error) => console.error(`Engine event failed: ${error instanceof Error ? error.message : String(error)}`))
  let endpointUrl: string | null = null
  // Runs that need Got6's MCP endpoint wait for this: Fastify's onReady hooks can ask for a run before listening() below.
  let endpointKnown: () => void = () => undefined
  const endpointReady = new Promise<void>((resolve) => (endpointKnown = resolve))
  const requests = createPermissionRequests()
  // Late-bound: the log needs the host's tokens and the host tells the log its answers.
  let activity: ActivityLog | null = null
  const host = createPermissionHost({
    requests,
    dir,
    url: () => endpointUrl,
    // The lead's notes: a write inside the desk's folder or the lead's memory folder is allowed unasked, when the owner turned that on.
    autoAllow: async (paneId, ask) => {
      const data = leadDesk.data()
      if (data.paneId !== paneId || data.personId === null || got6Settings.value("leadNotesWithoutAsking") !== true) return null
      // The desk counts only as a plain space folder, never a repo checkout.
      const cwd = sessions.list().find((session) => session.paneId === paneId)?.cwd ?? null
      const desk = (await isPlainSpaceFolder(resolveManagedRoot(), cwd)) ? cwd : null
      const notes = leadNotesFolder(dir, data.personId)
      const folders = [...(desk === null ? [] : [desk]), ...(notes === null ? [] : [notes])]
      return (await notesWriteAllowed(ask.writes, folders)) ? "Allowed: the lead's notes folder (Settings)." : null
    },
    answered: (paneId, ask, outcome) => activity?.record(paneId, "", { kind: "permission", toolName: ask.toolName, description: ask.description, allowed: outcome.allow, reason: outcome.reason }),
  })
  const log = openActivityLog({ dir, placeOf: (cwd) => checkoutPlace(cwd), secrets: () => [...ownSecrets, ...host.tokens(), ...providers.secretValues(), ...connectorSecrets()] })
  activity = log
  // The comments agents post on GitHub, read from their tool calls, so the PR watch keeps them quiet.
  const postedWatch = createPostedWatch(prPosted)
  const cleanup = createActivityCleanup({ log, merged: ghMergeCheck(runGh) })
  scheduleActivitySweep(cleanup)
  const engine = createProcessEngine({ memoryOf: (paneId) => memory.of(paneId), commandList: engineCommands, connections, sessions, spaces, events, spawn: ownedSpawn(() => [...ownSecrets, ...providers.secretValues(), ...connectorSecrets()], realScopeWrap((text) => console.log(text))), headlessFor: (kind) => adapterFor(kind)?.headless ?? null, permissions: host, permissionsReady: () => endpointReady, permissionModeOf: (space) => spaceHomes.permissionMode(space), allowRulesOf: (space) => spaceHomes.allowRules(space), workflowPackOf: (space) => spaceHomes.workflow(space) === "owner", trustedOf: (space) => spaceHomes.trusted(space), integrationArgsOf: (space, kind) => spaceLimitArgs(spaceHomes.limits(space), kind, adapterFor(kind)?.integrationArgs), extraDirsOf: (agent) => extraFolders(worktrees.find(agent)), jobLimitsOf: leadLimitsOf(() => leadDesk.data().paneId), modelArgsOf: (agent, provider) => modelArgs(agentSettings, agent, provider), queueHookOn: () => got6Settings.value("commandQueue") === true, worktreeHooksFor: (agent) => worktrees.find(agent)?.deferred !== undefined, folderSpaceOf: (agent) => folderSpaceRun(folder, agent), leadOf: (paneId) => leadDesk.data().paneId === paneId, leadDraftsOn: () => got6Settings.value("talkOn") === true, tokenSettingsOf: () => got6Settings.tokenSettings(), artifactsSeen: noteArtifactsSeen, leadModeOf: () => (got6Settings.value("leadPermissionMode") === "auto" ? "auto" : "ask"), accountOf: (run) => accounts.folderFor(run), providerOf: (run) => providers.startFor(run), outputSecrets: () => connectorSecrets(), readFolder: path.join(dir, "images"), ensureFolder: makeFolder, env: { GOT6_HOOK_HOME: dir }, activity: { record: (paneId, cwd, step, spaceId) => { log.record(paneId, cwd, step, spaceId); postedWatch.step(step) }, endTurn: log.endTurn, ended: (paneId) => void cleanup.ended(paneId) } })
  // When Got6 exits (signals end in process.exit too): whatever still waits is denied and the agents it started stop.
  runOnExit(process, [() => requests.cancelAll(), () => engine.stopAll()])
  const connect = (poller: Poller): void => {
    const findAgent = (paneId: string) => poller.current()?.agents.find((agent) => agent.paneId === paneId)
    storeEngineNotes(events, store)
    reportEngineUsage(events, usage, findAgent)
    trackEngineHelpers(events, subagents)
  }
  const listening = (port: number): void => {
    endpointUrl = `http://${HOST}:${port}${PERMISSION_MCP_ROUTE}`
    endpointKnown()
  }
  return { engine, runPids: () => engine.runPids(), guidanceSentOf: (paneId) => engine.guidanceSent(paneId), connect, permissions: { endpoint: host, requests }, listening, activity: log, replies: { events, linked: log.link } }
}

// The guard and enter hooks come with each run, for an agent kind that has them.
async function hooksReady(kind: string): Promise<boolean> {
  return adapterFor(kind)?.headless?.worktreeHookArgs !== undefined
}

// Yes only from a person at a terminal who types y.
async function askYes(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return /^y(es)?$/i.test((await prompt.question(question)).trim())
  } finally {
    prompt.close()
  }
}

function confirmRemoval(settingsPath: string, yes: boolean): (items: readonly SetupItem[]) => Promise<boolean> {
  return async (items) => yes || askYes(`Remove these from ${settingsPath}: ${items.map(setupItemLabel).join(", ")}? [y/N] `)
}

// checkSettings: say when old entries are in the Claude Code settings; start never changes them.
async function start(open: boolean, checkSettings: boolean, exitWithStdin: boolean): Promise<number> {
  // Under the supervisor: its session key keeps the open page signed in across a restart.
  const hello = await receiveHello(process, process.env)
  if (readEnv(process.env, SUPERVISED_ENV) === "1") process.on("disconnect", () => process.exit(0))
  const dir = resolveDataDir()
  await mkdir(dir, { recursive: true })
  const serverFile = path.join(dir, "server.json")
  const livePort = await runningPort(serverFile)
  if (livePort !== null) {
    console.error(alreadyRunningMessage(livePort, serverFile))
    return 1
  }
  // Before any store opens: back up and upgrade older data, or refuse to start (never start on empty data).
  const dataCheck = await checkDataFolder(dir)
  if (dataCheck.status === "too-old" || dataCheck.status === "failed") {
    console.error(dataCheck.message)
    return 1
  }
  for (const line of dataCheckLines(dataCheck)) console.log(line)
  if (checkSettings) for (const line of await startLines(claudeSettingsPath(claudeFolderNow(dir)), DEFAULT_HOOK_SCRIPTS)) console.log(line)
  // The Default login reads the default account's Claude folder (usage, commands, skills, recent projects).
  setClaudeFolderSource(() => claudeFolderNow(dir))
  const store = await openStore(dir)
  const spaceHomes = await openSpaceHomes(dir)
  await modesToAuto(spaceHomes, store)
  // Once: commit links Got6 added leave Links (owner, 2026-12-01).
  await spaceHomes.dropAutoCommits().catch(() => 0)
  // Once: two stray auto PR links leave Links; owner links stay.
  await spaceHomes.dropStrayPrs().catch(() => 0)
  // Once, in the background: the orgs of spaces trusted so far start the trusted org list (owner, 8 Dec).
  const trustedOrgs = await openTrustedOrgs(dir)
  void trustedSpaceFolders(dir)
    .then((folders) => seedTrustedOrgs({ orgs: trustedOrgs, folders, remoteOf: gitRemoteOf(runGit) }))
    .catch(() => undefined)
  const approvedFolders = await openApprovedFolders(dir)
  const spaceGroups = await openSpaceGroups(dir)
  const readState = await openReadState(dir)
  const profile = await openProfile(dir)
  const agentSettings = await openAgentSettings(dir)
  const worktrees = await openWorktreeRecords(dir)
  // Set once the poller exists; until then nobody is known to be running.
  let liveAgents: () => EngineSnapshot["agents"] | null = () => null
  const extensions = await openExtensions({ dir, startOptions: startOptionsHelp, workspace: resolveManagedRoot(), replyOf: (agent) => startedReply(store.all(), agent, liveAgents()) })
  const repoRecords = await openRepoRecords(dir)
  const folderAgents = await openFolderAgents(dir)
  const leadDesk = await openLeadDesk(dir)
  // A settings change goes to the lead's Activity; nowhere when there is no lead yet.
  let logSetting: (text: string) => void = () => undefined
  const spending = createSpending()
  const spendCap = createSpendCap({ used: (paneId, now) => spending.agentToday(paneId, now), limitsOf: (space) => spaceHomes.spendCap(space), setLimit: (space, kind, tokens) => spaceHomes.setSpendCap(space, { ...spaceHomes.spendCap(space), [kind]: tokens }), stop: (paneId) => engine.stopRun(paneId), exempt: (paneId) => leadDesk.data().paneId === paneId })
  const got6Settings = createSettingsService({
    tokensToday: () => spending.today(Date.now()),
    store: await openSettingsStore(dir),
    sources: () => readClaudeSources({ readText: readTextFile, folder: claudeFolderNow(dir), platform: process.platform }),
    log: (text) => logSetting(text),
  })
  // Multiple accounts (beta): accounts.json is only touched while this setting is on.
  let accountsChanged: () => void = () => undefined
  const accounts = openAccountsStore({ dir, enabled: () => got6Settings.value("multiAccounts") === true, readings: (kind, list) => readingsFrom(usage.accounts(), adapterFor(kind)?.label ?? kind, list), defaultFolder: accountDefaultFolder, followsSession: (kind) => adapterFor(kind)?.headless?.accountFollowsSession === true })
  bindAccountFolders((kind, id) => accounts.folderOf(kind, id))
  // Each kind's live model list (the fixed one until it loads), kept a day.
  startModelLists()
  // API providers (beta): providers.json holds names and settings only; a pasted key is in provider-secrets.json (mode 600), a named variable is read at each run start.
  // What runs the lead: its choice is names only; automatic picks the first way that works on this computer.
  const leadEngineStore = openLeadEngineStore(dir, () => leadFacts({ loginWorks: async () => null, providerReady: () => false }))
  // Jira (read-only tools): the sign-in is in connector-secrets.json (mode 600); its tools are listed only once a token is pasted.
  const jira = openJiraStore(dir)
  // After the lead's choice and the spaces: a first start with presets moves their role choices into presets.json.
  const presets = await openPresetStore(dir, {
    spaces: () => spaceHomes.allRoleModels(),
    lead: () => {
      const lead = leadEngineStore.get()
      return lead === null ? NO_PICK : { kind: lead.kind, provider: lead.provider, model: lead.model, effort: lead.effort ?? null }
    },
  })
  const providers = openProvidersStore({ dir, leadChoice: () => leadEngineStore.get() })
  const leadEngine = {
    store: leadEngineStore,
    facts: () => leadFacts({ loginWorks: (kind) => signedInFor(kind, dir), providerReady: (id) => providers.ready(id) }),
  }
  const limitsFile = openLimitsFile(dir, accountKindFacts().map((facts) => facts.label))
  const limitsHistory = openLimitsHistory(dir)
  const usage = createUsageTracker({ saved: await limitsFile.load(), onLimits: limitsFile.save, sampled: await limitsHistory.lastSamples(), onSamples: limitsHistory.record, ownerOfAgent: (agent) => accountOwner(accounts, agent), onProvider: (agent) => providers.startedProvider(agent) !== null })
  const subagents = createSubagentTracker()
  const sessionKey = hello?.sessionKey ?? newSecret()
  const hookToken = newSecret()
  const leadDone = await openLeadDone(dir, () => [sessionKey, hookToken])
  const leadWakeState = await openLeadWake(dir)
  const leadQueue = await openLeadQueue(dir)
  const leadPlans = await openLeadPlans(dir)
  const limitWaits = await openLimitWaits(dir)
  const prSnapshots = await openPrSnapshots(dir)
  const prPosted = await openPostedBook(dir)
  const prWatch = await openPrWatchList(dir)
  const stepStore = await openStepStore(dir)
  const schedule = await openSchedule(dir)
  const customThemes = await openCustomThemes(dir)
  const styleNotes = await openStyleNotes(dir)
  const ownerProfile = await openOwnerProfileStore(dir)
  const engineCommands = createEngineCommandList()
  const connections = createConnectionsStore()
  const memory: { of: (paneId: string) => Promise<number | null> } = { of: async () => null }
  const { engine, runPids, guidanceSentOf, connect, permissions, listening, activity, replies } = await openEngine(dir, store, usage, subagents, [sessionKey, hookToken], spaceHomes, worktrees, agentSettings, { repos: repoRecords, agents: folderAgents }, leadDesk, got6Settings, accounts, providers, engineCommands, connections, memory, () => jira.secretValues(), prPosted)
  // Once: spaces whose home, repos or agents' folders have a .superpowers folder start with the workflow pack on (owner, 2026-12-10).
  const known = await engine.snapshot().catch(() => null)
  await spaceHomes
    .seedWorkflow(hasWorkflowFolder, (space) => [...repoRecords.attached(space.id).map((repo) => repo.path), ...(known?.agents ?? []).filter((agent) => agent.workspaceId === space.id).map((agent) => agent.cwd)], known?.spaces ?? [])
    .catch(() => [])
  // Each turn's usage event comes once per turn end, so a resumed run's earlier turns are not counted again.
  const countingFrom = Date.now()
  replies.events.subscribe((event) => {
    if (event.kind === "usage" && event.spentTokens !== undefined) spending.add(event.paneId, event.spentTokens, Date.now())
  })
  // Today's tokens from before this start, so a restart neither resets them nor repeats a spending heads-up.
  spending.seed(await spentTodayFromLogs(activity, countingFrom).catch(() => new Map<string, number>()), Date.now())
  logSetting = (text) => {
    const pane = leadDesk.data().paneId
    if (pane !== null) activity.record(pane, "", { kind: "tool", toolUseId: null, name: "Settings", category: "other", input: text, helper: null })
  }
  const poller = createPoller(engine, store)
  liveAgents = () => poller.current()?.agents ?? null
  connect(poller)
  const webRoot = existsSync(WEB_ROOT) ? WEB_ROOT : null

  const images = createImageStore(path.join(dir, "images"), { git: runGit })
  scheduleImageSweep(images)
  const shellRuns = await openShellRuns({ dir, spawn: spawnShell, launch: realShellLaunch, env: () => shellEnv(process.env, [sessionKey, hookToken]), redact: (text) => redactSecrets(text, [sessionKey, hookToken]) })
  runOnExit(process, [() => shellRuns.killAll()])
  // The held lead's run_command processes end with Got6.
  const leadCommands = createCommandRunner()
  runOnExit(process, [() => leadCommands.killAll()])
  // Its web searches too: each a run of the lead's kind, with the lead's own login.
  const leadSearches = createSearchRunner({ headlessFor: (kind) => adapterFor(kind)?.headless ?? null, env: () => shellEnv(process.env, [sessionKey, hookToken, ...providers.secretValues(), ...jira.secretValues()]), tmp: () => os.tmpdir() })
  runOnExit(process, [() => leadSearches.killAll()])
  // Multiple accounts' browser sign-in and status commands: no window, Got6's secrets left out, stopped when Got6 exits.
  const accountProcesses = createAccountProcesses({ spawn: ownedSpawn(() => [sessionKey, hookToken, ...providers.secretValues(), ...jira.secretValues()]), cwd: os.homedir() })
  runOnExit(process, [() => accountProcesses.stopAll()])
  const setup = await setupDeps(dir, accountProcesses, providers, () => leadChoices({ ...leadEngine, label: (kind) => adapterFor(kind)?.label ?? kind, providers: () => providers.view().map((view) => ({ id: view.id, label: view.shown, enabled: view.config.enabled, ready: providers.ready(view.id) })) }))
  // Setup's "Install" for an agent CLI: one install at a time; it ends with Got6 and the next start says so.
  const install = await openRealInstaller(dir, () => [sessionKey, hookToken, ...providers.secretValues(), ...jira.secretValues()])
  runOnExit(process, [() => install.installer.stopAll()])
  const leftovers = createLeftovers({ dir, tools: realProcessTools(), runs: runPids, agents: () => poller.current()?.agents.map((agent) => ({ paneId: agent.paneId, name: agent.name, status: agent.status, cwd: agent.cwd })) ?? null, kill: killTree })
  await leftovers.open()
  const resources = createResources({ sample: realResourceSample(), self: process.pid, runs: runPids, names: () => poller.current()?.agents.map((agent) => ({ paneId: agent.paneId, name: agent.name })) ?? [] })
  // Hibernate reads an agent's memory (its whole process tree) just before stopping it; unreadable is null.
  memory.of = async (paneId) => (await resources.read())?.agents.find((agent) => agent.paneId === paneId)?.memBytes ?? null
  // One-time sign-in links, in memory only. The long-lived session key is never printed, stored or put in a URL.
  const openLinks = createOpenLinks()
  let listeningOn: number | null = null
  const signIn = createSignIn({ url: (key) => (listeningOn === null ? null : `http://${HOST}:${listeningOn}/?key=${key}`), openBrowser, print: (line) => console.log(line) })
  const bugReports = createBugReports({
    run: runGh,
    version: () => `v${packageVersion(path.resolve(PROJECT_ROOT)).replace(/^v/, "")}`,
    channel: () => String(got6Settings.value("updateChannel")),
    osText: () => `${process.platform} ${os.release()} (${process.arch})`,
    repo: () => String(got6Settings.value("bugReportRepo")),
    readLog: async () => { const file = logFilePath(process.env); return file === null ? "" : readFileEnd(file) },
    secrets: () => [...providers.secretValues(), ...jira.secretValues()],
  })
  // Phone access (opt-in): its setting, paired devices (token hashes only) and log.
  const phoneStore = await openPhoneStore(dir, (line) => console.log(`Phone access: ${line}`))
  // What the last stop cut off, read before the first poll (restart/).
  const afterStop = { outbox: await openOutbox(dir), cutOff: await openCutOff(dir), log: (line: string) => console.error(line) }
  const app = buildApp({ record: { dataDir: dir }, phone: { store: phoneStore, interfaces: () => os.networkInterfaces() }, engineCommands, connections, spendCap, spendingNotices: (snapshot) => spending.check(spendingAgents(snapshot), { on: got6Settings.value("spendingOn") === true, perAgent: Number(got6Settings.value("spendingAgentTokens")), perSpace: Number(got6Settings.value("spendingSpaceTokens")), spaceLimitOf: (id) => { const space = snapshot.spaces.find((s) => s.id === id); return space === undefined ? null : spaceHomes.spendLimit(space) } }, Date.now()), bugReports, engine, guidanceSent: guidanceSentOf, store, poller, spaceHomes, profile, sessionKey, cookieName: cookieNameFor(dir), hookToken, webRoot, openLinks, signIn, agentSettings, usage, limitsHistory, images, worktrees, spaceGroups, readState, launch: spawnLauncher, findEditor: vsCodeFinder(process.platform, process.env, os.homedir()), managed: { root: resolveManagedRoot(), git: runGitClone }, fetchClone: async (folder) => fetchOutcome(await runUpdateStep("git", ["fetch", "origin"], folder)), agentPrs: createAgentPrs({ run: runGh }), prStatusGh: runGh, prSnapshots, prPosted, prWatch, gateStore: await openGateStore(dir), visualCheck: { store: await openVisualStore(dir), checker: createPageChecker() }, subagents, permissions, commandRunner: leadCommands, searchRunner: leadSearches, setup, activity, replies, install, extensions, repoRecords, folderAgents, worktreeHooksReady: hooksReady, shellRuns, leftovers, resources, leadDesk, leadMemory: (id) => readLeadMemory(dir, id), got6Settings, trustedOrgs, approvedFolders: { store: approvedFolders, dataDir: dir, keep: [claudeFolderNow(dir)] }, accounts, providers, jira: { store: jira }, leadEngine, presets, accountsChanged: () => accountsChanged(), openTerminal: (run) => openTerminalWindow(run, realTerminalDeps(shellEnv(process.env, [sessionKey, hookToken]))), accountTools: { processes: accountProcesses, usageSignedIn: async (kind, env) => (await adapterFor(kind)?.planUsage?.signedIn?.({ env: { ...process.env, ...env }, homedir: os.homedir(), platform: process.platform, readFile: readBoundedFile })) ?? false, homeEntries: () => listHomeEntries(os.homedir()), dataDir: dir, homedir: os.homedir(), platform: process.platform }, leadDone, leadWakeState, research: await openResearchStore(dir), restart: afterStop, leadQueue, leadPlans, limitWaits, stepStore, artifactStore: await openArtifactStore(dir), schedule, customThemes, notebooks: diskNotebooks(dir), decisions: diskSpaceDecisions(dir, resolveManagedRoot()), updates: await updateWiring(dir, hello !== null, got6Settings, undefined), styleNotes, ownerProfile, voiceModels: createVoiceModels({ root: path.join(dir, "voice-models"), fetch: (url, init) => fetch(url, init), voiceOn: () => got6Settings.value("voiceOn") === true, kokoroOn: () => kokoroChosen((id) => got6Settings.value(id)) }) })
  const port = await listenOnFreePort(app, hello?.port ?? null)
  tell(process.send?.bind(process), { kind: "listening", port })
  listening(port)
  listeningOn = port
  // Recreate rather than overwrite so the restrictive mode applies to a leftover file too.
  await rm(serverFile, { force: true })
  await writeFile(serverFile, JSON.stringify({ port, hookToken }), { mode: 0o600 })

  process.on("exit", () => releaseServerFile(serverFile, hookToken))
  exitOnSignals(process, process.platform)
  if (exitWithStdin) exitWhenClosed(process.stdin, () => process.exit(0))

  pollForever(poller)
  // Once the first look at the agents is in: worktrees no live agent owns are saved to a kept ref and removed.
  setTimeout(() => {
    void sweepWorktrees({
      records: worktrees,
      folders: folderAgents,
      cleaner: createWorktreeCleaner(runGit),
      live: () => poller.current()?.agents.map((agent) => ({ paneId: agent.paneId, cwd: agent.cwd, name: agent.name })) ?? null,
      note: async (source, text) => {
        console.log(`Worktree sweep, ${source.name}: ${text}`)
        if (source.workspaceId !== null) await store.addNote({ workspaceId: source.workspaceId, paneId: source.paneId, agentName: source.name, text }, Date.now()).catch(() => undefined)
      },
    }).catch((error: unknown) => console.error(`Worktree sweep failed: ${error instanceof Error ? error.message : String(error)}`))
  }, SWEEP_DELAY_MS).unref()
  setInterval(() => void leftovers.check().catch(() => undefined), CHECK_MS).unref()
  const planDeps = { fetch: globalThis.fetch, env: process.env, homedir: os.homedir(), platform: process.platform, now: Date.now, readFile: readBoundedFile }
  // A kind's own login is read only while the owner uses it (the same rule as what the page shows); added accounts are read below.
  const loginSources = { picks: () => setup.firstRun.progress().picks ?? [], leadEngine, providers, past: () => store.all().map((message) => ({ paneId: message.paneId, name: message.agentName, agentType: message.agentType })) }
  createPlanUsagePoller({ accounts: planAccounts(), deps: planDeps, onUpdate: usage.reportPlan, shouldRead: (account) => ownLoginUsed(account.kind, loginSources, poller.current()) }).start()
  // Multiple accounts (beta): one more reading per added account; follows the setting and the list.
  const accountUsage = createAccountUsage({ store: accounts, kinds: accountKindFacts, deps: planDeps, onUpdate: usage.reportPlan })
  accountsChanged = () => accountUsage.sync()
  accountUsage.sync()
  setInterval(() => accountUsage.sync(), 15_000).unref()
  // Goes only to whoever started this process (a terminal).
  const { url, line } = runningLine(HOST, port, openLinks)
  console.log(line)
  if (!webRoot) console.log("No web build found in dist/web; serving a placeholder page.")
  if (mayOpenBrowser(open, process.platform, process.env)) openBrowser(url)
  else if (open) console.log("No desktop session; not opening a browser. Use the link above.")
  return 0
}

function superviseStart(argv: readonly string[]): Promise<number> {
  const args = argv[0] === "start" ? argv : ["start", ...argv]
  const signals = exitSignals(process.platform)
  return supervise(args, {
    spawn: forkServer(fileURLToPath(import.meta.url)),
    newSecret,
    now: Date.now,
    onStop: (listener) => {
      for (const signal of signals) process.on(signal, () => listener(signal))
    },
    // On Windows the console already gives Ctrl+C to the child; a kill there would skip its clean stop.
    forwardSignals: process.platform !== "win32",
    log: (line) => console.log(line),
    setTimer: (run, ms) => void setTimeout(run, ms).unref(),
  })
}

async function openRunning(): Promise<number> {
  const serverFile = path.join(resolveDataDir(), "server.json")
  if ((await runningPort(serverFile)) === null) {
    console.error("Got6 is not running. Run got6 to start it.")
    return 1
  }
  const result = await requestOpen(serverFile)
  if (result === "too_soon") {
    console.error("Got6 just opened a sign-in tab. Wait a few seconds and try again.")
    return 1
  }
  if (result === "failed") {
    console.error("The running Got6 did not answer. Try got6 status.")
    return 1
  }
  console.log("Got6 is opening in your browser.")
  return 0
}

async function restartRunning(force: boolean): Promise<number> {
  const serverFile = path.join(resolveDataDir(), "server.json")
  if ((await runningPort(serverFile)) === null) {
    console.error("Got6 is not running. Run got6 to start it.")
    return 1
  }
  if (!force) console.log("Waiting until every other agent and helper is idle (up to 10 minutes); new messages wait meanwhile.")
  const { code, lines } = restartLines(await requestRestart(serverFile, force, readEnv(process.env, "GOT6_PANE_ID") ?? null))
  for (const line of lines) (code === 0 ? console.log : console.error)(line)
  return code
}

function anyRunningPort(): Promise<number | null> {
  return runningPort(path.join(resolveDataDir(), "server.json"))
}

// dist/ notes the commit `got6 update` built it from; a build made any other way counts as unknown and is redone.
const BUILT_FROM_FILE = "built-from.txt"

function builtCommit(root: string): string | null {
  if (!existsSync(path.join(root, "dist", "server", "main.js")) || !existsSync(path.join(WEB_ROOT, "index.html"))) return null
  try {
    return readFileSync(path.join(root, "dist", BUILT_FROM_FILE), "utf8").trim() || null
  } catch {
    return null
  }
}

// The owner's update channel from Settings; stable when never changed.
async function updateChannel(): Promise<UpdateChannel> {
  const stored = (await openSettingsStore(resolveDataDir())).get("updateChannel")
  return isUpdateChannel(stored) ? stored : "stable"
}

// The update steps both `got6 update` and the in-app update run.
function checkoutDeps(root: string, channel: UpdateChannel, print: (line: string) => void): Omit<UpdateDeps, "runningPort"> {
  return {
    channel,
    run: runUpdateStep,
    builtCommit: () => builtCommit(root),
    markBuilt: (commit) => writeFileSync(path.join(root, "dist", BUILT_FROM_FILE), `${commit}\n`),
    print,
    distBackup: diskDistBackup(root),
    source: installSource(root, existsSync),
  }
}

// What an npm install's update needs. npm runs in the home folder, since it replaces the package folder.
function npmDeps(root: string, print: (line: string) => void, runningPort: () => Promise<number | null>, restarts: boolean, channel: UpdateChannel): NpmUpdateDeps {
  return {
    channel,
    run: runUpdateStep,
    print,
    runningPort,
    realpath: (folder) => {
      try {
        return realpathSync(folder)
      } catch {
        return null
      }
    },
    readVersion: () => {
      try {
        const parsed: unknown = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"))
        return typeof parsed === "object" && parsed !== null && "version" in parsed && typeof parsed.version === "string" ? parsed.version : null
      } catch {
        return null
      }
    },
    workDir: os.homedir(),
    platform: process.platform,
    restarts,
  }
}

async function update(): Promise<number> {
  const root = path.resolve(PROJECT_ROOT)
  if (installSource(root, existsSync) === "npm") return (await updateNpm(root, npmDeps(root, (line) => console.log(line), anyRunningPort, false, await updateChannel()))).ok ? 0 : 1
  return runUpdate(root, {
    ...checkoutDeps(root, await updateChannel(), (line) => console.log(line)),
    runningPort: anyRunningPort,
    settingsNote: () => startLines(claudeSettingsPath(claudeFolderNow(resolveDataDir())), DEFAULT_HOOK_SCRIPTS),
  })
}

const UPDATE_CHECK_EVERY_MS = 6 * 60 * 60 * 1000
const UPDATE_CHECK_TIMEOUT_MS = 2 * 60 * 1000

function packageVersion(root: string): string {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"))
    return typeof parsed === "object" && parsed !== null && "version" in parsed && typeof parsed.version === "string" ? parsed.version : "0.0.0"
  } catch {
    return "0.0.0"
  }
}

// Update when idle. app: a terminal run under the supervisor, which starts the new version; manual: Got6 has to be
// closed and `got6 update` run, or npm for an npm install.
async function updateWiring(dir: string, supervised: boolean, settings: SettingsService, note?: string): Promise<NonNullable<AppDeps["updates"]>> {
  const root = path.resolve(PROJECT_ROOT)
  const source = installSource(root, existsSync)
  const mode: UpdateMode = supervised && (source === "checkout" || source === "npm") ? "app" : "manual"
  const channel = (): UpdateChannel => {
    const value = settings.value("updateChannel")
    return isUpdateChannel(value) ? value : "stable"
  }
  const log = (line: string): void => console.error(line)
  return {
    mode,
    version: `v${packageVersion(root).replace(/^v/, "")}`,
    ...(note === undefined ? {} : { note }),
    source,
    buildId: `${builtCommit(root)?.slice(0, 12) ?? "dev"}-${Date.now()}`,
    channel,
    autoUpdate: () => settings.value("autoUpdate") === true,
    check: (asked) => checkForUpdate(asked, { run: updateRunnerWith(UPDATE_CHECK_TIMEOUT_MS), root, packageVersion: packageVersion(root), source }),
    apply: async (asked) => {
      const printed: string[] = []
      const print = (line: string): void => {
        printed.push(line)
        console.log(line)
      }
      // This Got6 is the one running; it restarts itself once the build (or the npm install) is done.
      const result = source === "npm" ? await updateNpm(root, npmDeps(root, print, async () => null, true, asked)) : await updateCheckout(root, { ...checkoutDeps(root, asked, print), runningPort: async () => null, restarts: true })
      return result.ok ? result : { ok: false, error: printed.at(-1) ?? "The update failed." }
    },
    // The exit handlers stop the agents; the supervisor starts the new version, and the agents resume their sessions.
    restart: () => process.exit(RESTART_EXIT_CODE),
    restartable: supervised,
    held: await openHeldPrompts(dir),
    log,
    checkEveryMs: UPDATE_CHECK_EVERY_MS,
  }
}

async function main(argv: string[]): Promise<number> {
  const command = parseCommand(argv)
  if (command.kind === "usage") return usage()
  if (command.kind === "help") {
    console.log(USAGE)
    return 0
  }
  if (command.kind === "version") {
    console.log(`got6 v${packageVersion(path.resolve(PROJECT_ROOT)).replace(/^v/, "")}`)
    return 0
  }
  if (command.kind === "start") {
    // A parent that owns the server passes --exit-with-stdin; a terminal run gets the supervisor, which runs the server as its child.
    if (command.exitWithStdin || readEnv(process.env, SUPERVISED_ENV) === "1") return start(command.open, command.setup, command.exitWithStdin)
    return superviseStart(argv)
  }
  if (command.kind === "open") return openRunning()
  if (command.kind === "restart") return restartRunning(command.force)
  if (command.kind === "update") return update()
  if (command.kind === "service") {
    const result = await runService(command.action, command.force, await realServiceDeps(process.env, process.argv[1] ?? ""))
    for (const line of result.lines) (result.code === 0 ? console.log : console.error)(line)
    return result.code
  }
  const settingsPath = path.resolve(command.settingsPath ?? claudeSettingsPath(claudeFolderNow(resolveDataDir())))
  const dir = resolveDataDir()
  const version = `v${packageVersion(path.resolve(PROJECT_ROOT)).replace(/^v/, "")}`
  const port = () => runningPort(path.join(dir, "server.json"))
  if (command.kind === "status" && command.json === true) {
    console.log(statusJson(await statusReport(settingsPath, dir, DEFAULT_HOOK_SCRIPTS, port, version)))
    return 0
  }
  const lines =
    command.kind === "setup"
      ? await setupLines(settingsPath, DEFAULT_HOOK_SCRIPTS, confirmRemoval(settingsPath, command.yes))
      : command.kind === "uninstall"
        ? await uninstallLines(settingsPath, DEFAULT_HOOK_SCRIPTS)
        : await statusLines(settingsPath, dir, DEFAULT_HOOK_SCRIPTS, port, version)
  for (const line of lines) console.log(line)
  return 0
}

function usage(): number {
  console.error(USAGE)
  return 1
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code !== 0) process.exit(code)
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  },
)
