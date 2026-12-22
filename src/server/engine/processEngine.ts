import { kitTemplatesDir } from "../kit/kitAssets.js"
import os from "node:os"
import { randomBytes, randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { stricterMode, type PermissionMode } from "../../shared/permissionMode.js"
import type { ActivityRecorder } from "../messages/activityLog.js"
import type { ChangeResult, Engine, EngineAgent, EngineSnapshot, EngineSpace, PromptOptions, PromptResult } from "./engine.js"
import type { EngineEvents } from "./engineEvents.js"
import type { EngineSession, EngineSessions, EngineSpaces } from "./engineSessions.js"
import { freshSession } from "./engineSessions.js"
import { createLineSplitter, exitNote, notFoundNote, PROVIDER_LIMIT_NOTE, GOT6_MCP_TOKEN_ENV, lineSession, newRunState, markOfSend, settleAfter, stepRun, turnView, type ConnectorReport, type HeadlessAgent, type HeadlessIo, type HeadlessLine, type HeadlessSession, type PermissionChannel, type PermissionHost, type TokenSettings, type RunInput, type RunOutput, type RunState } from "./headless.js"
import type { OwnedProcess, SpawnProcess } from "./ownedProcess.js"
import { runAll } from "../processes/treeKill.js"
import { redactSecrets } from "../core/redactText.js"
import { readableImagesFolder } from "../messages/images.js"
import type { EngineCommandList } from "./engineCommandList.js"
import { sleepStep } from "./hibernate.js"
import { AGENT_TOOL_NAMES, AGENT_TOOL_TIMEOUT_SEC, heldLeadToolNames, HELD_LEAD_TOOL_TIMEOUT_SEC, PRE_ALLOWED_AGENT_TOOLS, SAVE_NOTEBOOK_TOOL, WORKTREE_MCP_TOOL } from "./toolNames.js"
import { agentGuidance, ATTACH_TOOL, STEPS_TOOL, WAIT_TOOL } from "../../shared/agentGuidance.js"

// Runs agents as processes Got6 owns, with no terminal. See docs/engines.md.

// Ordinary, individual use: a few agents at once, each its own process.
export const MAX_RUNNING = 6
export function tooManyRunning(limit: number): string {
  return `Got6 runs at most ${limit} agents at once. Wait for one to finish or end one, then try again.`
}
// A stream line longer than this is skipped.
export const MAX_LINE_LENGTH = 8 * 1024 * 1024
// A stderr line longer than this is skipped; only short notices are read there.
export const MAX_ERROR_LINE_LENGTH = 4096

// A space's "Trust this repo's agent settings" switch (repos/repoTrust.ts) as the run's extra start arguments: none
// when trusted, or for a kind that can't be held to it.
export function repoTrustArgs(trusted: boolean, untrustedArgs: (() => string[]) | undefined): string[] {
  return trusted || !untrustedArgs ? [] : untrustedArgs()
}

export interface ProcessEngineDeps {
  sessions: EngineSessions
  spaces: EngineSpaces
  events: Pick<EngineEvents, "status" | "push" | "forget">
  spawn: SpawnProcess
  headlessFor: (kind: string) => HeadlessAgent | null
  // Where each run's start-up command list is kept, per agent kind and model; without it, none is kept.
  commandList?: EngineCommandList
  // Where each run's connector report (sources only) is kept; without it, none is kept.
  connections?: { set(paneId: string, kind: string, viaProvider: boolean, report: ConnectorReport): void; setLeadOff?(off: boolean): void }
  // Where agents ask for permission; without it, a call that needs approval is denied.
  permissions?: PermissionHost
  // Settles once Got6 listens and its MCP URL is known; a run that needs a channel waits for it. Without it, no wait.
  permissionsReady?: () => Promise<void>
  // How long a start waits for that before it is refused; CHANNEL_WAIT_MS when left out.
  channelWaitMs?: number
  // The "What it did" log; without it, nothing is logged.
  activity?: ActivityRecorder
  // The clock, for the sleep log; Date.now when left out.
  now?: () => number
  // The space's permission mode, read at each start and resume; without it, no mode is passed.
  permissionModeOf?: (space: EngineSpace) => PermissionMode
  // The space's saved "Don't ask again" rules, read at each start; a change restarts its runs on their session once idle.
  allowRulesOf?: (space: EngineSpace) => readonly string[]
  // The space's workflow pack switch, read at each start and resume; without it, off.
  workflowPackOf?: (space: EngineSpace) => boolean
  // The space's "Trust this repo's agent settings" switch, read at each start and resume; without it, trusted.
  trustedOf?: (space: EngineSpace) => boolean
  // The space's integration limits for this agent kind, passed again on each resume (a first start gets them with its
  // start arguments); null refuses the resume.
  integrationArgsOf?: (space: EngineSpace, kind: string) => string[] | null
  // The agent's extra folders, passed again on each resume; a first start gets them with its start arguments.
  extraDirsOf?: (agent: { paneId: string; name: string }) => string[]
  // The agent's chosen model as start arguments, passed on each resume (a first start gets them with its start arguments).
  // provider: the run uses an API provider, so a model that is only right on the normal login is left out; the effort stays.
  modelArgsOf?: (agent: { paneId: string; name: string; kind: string }, provider?: { id: string; modelSet: boolean } | null) => string[]
  // The lead's limits (its own mode in place of the space's, read-only); read at each start and resume.
  jobLimitsOf?: (paneId: string) => { mode: PermissionMode; readOnly: boolean } | null
  // True for an agent that starts in the main checkout: its runs get the hooks that guard and set up its worktree.
  // The heavy-command queue switch, read at each run start: a run started while it is on gets the queue hook.
  queueHookOn?: () => boolean
  worktreeHooksFor?: (agent: { paneId: string; name: string }) => boolean
  // An agent in a plain space folder (Spaces as folders beta): its repos' main checkouts, read at each start and resume, and it
  // gets the guard hooks on each run. Null for any other agent.
  folderSpaceOf?: (agent: { paneId: string; name: string }) => { dirs: string[] } | null
  // The Lead desk's lead (beta): its runs get the lead tools pre-allowed; read at each start and resume.
  leadOf?: (paneId: string) => boolean
  // The owner's Settings for a run's token use, read at each run start.
  tokenSettingsOf?: () => TokenSettings
  // A run that asked for claude.ai artifacts reported whether it got them (kind's last word, for Settings).
  artifactsSeen?: (kind: string, on: boolean) => void
  // Wait before asking a run for a fresh connector report (tests); CONNECTOR_CHECK_MS by default.
  connectorCheckMs?: number
  // Talk mode (beta) is on: the lead's runs also report their reply text while they write it, where the kind can
  // (draftArgs). Read at each start and resume; without it, off.
  leadDraftsOn?: () => boolean
  // Tests: how long a run stays quiet before it settles, in place of SETTLE_MS / SETTLE_BY_ID_MS.
  settleMs?: number
  // The lead's own permission mode (Settings); when given it replaces the space's for the lead's runs.
  leadModeOf?: () => PermissionMode
  // Got6's own attachments folder (the data folder's images). Where the kind can, the lead may read all of it without
  // asking and every other agent only its own images/agents/<key> folder.
  readFolder?: string
  // Makes that folder before a run starts; failures are ignored (reading then asks).
  ensureFolder?: (folder: string) => void
  // Whether a run's folder exists, to explain a start that failed with ENOENT. Default: the file system.
  folderExists?: (folder: string) => boolean
  // Multiple accounts (beta): the login folder this run uses (null: the default account) and a quiet note to write when fallback moved it. Read at each start and resume.
  accountOf?: (run: { kind: string; agent: { paneId: string; name: string }; space: { id: string; label: string }; lead: boolean; fresh: boolean }) => { folder: string | null; note?: string; refuse?: "gone" | "off" }
  // API providers (beta): what this run starts with. null is the normal login; else the provider's environment (given to
  // this one process only, after secrets are removed) and its key, or a plain note on why the run cannot start. The key is
  // removed from everything the run writes. Read at each start and resume.
  // Got6's own stored secrets (e.g. a connector token) cut from every agent output line, in case an agent reads one.
  outputSecrets?: () => readonly string[]
  providerOf?: (run: { kind: string; agent: { paneId: string; name: string }; space: { id: string; label: string }; lead: boolean; fresh: boolean }) => { ok: true; env: Record<string, string>; secret: string | null; label: string; provider: { id: string; modelSet: boolean } } | { ok: false; note: string } | null
  // Added to each run's environment, beside the pane id its hooks report (GOT6_PANE_ID).
  env?: Readonly<Record<string, string>>
  // The memory, in bytes, a running agent's process tree holds now; null when it cannot be read. Read just before a hibernate.
  memoryOf?: (paneId: string) => Promise<number | null>
  newId?: () => string
  maxRunning?: number
  maxLineLength?: number
}

type Slot = Omit<EngineSession, "agentType" | "sessionId">

interface Run {
  // This engine's count of runs started, so a turn number is never read against another run.
  id: number
  paneId: string
  fallback: EngineSession
  proc: OwnedProcess
  headless: HeadlessAgent
  channel: PermissionChannel | null
  // How messages go in and output lines come out: the agent's protocol session, or its lines.
  session: HeadlessSession
  state: RunState
  ending: boolean
  // Its process ended or was stopped: nothing it reports later counts.
  settled: boolean
  // Where it compacts on its own, in tokens; null when not known.
  compactPoint: number | null
  // Started through an API provider.
  viaProvider: boolean
  // A trimmed lead: started without the owner's skills and commands, so its command list doesn't stand for its kind.
  trimmed: boolean
  // Fresh connector reports asked for while some were still connecting, and the wait for the next one.
  connectorChecks: number
  connectorTimer: ReturnType<typeof setTimeout> | null
  // Keys to remove from what the run writes.
  secrets: readonly string[]
  // The added account's login folder it started on; null: the usual login.
  accountFolder: string | null
  // Ends a wait for a turn that will not come (see SETTLE_MS in headless.ts).
  settleTimer: ReturnType<typeof setTimeout> | null
  // The permission mode it runs in (started with, or changed to live); null when none was given.
  mode: PermissionMode | null
  // A newer mode it could not take live: it restarts on its session once idle, before the next message.
  modeStale: boolean
  // The mode before the last live change asked for, put back if the agent refuses it.
  modeWas: PermissionMode | null
  // In Ask for one call the owner allowed after the agent's Auto check blocked it; back to its mode once used or at turn end.
  oneCall: boolean
  // The "Don't ask again" rules it started with, as start arguments joined by line breaks.
  rules: string
  // This run asked for claude.ai artifacts (headless.artifacts).
  artifacts: boolean
}

// Said on a deny when Got6 has no way to ask the owner for this run.
// How long to wait before asking for a fresh connector report, and how many times at most per run.
export const CONNECTOR_CHECK_MS = 15_000
export const MAX_CONNECTOR_CHECKS = 3

export const MODE_NOT_TAKEN_NOTE = "The agent didn't take the space's new mode while running. Got6 restarts it on the same chat before your next message."
export const BLOCKED_AGAIN_NOTE = "The agent's Auto check blocked a call again before the one you allowed ran, so it stays blocked."
export const NO_ASK_REASON = "Got6 could not ask the user about this, so it was denied."
export const READ_ONLY_REFUSED = "This agent kind can't run a read-only job."

export function processSnapshot(sessions: readonly EngineSession[], spaceRecords: readonly EngineSpace[], status: (paneId: string) => EngineAgent["status"], sleeping: (session: EngineSession) => { savedBytes: number | null; afterMinutes?: number } | undefined = () => undefined): EngineSnapshot {
  const spaces = new Map<string, EngineSpace>()
  for (const space of spaceRecords) spaces.set(space.id, { id: space.id, label: space.label })
  const agents: EngineAgent[] = []
  for (const session of sessions) {
    if (!spaces.has(session.workspaceId)) spaces.set(session.workspaceId, { id: session.workspaceId, label: session.spaceLabel })
    agents.push({
      paneId: session.paneId,
      tabId: session.tabId,
      workspaceId: session.workspaceId,
      name: session.name,
      agentType: session.agentType,
      status: status(session.paneId),
      sessionId: session.sessionId,
      cwd: session.cwd,
      ...sleepingField(sleeping(session)),
    })
  }
  return { spaces: [...spaces.values()], agents }
}

function sleepingField(sleeping: { savedBytes: number | null; afterMinutes?: number } | undefined): Pick<EngineAgent, "sleeping"> {
  return sleeping === undefined ? {} : { sleeping }
}

export interface ProcessEngine extends Engine {
  // Got6 is exiting: every process this engine started is stopped now, synchronously. Saved sessions stay, so a later start resumes them.
  stopAll(): void
  // The agents with a running process now, and that process's id.
  runPids(): { paneId: string; pid: number }[]
  // The guidance the agent's last run start was told; null when none was delivered since Got6 started.
  guidanceSent(paneId: string): string | null
  accountFolderOf(paneId: string): string | null | undefined
}

// A run that must not start (a provider that cannot, or a resume that cannot use its account): a plain note. Other start failures are not this.
class StartRefused extends Error {}
const ACCOUNT_GONE_NOTE = "This agent's account login was deleted, so it cannot resume. Start a fresh session instead."
const ACCOUNT_OFF_NOTE = "This agent runs on an added account, and Multiple accounts is off. Turn it on to resume, or start a fresh session."
export const NO_CHANNEL_NOTE = "Got6's tools were not reachable yet, so this agent did not start. It is tried again in a moment."
const CHANNEL_WAIT_MS = 30_000

export function createProcessEngine(deps: ProcessEngineDeps): ProcessEngine {
  const { sessions, spaces, events } = deps
  const now = deps.now ?? Date.now
  const newId = deps.newId ?? (() => randomBytes(6).toString("hex"))
  const maxRunning = deps.maxRunning ?? MAX_RUNNING
  const tooMany = tooManyRunning(maxRunning)
  const slots = new Map<string, Slot>()
  const runs = new Map<string, Run>()
  // Agents already told their claude.ai artifacts did not load.
  const artifactsMissingSaid = new Set<string>()
  let runsStarted = 0
  // Live mode changes asked for, across runs, so each answer is matched to its request.
  let modeChanges = 0
  // The guidance each agent's last run start was told, for the prompt view.
  const guidanceSent = new Map<string, string>()
  // Agents whose process was stopped for idling: the session they will resume, and the memory the process held.
  const sleeping = new Map<string, { sessionId: string; savedBytes: number | null; afterMinutes?: number; at: number }>()

  const sessionOf = (paneId: string): EngineSession | undefined => sessions.list().find((session) => session.paneId === paneId)
  const spaceKnown = (workspaceId: string): boolean => spaces.list().some((space) => space.id === workspaceId) || sessions.list().some((session) => session.workspaceId === workspaceId)

  // turnId: the log of the turn a reply ends, when there is one.
  const apply = (run: Run, out: RunOutput, turnId?: string): void => {
    const session = sessionOf(run.paneId) ?? run.fallback
    switch (out.kind) {
      case "status":
        events.push({ kind: "status", paneId: run.paneId, status: out.status })
        return
      case "session":
        if (sessionOf(run.paneId)) void sessions.add({ ...session, sessionId: out.sessionId }).catch(() => undefined)
        return
      case "connectors":
        // Kept per agent: a run started without connectors only speaks for itself.
        deps.connections?.set(run.paneId, session.agentType, run.viaProvider, out)
        checkConnectorsLater(run, out.all.some((found) => found.state === "connecting"))
        return
      case "commands":
        if (!run.trimmed) deps.commandList?.set(session.agentType, out.model, out.names)
        return
      case "reply":
        events.push({ kind: "reply", paneId: run.paneId, replyId: out.replyId, text: out.text, sessionId: out.sessionId, ...(turnId === undefined ? {} : { activity: turnId }), ...(out.wrote === undefined ? {} : { wrote: out.wrote }), ...(out.artifacts === undefined ? {} : { artifacts: out.artifacts }) })
        return
      case "artifactsServer":
        if (!run.artifacts) return
        deps.artifactsSeen?.(session.agentType, out.on)
        // Said once per agent while Got6 runs: the reason is the same on every resume.
        if (!out.on && run.headless.artifacts && !artifactsMissingSaid.has(run.paneId)) {
          artifactsMissingSaid.add(run.paneId)
          events.push({ kind: "note", paneId: run.paneId, workspaceId: session.workspaceId, agentName: session.name, text: run.headless.artifacts.missingNote })
        }
        return
      case "note":
        events.push({ kind: "note", paneId: run.paneId, workspaceId: session.workspaceId, agentName: session.name, text: out.text })
        return
      case "limit":
        // A provider's refusal (such as no credit) has no plan to wait for: a plain note, nothing goes on by itself.
        if (run.viaProvider) events.push({ kind: "note", paneId: run.paneId, workspaceId: session.workspaceId, agentName: session.name, text: PROVIDER_LIMIT_NOTE })
        else events.push({ kind: "limit", paneId: run.paneId, workspaceId: session.workspaceId, agentName: session.name, sessionId: out.sessionId, resetsAt: out.resetsAt, window: out.window })
        return
      case "usage": {
        const { inputTokens, outputTokens, contextWindow: size } = out
        const usedPercentage = inputTokens !== null && size !== null ? Math.min(100, (inputTokens / size) * 100) : null
        const context = { size, usedPercentage, inputTokens, outputTokens, compactWindow: run.compactPoint }
        events.push({ kind: "usage", paneId: run.paneId, sessionId: out.sessionId, modelId: out.modelId, context, costUsd: out.costUsd, ...(out.spentTokens === undefined ? {} : { spentTokens: out.spentTokens }), ...(out.limits === undefined ? {} : { limits: out.limits }) })
        return
      }
      case "guidance":
        if (out.text === null) guidanceSent.delete(run.paneId)
        else guidanceSent.set(run.paneId, out.text)
        return
      case "helper":
        events.push({ kind: "helper", paneId: run.paneId, sessionId: run.state.sessionId, helperId: out.helperId, name: out.name, running: out.running, ...(out.task ? { task: out.task } : {}), ...(out.model ? { model: out.model } : {}), ...(out.type ? { type: out.type } : {}) })
        return
      case "toolCalls":
        events.push({ kind: "toolCalls", paneId: run.paneId, sessionId: run.state.sessionId, count: out.count })
        return
      case "taken":
        events.push({ kind: "taken", paneId: run.paneId, ids: out.ids })
        return
      case "contextLive":
        events.push({ kind: "contextLive", paneId: run.paneId, sessionId: run.state.sessionId, tokens: out.tokens, windowSize: out.windowSize, compactAt: out.compactAt })
        return
      case "compaction":
        events.push({ kind: "compaction", paneId: run.paneId, sessionId: run.state.sessionId, phase: out.phase })
        return
      case "update":
        events.push({ kind: "update", paneId: run.paneId, text: out.text })
        return
      case "todos":
        events.push({ kind: "todos", paneId: run.paneId, sessionId: run.state.sessionId, open: out.open, done: out.done, total: out.total, ...(out.now === undefined ? {} : { now: out.now }), ...(out.items === undefined ? {} : { items: out.items }) })
        return
    }
  }

  // While a report has sources still connecting, ask again after a while, a few times at most. Nothing is sent once
  // the run has ended; an agent that never answers keeps its last report.
  const checkConnectorsLater = (run: Run, connecting: boolean): void => {
    const line = run.headless.connectorCheckLine
    if (!connecting || line === undefined || run.connectorTimer !== null || run.connectorChecks >= MAX_CONNECTOR_CHECKS) return
    run.connectorTimer = setTimeout(() => {
      run.connectorTimer = null
      if (run.settled || run.ending) return
      run.connectorChecks++
      run.proc.write(line(run.connectorChecks))
    }, deps.connectorCheckMs ?? CONNECTOR_CHECK_MS)
    run.connectorTimer.unref?.()
  }

  const step = (run: Run, input: RunInput): void => {
    const turnId = input.kind === "turnEnd" ? deps.activity?.endTurn(run.paneId, run.fallback.cwd, run.fallback.workspaceId) : undefined
    const next = stepRun(run.state, input)
    run.state = next.state
    for (const out of next.out) apply(run, out, turnId)
    // Anything the run does puts off settling; quiet with something still waiting settles it.
    if (run.settleTimer !== null) clearTimeout(run.settleTimer)
    run.settleTimer = null
    const wait = settleAfter(run.state)
    if (wait === null || run.settled) return
    run.settleTimer = setTimeout(() => {
      run.settleTimer = null
      if (!run.settled) step(run, { kind: "settled" })
    }, deps.settleMs ?? wait)
    run.settleTimer.unref?.()
  }

  // Steps first: a turn's last steps (its usage) come on the line that ends it.
  const take = (run: Run, { events: parsed, steps }: HeadlessLine): void => {
    for (const activityStep of steps) deps.activity?.record(run.paneId, run.fallback.cwd, activityStep, run.fallback.workspaceId)
    for (const event of parsed) {
      if (event.kind === "modeAnswer" && !event.took) {
        run.mode = run.modeWas
        run.modeStale = true
        // A refused switch for one allowed call: that call stays blocked, and the agent says so itself.
        if (!run.oneCall) apply(run, { kind: "note", text: MODE_NOT_TAKEN_NOTE })
      }
      step(run, event)
      if (event.kind === "turnEnd") endOneCall(run)
    }
    // After the line's text: a text written before a tool call is an update, not the reply.
    if (steps.some((one) => one.kind === "tool" && one.helper === null)) step(run, { kind: "toolStart" })
  }
  const readLine = (run: Run, line: string): void => take(run, run.session.readLine(line))

  // What a protocol session needs from its run. Answers it writes go to this run's process only.
  const ioFor = (run: Run): HeadlessIo => ({
    write: (text) => !run.settled && run.proc.write(text),
    ask: (ask) => (run.channel?.ask && !run.settled ? run.channel.ask(ask) : Promise.resolve({ allow: false, reason: NO_ASK_REASON, by: "got6" })),
    emit: (line) => {
      if (!run.settled) take(run, line)
    },
    stop: (note) => {
      if (run.settled || run.ending) return
      run.ending = true
      if (runs.get(run.paneId) === run) runs.delete(run.paneId)
      settleRun(run)
      apply(run, { kind: "note", text: note })
      runAll([() => run.proc.closeInput(), () => void run.proc.kill().catch(() => undefined)])
    },
  })

  // While a permission request waits, the agent needs the owner; after the answer it works on.
  const permissionChanged = (paneId: string, waiting: number): void => {
    const run = runs.get(paneId)
    if (!run || run.ending) return
    events.push({ kind: "status", paneId, status: waiting > 0 ? "blocked" : "working" })
  }

  // A prompt tool, Got6's other MCP tools or a protocol that asks in its own way: each needs a channel.
  const wantsChannel = (headless: HeadlessAgent): boolean => deps.permissions !== undefined && (headless.permissions !== undefined || headless.mcp !== undefined || headless.session !== undefined)
  const openChannel = (paneId: string, headless: HeadlessAgent): PermissionChannel | null => {
    if (!deps.permissions || !wantsChannel(headless)) return null
    return deps.permissions.open(paneId, headless.permissions ?? null, (waiting) => permissionChanged(paneId, waiting))
  }
  // At boot a run can be asked for before Got6 listens (onReady hooks, held prompts): it waits for the MCP URL.
  // A wait that runs out goes on, and startRun refuses rather than start without a channel.
  const channelReady = async (headless: HeadlessAgent): Promise<void> => {
    const ready = deps.permissionsReady
    if (ready === undefined || !wantsChannel(headless)) return
    let timer: NodeJS.Timeout | undefined
    const waitMs = deps.channelWaitMs ?? CHANNEL_WAIT_MS
    await Promise.race([ready().catch(() => undefined), new Promise<void>((resolve) => (timer = setTimeout(resolve, waitMs)))])
    clearTimeout(timer)
  }

  // Ends what the run left behind: its helpers and any permission request still waiting (denied).
  const settleRun = (run: Run): void => {
    if (run.settled) return
    run.channel?.close()
    // Closing denied what it had waiting without a change event; with no run left, nothing waits on the owner.
    if (!runs.has(run.paneId) && events.status(run.paneId) === "blocked") events.push({ kind: "status", paneId: run.paneId, status: "idle" })
    if (run.connectorTimer !== null) clearTimeout(run.connectorTimer)
    run.connectorTimer = null
    step(run, { kind: "exited" })
    run.settled = true
  }

  // Throws when the process cannot be started. saved: the settings a first start gets from its start arguments are read
  // again, as on a resume (a fresh session starts without --resume but with them).
  // The mode a run of this agent should have now: a job's own, else the space's. The lead has one setting: Settings'
  // lead mode replaces its job's mode; a stricter space still wins.
  const modeFor = (session: EngineSession): PermissionMode | undefined => {
    const spaceMode = deps.permissionModeOf?.({ id: session.workspaceId, label: session.spaceLabel })
    if (deps.leadOf?.(session.paneId) === true && deps.leadModeOf) return stricterMode(deps.leadModeOf(), spaceMode)
    return deps.jobLimitsOf?.(session.paneId)?.mode ?? spaceMode
  }

  // A mode changed since the run started reaches it live where its kind can (Claude's control request, Codex's next
  // turn), else it is marked to restart on its session once idle. Never mid-call: a running call keeps its answer.
  const syncMode = (run: Run): void => {
    if (run.settled || run.ending || run.mode === null) return
    const want = modeFor(run.fallback)
    if (want === undefined) return
    if (want === run.mode) {
      run.modeStale = false
      return
    }
    // Refused once: it restarts instead of being asked again.
    if (run.modeStale) return
    const line = run.headless.modeLine
    const took = run.session.setMode ? run.session.setMode(want) : line !== undefined && run.proc.write(line(want, ++modeChanges))
    if (took) {
      run.modeWas = run.mode
      run.mode = want
      run.modeStale = false
    } else run.modeStale = true
  }

  // The one allowed call ran or the turn ended: unused grants go and the run goes back to its mode.
  const endOneCall = (run: Run): void => {
    if (!run.oneCall) return
    run.oneCall = false
    run.channel?.dropGrants?.()
    syncMode(run)
  }

  // The space's "Don't ask again" rules as start arguments; none for a read-only job or a held lead.
  const allowRuleArgsFor = (session: EngineSession, headless: HeadlessAgent): string[] => {
    if (!headless.allowRuleArgs || !deps.allowRulesOf) return []
    if (deps.jobLimitsOf?.(session.paneId)?.readOnly === true) return []
    if (deps.leadOf?.(session.paneId) === true && headless.heldLeadArgs !== undefined) return []
    return headless.allowRuleArgs(deps.allowRulesOf({ id: session.workspaceId, label: session.spaceLabel }))
  }

  const startRun = (session: EngineSession, headless: HeadlessAgent, resumeId: string | null, extra: readonly string[], saved = resumeId !== null, cwd = session.cwd): Run => {
    // Checked before anything opens: limits the adapter refuses stop the run.
    const limitArgs = !saved || !deps.integrationArgsOf ? [] : deps.integrationArgsOf({ id: session.workspaceId, label: session.spaceLabel }, session.agentType)
    if (limitArgs === null) throw new Error("The space's start limits were refused.")
    const job = deps.jobLimitsOf?.(session.paneId) ?? null
    const isLead = deps.leadOf?.(session.paneId) === true
    // A lead of a kind with a held lead (no commands, no edits) is held whatever its job says.
    const heldLead = isLead && headless.heldLeadArgs !== undefined
    // A read-only job never runs on a kind that cannot be held to it; the lead of a held kind is the one exception.
    if (job?.readOnly === true && !headless.readOnlyArgs && !heldLead) throw new Error(READ_ONLY_REFUSED)
    const channel = openChannel(session.paneId, headless)
    // Never a run without its channel: it would have no prompt tool and none of Got6's tools.
    if (channel === null && wantsChannel(headless)) {
      console.error(`Got6: ${session.name} (${session.paneId}) did not start: Got6's MCP channel is not open yet.`)
      throw new StartRefused(NO_CHANNEL_NOTE)
    }
    const permissionArgs = channel !== null && headless.permissions ? headless.permissions.args(channel.configFile) : []
    if (isLead) headless.prepareLeadFolder?.(cwd)
    const mode = modeFor(session)
    const modeArgs = mode !== undefined && headless.modeArgs ? headless.modeArgs(mode) : []
    const ruleArgs = allowRuleArgsFor(session, headless)
    const trustArgs = repoTrustArgs(deps.trustedOf?.({ id: session.workspaceId, label: session.spaceLabel }) ?? true, headless.untrustedArgs)
    const modelArgsFor = (provider: { id: string; modelSet: boolean } | null): string[] => (saved ? (deps.modelArgsOf?.({ paneId: session.paneId, name: session.name, kind: session.agentType }, provider) ?? []) : [])
    const agent = { paneId: session.paneId, name: session.name }
    const folder = deps.folderSpaceOf?.(agent) ?? null
    const extraDirs = saved && headless.dirArgs ? (deps.extraDirsOf?.(agent) ?? []) : []
    const dirs = [...extraDirs, ...(folder?.dirs ?? [])]
    const sessionDirs = [...new Set([...dirs, ...(headless.dirsIn?.(extra) ?? [])])]
    const dirArgs = dirs.length > 0 && headless.dirArgs ? headless.dirArgs(dirs) : []
    const hookArgs = headless.worktreeHookArgs && (folder !== null || deps.worktreeHooksFor?.(agent) === true) ? headless.worktreeHookArgs() : []
    // Every run of a kind with a compaction hook: a compaction saves the notebook.
    const compactArgs = headless.compactHookArgs ? headless.compactHookArgs() : []
    // The lead always has the hook: it carries the lead's chore check; the queue's own waiting follows the Settings switch on Got6's side.
    const queueArgs = headless.queueHookArgs && (isLead || deps.queueHookOn?.() === true) ? headless.queueHookArgs() : []
    // A read-only job gets no worktree tool: it may not edit anywhere.
    const folderArgs = folder !== null && job?.readOnly !== true ? (headless.folderSpaceArgs?.() ?? []) : []
    // Without a prompt tool, an agent reaches Got6's MCP endpoint only for the worktree tool; its token goes in the environment.
    // A kind marked agentTools reaches the agent tools on every run but the lead's.
    const wantsAgentTools = headless.mcp?.agentTools === true && !headless.permissions && job?.readOnly !== true && !isLead
    // A held lead reaches the lead tools and the read tool the same way.
    const wantsLeadTools = heldLead && !headless.permissions && headless.mcp !== undefined
    const wantsMcp = (folder !== null && job?.readOnly !== true && !headless.permissions && headless.mcp !== undefined) || wantsAgentTools || wantsLeadTools
    // A run with a prompt tool loads a config file that names the token variable; the token itself is only in the environment.
    const mcpToken = (wantsMcp || (channel !== null && channel.configFile !== "")) && channel?.url && channel.token ? channel.token : null
    // A folder agent also gets the worktree tool, pre-approved: it only makes the agent's own worktree in an attached repo.
    const agentToolsOf = (notebook: boolean, worktree: boolean) => ({ shown: [...AGENT_TOOL_NAMES, ...(notebook ? [SAVE_NOTEBOOK_TOOL] : []), ...(worktree ? [WORKTREE_MCP_TOOL] : [])], preApproved: [...PRE_ALLOWED_AGENT_TOOLS, ...(notebook ? [SAVE_NOTEBOOK_TOOL] : []), ...(worktree ? [WORKTREE_MCP_TOOL] : [])], toolTimeoutSec: AGENT_TOOL_TIMEOUT_SEC })
    const mcpArgs = mcpToken !== null && headless.mcp && channel?.url ? headless.mcp.args(channel.url, GOT6_MCP_TOKEN_ENV, wantsLeadTools ? { shown: heldLeadToolNames(mode ?? null), preApproved: heldLeadToolNames(mode ?? null), toolTimeoutSec: HELD_LEAD_TOOL_TIMEOUT_SEC } : wantsAgentTools ? agentToolsOf(headless.savesNotebookBeforeCompaction === true, folder !== null) : undefined) : []
    // A held lead without Got6's tools would have nothing to work with: it does not start.
    if (wantsLeadTools && mcpArgs.length === 0) {
      channel?.close()
      throw new Error("Got6's tools are not reachable yet, so the lead did not start. Try again in a moment.")
    }
    const heldLeadArgs = heldLead && headless.heldLeadArgs ? headless.heldLeadArgs(mode ?? null) : []
    // Only a read-only lead: its tools are pre-allowed, so it must not also be able to edit without asking.
    const leadArgs = deps.leadOf?.(session.paneId) === true && job?.readOnly === true && headless.leadArgs ? headless.leadArgs() : []
    // Talk mode: the lead's reply text as it is written. Kinds without it give their reply at turn end.
    // The kind honours Settings' Trimmed lead (tokenArgs and tokenEnv); read at each start like them.
    const trimmed = isLead && headless.trimsLead === true && deps.tokenSettingsOf?.().leadTrimmed !== false
    const draftArgs = isLead && deps.leadDraftsOn?.() === true && headless.draftArgs ? headless.draftArgs() : []
    // Read only: the lead the whole images folder, any other agent only its own folder, so reading an image sent to it
    // never needs an Allow / Deny. The folder exists before the run starts (the rule is fixed then).
    const readFolder = deps.readFolder === undefined ? null : readableImagesFolder(deps.readFolder, session.paneId, deps.leadOf?.(session.paneId) === true)
    if (readFolder !== null && headless.readFolderArgs) deps.ensureFolder?.(readFolder)
    const readArgs = readFolder !== null && headless.readFolderArgs ? headless.readFolderArgs(readFolder) : []
    // Fixed for this run: a switch change applies on the next start or resume. Got6's tools only when the run reaches them.
    const guidance = agentGuidance({ lead: isLead, pack: deps.workflowPackOf?.({ id: session.workspaceId, label: session.spaceLabel }) ?? false, tools: mcpToken !== null ? [STEPS_TOOL, ATTACH_TOOL, WAIT_TOOL] : [], kitDir: kitTemplatesDir() })
    let proc: OwnedProcess
    let providerSecrets: readonly string[] = []
    let runAccount: string | null = null
    let viaProvider = false
    let artifactsOn = false
    try {
      const launch = headless.launch ? headless.launch() : { file: headless.command, prefix: [] }
      if (launch === null) throw new Error(notFoundNote(headless.command, headless.installHint?.(process.platform) ?? null))
      // A folder agent's guard hook denies calls into its repos' main checkouts even when Got6 cannot answer.
      const folderEnv = folder !== null ? { ...headless.folderSpaceEnv, GOT6_FOLDER_AGENT: "1", GOT6_GUARDED_DIRS: JSON.stringify(folder.dirs) } : {}
      const tokenEnv: Record<string, string> = mcpToken === null ? {} : { [GOT6_MCP_TOKEN_ENV]: mcpToken }
      const tokenRun = { lead: isLead, ...(deps.tokenSettingsOf ? { settings: deps.tokenSettingsOf() } : {}), guidance: guidance.text, cwd }
      const account = headless.accountEnv ? deps.accountOf?.({ kind: session.agentType, agent, space: { id: session.workspaceId, label: session.spaceLabel }, lead: isLead, fresh: resumeId === null }) : undefined
      // A resume that cannot use its account never starts on another login (it would lose its chat): a plain refusal.
      if (account?.refuse === "gone") throw new StartRefused(ACCOUNT_GONE_NOTE)
      if (account?.refuse === "off") throw new StartRefused(ACCOUNT_OFF_NOTE)
      const accountFolder = account?.folder ?? null
      runAccount = accountFolder
      if (account?.note) events.push({ kind: "note", paneId: session.paneId, workspaceId: session.workspaceId, agentName: session.name, text: account.note })
      const provider = headless.apiProviders ? deps.providerOf?.({ kind: session.agentType, agent, space: { id: session.workspaceId, label: session.spaceLabel }, lead: isLead, fresh: resumeId === null }) : null
      // A provider that cannot start refuses: never a quiet fall back to the owner's login.
      if (provider && !provider.ok) throw new StartRefused(provider.note)
      // The login folder this run uses: the account's, else CLAUDE_CONFIG_DIR / the kind's default.
      const configDir = accountFolder ?? headless.defaultAccountFolder?.({ ...process.env, ...deps.env }, os.homedir())
      const readOnlyArgs = job?.readOnly === true && headless.readOnlyArgs ? headless.readOnlyArgs({ lead: isLead, cwd, configDir }) : []
      // claude.ai artifacts: agent runs only (not the lead, not a read-only job), the Settings switch on, the kind's own
      // login (never an API provider), and nothing in the environment that rules a claude.ai login out.
      artifactsOn = headless.artifacts !== undefined && !isLead && job?.readOnly !== true && deps.tokenSettingsOf?.().agentArtifacts === true && !provider && headless.artifacts.offReason({ ...process.env, ...deps.env }) === null
      const artifactArgs = artifactsOn ? (headless.artifacts?.args() ?? []) : []
      const env = { ...headless.tokenEnv?.(tokenRun), ...(accountFolder === null ? {} : headless.accountEnv?.(accountFolder)), ...deps.env, ...(artifactsOn ? headless.artifacts?.env : {}), ...folderEnv, ...tokenEnv, GOT6_PANE_ID: session.paneId }
      const all = [...modeArgs, ...artifactArgs, ...ruleArgs, ...readOnlyArgs, ...trustArgs, ...permissionArgs, ...dirArgs, ...hookArgs, ...compactArgs, ...queueArgs, ...folderArgs, ...leadArgs, ...heldLeadArgs, ...draftArgs, ...readArgs, ...mcpArgs, ...limitArgs, ...modelArgsFor(provider?.ok ? provider.provider : null), ...(headless.tokenArgs?.(tokenRun) ?? []), ...extra]
      const args = headless.args(resumeId, headless.mergeArgs ? headless.mergeArgs(all) : all)
      proc = deps.spawn(launch.file, [...launch.prefix, ...args], cwd, env, provider ? provider.env : undefined)
      providerSecrets = provider?.secret ? [provider.secret] : []
      viaProvider = provider !== null && provider !== undefined
    } catch (error) {
      channel?.close()
      throw error
    }
    // Got6 answers this run's permission requests when it has a prompt tool or asks in its own protocol through Got6.
    const askHost = channel !== null && (headless.permissions !== undefined || (headless.session !== undefined && channel.ask !== undefined))
    const run: Run = { id: ++runsStarted, paneId: session.paneId, fallback: session, proc, headless, channel, session: lineSession(headless, proc), state: newRunState(session.sessionId, askHost, { lead: isLead, product: headless.productName }), ending: false, settled: false, compactPoint: headless.compactionPoint?.({ lead: isLead, ...(deps.tokenSettingsOf ? { settings: deps.tokenSettingsOf() } : {}) }) ?? null, viaProvider, trimmed, connectorChecks: 0, connectorTimer: null, secrets: [...providerSecrets, ...(deps.outputSecrets?.() ?? [])], settleTimer: null, accountFolder: runAccount, mode: mode ?? null, modeStale: false, modeWas: null, oneCall: false, rules: ruleArgs.join("\n"), artifacts: artifactsOn }
    if (headless.session) {
      try {
        run.session = headless.session({ resumeId, cwd, name: session.name, mode: mode ?? null, readOnly: job?.readOnly === true, instructions: guidance.base, ...(sessionDirs.length > 0 ? { dirs: sessionDirs } : {}), ...(heldLead ? { lead: true, leadConnectors: deps.tokenSettingsOf?.().leadConnectors !== false } : {}) }, ioFor(run))
      } catch (error) {
        run.settled = true
        runAll([() => channel?.close(), () => proc.closeInput(), () => proc.killNow()])
        throw error
      }
    }
    runs.set(session.paneId, run)
    if (isLead) deps.connections?.setLeadOff?.(trimmed && deps.tokenSettingsOf?.().leadConnectors === false)
    // A protocol session gets the base text; the system prompt gets base and pack.
    // A guidanceAtStartOnly kind says itself what a new session was told; a resumed one keeps its record.
    if (headless.takesGuidance && !headless.guidanceAtStartOnly) guidanceSent.set(session.paneId, headless.session ? guidance.base : guidance.text)
    else if (!headless.takesGuidance || resumeId === null) guidanceSent.delete(session.paneId)
    // Any new run, for any reason, wakes it; the same session's sleep goes in its log.
    const asleep = sleeping.get(session.paneId)
    if (asleep !== undefined && asleep.sessionId === session.sessionId) deps.activity?.record(session.paneId, run.fallback.cwd, sleepStep(asleep.at, now(), asleep.savedBytes), run.fallback.workspaceId)
    sleeping.delete(session.paneId)
    const split = createLineSplitter(deps.maxLineLength ?? MAX_LINE_LENGTH)
    // Once the run has ended, what it still writes is not read: the pane may have a new run by then.
    proc.onOutput((chunk) => {
      for (const line of split(chunk)) if (!run.settled) readLine(run, run.secrets.length === 0 ? line : redactSecrets(line, run.secrets))
    })
    const parseErrorLine = headless.parseErrorLine
    if (parseErrorLine && proc.onErrorOutput) {
      const splitErrors = createLineSplitter(MAX_ERROR_LINE_LENGTH)
      proc.onErrorOutput((chunk) => {
        for (const line of splitErrors(chunk)) if (!run.settled) for (const event of parseErrorLine(run.secrets.length === 0 ? line : redactSecrets(line, run.secrets))) step(run, event)
      })
    }
    proc.onExit((code, error) => {
      if (runs.get(run.paneId) === run) runs.delete(run.paneId)
      settleRun(run)
      if (run.ending) return
      // Only this agent is affected; it stays listed and a message resumes its session.
      const start = error === "ENOENT" ? { program: headless.command, folder: cwd, folderMissing: !(deps.folderExists ?? existsSync)(cwd), installHint: headless.installHint?.(process.platform) ?? null } : undefined
      apply(run, { kind: "note", text: exitNote(code, error, start) })
      events.forget([run.paneId])
    })
    return run
  }

  // Same agent, idle, on this session, a kind that resumes: reads its memory, then ends the process. The caller holds the shared
  // guard, so nothing is typed meanwhile; the checks after the read are for anything that slipped in.
  const hibernate = async (paneId: string, sessionId: string, afterMinutes?: number): Promise<{ ok: true; savedBytes: number | null } | { ok: false }> => {
    const run = runs.get(paneId)
    const session = sessionOf(paneId)
    if (!run || run.ending || run.settled || !session || session.sessionId !== sessionId || !run.headless.resumes) return { ok: false }
    if (events.status(paneId) !== "idle") return { ok: false }
    const savedBytes = await Promise.resolve(deps.memoryOf?.(paneId)).then((bytes) => bytes ?? null, () => null)
    if (runs.get(paneId) !== run || run.ending || events.status(paneId) !== "idle" || sessionOf(paneId)?.sessionId !== sessionId) return { ok: false }
    sleeping.set(paneId, { sessionId, savedBytes, at: now(), ...(afterMinutes === undefined ? {} : { afterMinutes }) })
    await endRun(paneId)
    return { ok: true, savedBytes }
  }

  const endRun = async (paneId: string): Promise<void> => {
    const run = runs.get(paneId)
    if (!run) return
    run.ending = true
    runs.delete(paneId)
    settleRun(run)
    run.proc.closeInput()
    await run.proc.kill()
  }

  const stopAll = (): void => {
    const all = [...runs.values()]
    runs.clear()
    for (const run of all) {
      run.ending = true
      runAll([() => settleRun(run), () => run.proc.closeInput(), () => run.proc.killNow()])
    }
  }

  const closeTab = async (tabId: string): Promise<ChangeResult> => {
    for (const [paneId, slot] of slots) {
      if (slot.tabId !== tabId) continue
      slots.delete(paneId)
      return { ok: true }
    }
    const session = sessions.list().find((candidate) => candidate.tabId === tabId)
    if (!session) return { ok: false, error: "not_found", detail: "No such agent." }
    await endRun(session.paneId)
    sleeping.delete(session.paneId)
    deps.activity?.ended(session.paneId)
    events.forget([session.paneId])
    await sessions.remove(session.paneId)
    guidanceSent.delete(session.paneId)
    return { ok: true }
  }

  const prompt = async (paneId: string, text: string, options?: PromptOptions): Promise<PromptResult> => {
    let run = runs.get(paneId)
    if (run) syncMode(run)
    // A mode it could not take live, or changed "Don't ask again" rules (no live way to pass them): restarted on its
    // session first, only when idle with nothing in the background, so no turn is cut off. Otherwise this message goes
    // as it is and a later one restarts it.
    const stale = run !== undefined && (run.modeStale || run.rules !== allowRuleArgsFor(run.fallback, run.headless).join("\n"))
    if (run !== undefined && stale && run.headless.resumes && events.status(paneId) === "idle" && run.state.helpers.size === 0 && sessionOf(paneId)?.sessionId) {
      await endRun(paneId)
      run = runs.get(paneId)
    }
    if (!run) {
      const session = sessionOf(paneId)
      if (!session) return { ok: false, error: "not_found", detail: "No such agent." }
      const headless = deps.headlessFor(session.agentType)
      if (!headless) return { ok: false, error: "not_found", detail: "Nothing to resume." }
      await channelReady(headless)
      // Another message may have started it while this one waited.
      run = runs.get(paneId)
    }
    if (!run) {
      const session = sessionOf(paneId)
      const headless = session === undefined ? null : deps.headlessFor(session.agentType)
      if (!session || !headless) return { ok: false, error: "not_found", detail: "No such agent." }
      if (runs.size >= maxRunning) {
        events.push({ kind: "note", paneId, workspaceId: session.workspaceId, agentName: session.name, text: tooMany })
        return { ok: false, error: "agent_blocked", detail: tooMany }
      }
      try {
        // No session id: a fresh session whose process ended (a restart) before it reported one. Its next message starts a new
        // session with the agent's saved settings, so the owner is never left with a message that cannot go.
        run = session.sessionId === null ? startRun(session, headless, null, [], true) : startRun(session, headless, session.sessionId, [])
      } catch (error) {
        // A resume that cannot use its account: the owner sees why in the agent's chat; the text is not sent, and it is not "gone".
        if (error instanceof StartRefused && options?.quietRefusal !== true) events.push({ kind: "note", paneId, workspaceId: session.workspaceId, agentName: session.name, text: error.message })
        return { ok: false, error: "not_found", detail: error instanceof Error ? error.message : String(error), ...(error instanceof StartRefused ? { refused: true as const } : {}) }
      }
    }
    // Written once and never retried, so a message is never typed twice.
    // An id, where the agent reports which ids each turn answers (so Talk follows the right turn) or when it takes a
    // message in (for the chat's check marks).
    const messageId = run.headless.answersById || run.headless.reportsPickup ? randomUUID() : undefined
    if (options?.beforeSend !== undefined) {
      try {
        await options.beforeSend()
      } catch (error) {
        return { ok: false, error: "agent_blocked", detail: `Not sent: ${error instanceof Error ? error.message : String(error)}` }
      }
      // The run may have ended while the mark was saved.
      if (runs.get(paneId) !== run || run.settled) return { ok: false, error: "agent_blocked", detail: "The agent's run ended before the message went." }
    }
    if (!run.session.send(text, messageId, options?.images)) return { ok: false, error: "not_found", detail: "The agent's input is closed." }
    const id = run.headless.answersById ? messageId : undefined
    step(run, { kind: "sent", ...(id === undefined ? {} : { id }) })
    // An older version that has ended a turn without reporting anything will not report this one either.
    const silent = run.state.byId === "no" && !run.state.pickupSeen
    return { ok: true, turn: { run: run.id, ...markOfSend(run.state, id) }, ...(run.headless.reportsPickup && messageId !== undefined && !silent ? { pickup: messageId } : {}) }
  }

  // Got6's own text into the turn now running: never stored, never a run of its own, and false when nothing was sent.
  const steer = async (paneId: string, text: string): Promise<boolean> => {
    const run = runs.get(paneId)
    return run !== undefined && !run.ending && !run.settled && run.session.steerNow?.(text) === true
  }

  return {
    steer,
    snapshot: async () =>
      processSnapshot(
        sessions.list(),
        spaces.list(),
        (paneId) => events.status(paneId) ?? (runs.has(paneId) ? "idle" : "unknown"),
        (session) => {
          const asleep = sleeping.get(session.paneId)
          return asleep !== undefined && !runs.has(session.paneId) && asleep.sessionId === session.sessionId ? { savedBytes: asleep.savedBytes, ...(asleep.afterMinutes === undefined ? {} : { afterMinutes: asleep.afterMinutes }) } : undefined
        },
      ),
    prompt,
    applyModes(workspaceId) {
      for (const run of runs.values()) if (workspaceId === null || run.fallback.workspaceId === workspaceId) syncMode(run)
    },
    async askBlocked(paneId, ask) {
      const run = runs.get(paneId)
      if (!run || run.settled || run.ending || run.mode !== "auto" || run.headless.modeLine === undefined || !run.channel?.ask || !run.channel.grantOnce) return null
      if (run.oneCall) {
        apply(run, { kind: "note", text: BLOCKED_AGAIN_NOTE })
        return null
      }
      const outcome = await run.channel.ask({ ...ask, blocked: ask.blocked ?? { by: run.headless.productName ?? "The agent", reason: "" } })
      return { allow: outcome.allow, ...(outcome.by === undefined ? {} : { by: outcome.by }), run: run.id }
    },
    // One switch to Ask, written once; the grant lets exactly that call through the prompt tool, then the mode comes back.
    allowOnce(paneId, runId, ask) {
      const run = runs.get(paneId)
      const line = run?.headless.modeLine
      if (!run || run.id !== runId || run.settled || run.ending || run.oneCall || run.mode !== "auto" || line === undefined || !run.channel?.grantOnce) return false
      if (!run.proc.write(line("ask", ++modeChanges))) return false
      run.modeWas = run.mode
      run.mode = "ask"
      run.oneCall = true
      run.channel.grantOnce(ask, () => endOneCall(run))
      return true
    },
    stopRun: endRun,
    hibernate,
    // The old session stays on disk; Got6 only stops resuming it.
    async startFresh(paneId, cwd, to = {}) {
      const session = sessionOf(paneId)
      if (!session) return { ok: false, error: "not_found", detail: "No such agent." }
      const kind = to.kind ?? session.agentType
      const headless = deps.headlessFor(kind)
      if (!headless) return { ok: false, error: "failed", detail: `${kind} cannot run in this engine.` }
      const resumeId = to.resumeId ?? null
      if (resumeId !== null && (!headless.resumes || !(session.shifts ?? []).some((shift) => shift.sessionId === resumeId))) return { ok: false, error: "failed", detail: `${kind} cannot go back to that session.` }
      await endRun(paneId)
      await channelReady(headless)
      const fresh = freshSession(session, Date.now(), to)
      // A switch of place that fails to start leaves the agent where it was: its session, kind and shifts as before.
      const switching = to.kind !== undefined || resumeId !== null
      await sessions.add(fresh)
      try {
        startRun(fresh, headless, resumeId, [], true, cwd ?? session.cwd)
      } catch (error) {
        if (switching) await sessions.add(session)
        return { ok: false, error: "failed", detail: error instanceof Error ? error.message : String(error) }
      }
      return { ok: true }
    },
    shiftsOf: (paneId) => sessionOf(paneId)?.shifts ?? [],
    async createWorkspace(label) {
      const workspaceId = `pw-${newId()}`
      await spaces.add({ id: workspaceId, label })
      return { ok: true, workspaceId }
    },
    async createTab(workspaceId, cwd, label) {
      if (!spaceKnown(workspaceId)) return { ok: false, detail: "No such space." }
      const spaceLabel = spaces.list().find((space) => space.id === workspaceId)?.label ?? sessions.list().find((session) => session.workspaceId === workspaceId)?.spaceLabel ?? ""
      const id = newId()
      const slot: Slot = { paneId: `pp-${id}`, tabId: `pt-${id}`, workspaceId, spaceLabel, name: label, cwd }
      slots.set(slot.paneId, slot)
      return { ok: true, tabId: slot.tabId, paneId: slot.paneId }
    },
    async startAgent(name, kind, paneId, agentArgs, resumeId) {
      const slot = slots.get(paneId)
      if (!slot) return { ok: false, detail: "No such slot." }
      const headless = deps.headlessFor(kind)
      if (!headless) return { ok: false, detail: `${kind} cannot run in this engine.` }
      if (runs.size >= maxRunning) return { ok: false, detail: tooMany }
      if (resumeId !== undefined && !headless.resumes) return { ok: false, detail: `${kind} cannot start on a session.` }
      await channelReady(headless)
      if (!slots.has(paneId)) return { ok: false, detail: "No such slot." }
      if (runs.size >= maxRunning) return { ok: false, detail: tooMany }
      const session: EngineSession = { ...slot, name, agentType: kind, sessionId: resumeId ?? null }
      try {
        // saved stays off: the start arguments already carry what a first start needs, as for a fresh one.
        startRun(session, headless, resumeId ?? null, agentArgs ?? [], false)
      } catch (error) {
        return { ok: false, detail: error instanceof Error ? error.message : String(error), ...(error instanceof StartRefused ? { providerNote: error.message } : {}) }
      }
      slots.delete(paneId)
      await sessions.add(session)
      return { ok: true }
    },
    closeTab,
    stopAll,
    runPids: () => [...runs.values()].flatMap((run) => (run.proc.pid === undefined ? [] : [{ paneId: run.paneId, pid: run.proc.pid }])),
    guidanceSent: (paneId) => guidanceSent.get(paneId) ?? null,
    accountFolderOf: (paneId) => {
      const run = runs.get(paneId)
      return run === undefined || run.settled ? undefined : run.accountFolder
    },
    turnSaid: (paneId, ticket) => {
      const run = runs.get(paneId)
      // A run that ended or restarted will not end this turn.
      return run?.id === ticket.run ? turnView(run.state, ticket) : { draft: null, reply: null, done: true }
    },
    async renameWorkspace(workspaceId, label) {
      if (!spaceKnown(workspaceId)) return { ok: false, error: "not_found", detail: "No such space." }
      await spaces.add({ id: workspaceId, label })
      for (const session of sessions.list()) if (session.workspaceId === workspaceId) await sessions.add({ ...session, spaceLabel: label })
      for (const slot of slots.values()) if (slot.workspaceId === workspaceId) slot.spaceLabel = label
      return { ok: true }
    },
    async renameTab(tabId, label) {
      const session = sessions.list().find((candidate) => candidate.tabId === tabId)
      if (session) {
        await sessions.add({ ...session, name: label })
        return { ok: true }
      }
      const slot = [...slots.values()].find((candidate) => candidate.tabId === tabId)
      if (!slot) return { ok: false, error: "not_found", detail: "No such agent." }
      slot.name = label
      return { ok: true }
    },
    async closeWorkspace(workspaceId) {
      if (!spaceKnown(workspaceId)) return { ok: false, error: "not_found", detail: "No such space." }
      const tabs = [...sessions.list(), ...slots.values()].filter((tab) => tab.workspaceId === workspaceId).map((tab) => tab.tabId)
      for (const tabId of tabs) await closeTab(tabId)
      await spaces.remove(workspaceId)
      return { ok: true }
    },
  }
}
