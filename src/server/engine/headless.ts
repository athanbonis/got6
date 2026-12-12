import type { ActivityStep } from "../../shared/activity.js"
import type { PermissionMode } from "../../shared/permissionMode.js"
import type { AgentStatus } from "../../shared/types.js"
import type { Found } from "../../shared/connections.js"
import { TOOL_CALLS_BEFORE_NUDGE } from "./stepNudge.js"

// What an agent run without a terminal reports, read from its own output. Agent-neutral; each agent's adapter maps its stream to this.
export type HeadlessEvent =
  | { kind: "session"; sessionId: string; model: string | null }
  // The slash commands the agent says it supports here, from its start-up report; model: the one it started with.
  | { kind: "commands"; model: string | null; names: string[] }
  // Which of Jira, Slack, Calendar and Gmail the agent says it has connected, from its start-up report. Sources only, never
  // server names; own: only the ones that also work through an API provider.
  | { kind: "connectors"; all: Found[]; own: Found[] }
  // Text the agent wrote in its main conversation (not a helper's).
  | { kind: "text"; text: string }
  // Reply text while it is being written (only from a run started with draftArgs): fresh starts a new message, text is
  // added to the end. Read only by Talk mode; the stored reply still comes whole at turnEnd.
  | { kind: "draft"; text: string; fresh: boolean }
  // Tokens the latest model call read and wrote: how full the context is now.
  | { kind: "context"; inputTokens: number; outputTokens: number }
  // A tool call the agent was not allowed to make, and nobody could approve.
  | { kind: "denied"; toolUseId: string; toolName: string }
  // A helper (subagent) started; toolUseId is the call that started it, when known.
  | { kind: "helperStart"; helperId: string; toolUseId: string | null; name: string; background: boolean; task?: string; model?: string; type?: string }
  // A helper moved to the background (background set), or ended.
  | { kind: "helperUpdate"; helperId: string; background: boolean | null; ended: boolean }
  // Results of the main conversation's tool calls came back.
  | { kind: "toolResults"; toolUseIds: string[] }
  // The agent's own step list (such as a todo list) now has this many steps not done.
  | { kind: "todos"; open: number; done: number; total: number; now?: string }
  // The plan's usage limit: fine, close to it, or reached.
  | { kind: "rateLimit"; status: "allowed" | "warning" | "rejected" }
  // The plan's usage windows, when the agent reports them in its stream; passed on with the turn's usage.
  | { kind: "limits"; limits: RunLimits }
  // Something the owner should read, said by the agent outside its conversation (such as a sign-in error).
  | { kind: "notice"; text: string }
  | {
      kind: "turnEnd"
      replyId: string | null
      sessionId: string | null
      ok: boolean
      // The turn's final text, when the agent gives it.
      text: string | null
      denied: { toolUseId: string; toolName: string }[]
      costUsd: number | null
      // Tokens this turn used, as the owner counts them: input, output and cache writes, not cache reads. Absent or null when unknown.
      spentTokens?: number | null
      // Context window size by model id, when reported.
      contextWindows: Record<string, number>
    }

// What Got6 shows for a permission request: the tool and a short description of the call.
export interface PermissionAsk {
  toolName: string
  description: string
  // Files the call would write, when the adapter knows it (a file edit); absent otherwise.
  writes?: string[]
}

// The owner's Settings that shape a run's token use. Defaults (shared/got6Settings) when a run is given none.
export interface TokenSettings {
  subagentModel: string
  helperCap: number
  cacheTtl: string
  // The context size, in tokens, an agent run hands over (and compacts) at.
  contextTokens: number
}

// A usage window as the agent reports it: percent used and the reset time in Unix seconds.
export interface RunLimitWindow {
  usedPercentage: number
  resetsAt: number
}
export interface RunLimits {
  fiveHour: RunLimitWindow | null
  sevenDay: RunLimitWindow | null
}

// How the agent asks Got6 for permission: an MCP tool on Got6's local endpoint.
export interface HeadlessPermissions {
  // MCP config (JSON text) pointing at Got6's endpoint; it holds the run's token, so it goes in a private file.
  config(url: string, token: string, timeoutMs: number): string
  // Start arguments that load that config file and use its tool for permission prompts.
  args(configFile: string): string[]
  // The tool call's arguments to what Got6 shows; null when unreadable.
  parse(args: unknown): PermissionAsk | null
  // The tool's result text for an answer.
  answer(allow: boolean, reason: string): string
}

// Got6's MCP tools (such as the worktree tool) for an agent that asks for permission another way (no prompt tool).
// The run's token is passed in the environment variable named tokenEnv, never in an argument.
export interface HeadlessMcp {
  args(url: string, tokenEnv: string): string[]
}

// The environment variable that carries the run's MCP token for HeadlessMcp.
export const GOT6_MCP_TOKEN_ENV = "GOT6_MCP_TOKEN"

// The owner's answer to a permission request.
export interface PermissionOutcome {
  allow: boolean
  reason: string
}

// A run's way to ask the owner, opened by the permission host (permissions/permissionHost.ts).
export interface PermissionChannel {
  // The config file to give the agent; it holds the token. Empty when the run has no prompt tool (no file is written).
  configFile: string
  // Got6's MCP endpoint and this run's token, for an agent that reaches the endpoint without a config file.
  url?: string
  token?: string
  // Asks the owner directly, for an agent that asks in its own protocol; denies once the channel is closed.
  ask?(ask: PermissionAsk): Promise<PermissionOutcome>
  // Denies what is waiting and refuses the token from now on.
  close(): void
}

export interface PermissionHost {
  // null when Got6 cannot take requests yet (not listening) or the file cannot be written.
  // permissions: the agent's MCP prompt tool; null when it asks another way (through ask) and only uses Got6's other MCP tools.
  open(paneId: string, permissions: HeadlessPermissions | null, onChange: (waiting: number) => void): PermissionChannel | null
}

// What the latest run of an agent kind reported about its connectors (settings/connectionsStore.ts keeps it).
export interface ConnectorReport {
  // Every matched server.
  all: readonly Found[]
  // What counts for a run through a provider (the agent's own rule decides; the adapter's stream reader builds it).
  own: readonly Found[]
}

// How a run reaches Got6 while it lives, for a session that speaks a protocol (see HeadlessSession).
export interface HeadlessIo {
  // Writes once to the agent's input; false when it is closed, so nothing was written.
  write(text: string): boolean
  // Asks the owner on a permission card; resolves once, with a deny when Got6 cannot ask or the run stops.
  ask(ask: PermissionAsk): Promise<{ allow: boolean; reason: string }>
  // What the session found outside a line it read (after an answer came back); ignored once the run is over.
  emit(line: HeadlessLine): void
  // Ends the run now with this note (such as settings the agent did not take); the session is kept for a later resume.
  stop(note: string): void
}

// One run of an agent that speaks a long-lived protocol on its input and output (requests, answers, its own
// requests to Got6), in place of userLine and readLine. Made once per process, right after it starts.
export interface HeadlessSession {
  // Sends the owner's message once, now or when the agent is ready for it; false when it cannot be taken.
  send(text: string): boolean
  // One line of the agent's output; may write answers through HeadlessIo.
  readLine(line: string): HeadlessLine
}

export interface HeadlessSessionStart {
  // The session to continue; null starts a new one.
  resumeId: string | null
  cwd: string
  // The permission mode this run starts with (a job's own, else the space's); null when none is set. The session may
  // send it in its protocol too, and must check the agent took it.
  mode: PermissionMode | null
  // A read-only People job.
  readOnly: boolean
  // Got6's base guidance for the run (src/shared/agentGuidance.ts); absent or "" for none (the lead).
  instructions?: string
}

// How to start a program without a shell: the file and the arguments before the agent's own.
export interface HeadlessLaunch {
  file: string
  prefix: string[]
}

// How Got6 runs one kind of agent as a process it owns.
export interface HeadlessAgent {
  command: string
  // A stopped run can be resumed on the same session with nothing lost, so Got6 may stop it when idle (hibernate). Absent: never stopped for that.
  resumes?: true
  // Where the command is found; absent runs command as is. Null: not found, so the run cannot start.
  launch?(): HeadlessLaunch | null
  // resumeId continues an earlier session; extra are the adapter's own start arguments.
  args(resumeId: string | null, extra: readonly string[]): string[]
  // Start arguments for a space's permission mode; absent means the agent's own settings decide.
  modeArgs?(mode: PermissionMode): string[]
  // Start arguments that take away the agent's file-editing tools; absent means read-only cannot be asked for.
  readOnlyArgs?(): string[]
  // Start arguments for a space whose repo isn't trusted: none of the repo's own agent settings or MCP servers, only
  // the user's and Got6's. Absent means the kind ignores trust.
  untrustedArgs?(): string[]
  // Start arguments giving access to other folders (the agent's extra worktrees); absent means it cannot have them.
  dirArgs?(folders: readonly string[]): string[]
  // Start arguments adding the hooks that guard and set up a worktree the agent enters later; absent means it cannot start in the main checkout.
  worktreeHookArgs?(): string[]
  // Start arguments adding the hook that saves the agent's notebook when it compacts; absent means the kind has no such hook.
  compactHookArgs?(): string[]
  // Start arguments adding the hook that queues heavy commands (test runs, builds, installs); absent means the kind cannot be queued.
  queueHookArgs?(): string[]
  // For an agent in a plain space folder (Spaces as folders): start arguments that pre-allow Got6's worktree tool,
  // and environment that loads each added folder's instructions. Absent means none.
  folderSpaceArgs?(): string[]
  folderSpaceEnv?: Readonly<Record<string, string>>
  // For the Lead desk's lead (beta): start arguments that pre-allow its tools on Got6's MCP server. Absent means the kind can't lead.
  leadArgs?(): string[]
  // Start arguments that make the run also report its reply text while it writes it (draft events), for Talk mode.
  // Output only: what the model is sent stays the same. Absent means the text comes at turn end only.
  draftArgs?(): string[]
  // Token-saving start arguments and environment for a run (the lead or another agent); absent means none. The environment
  // is a default: the owner's own value for a name wins.
  // guidance: what Got6 tells this run (src/shared/agentGuidance.ts); "" for the lead.
  tokenArgs?(run: { lead: boolean; settings?: TokenSettings; guidance?: string }): string[]
  // The run is told Got6's guidance at start (tokenArgs or its session's instructions); absent means it is not delivered.
  takesGuidance?: true
  tokenEnv?(run: { lead: boolean; settings?: TokenSettings }): Record<string, string>
  // The kind can run against an API provider by environment alone (API providers, beta); absent means it cannot.
  apiProviders?: true
  // Environment that points a run at one account's own login folder; absent means the kind has one account only.
  accountEnv?(folder: string): Record<string, string>
  // The context size, in tokens, at which the run compacts on its own; null when it does not or is not known.
  compactionPoint?(run: { lead: boolean; settings?: TokenSettings }): number | null
  // Start arguments that let a run read one folder (Got6's attachments) without asking: read only, nothing else.
  // Absent means the kind asks as usual.
  readFolderArgs?(folder: string): string[]
  // The whole start argument list, with flags the agent takes once (given by several sources) merged; absent keeps it as is.
  mergeArgs?(args: readonly string[]): string[]
  // A line-based agent: one line for its input that sends text as the user's message, and its output lines.
  userLine?(text: string): string
  parseLine?(line: string): HeadlessEvent[]
  // One line the agent wrote to stderr; absent means stderr is not read.
  parseErrorLine?(line: string): HeadlessEvent[]
  // The same line parsed once, with the steps for the "What it did" log; without it, nothing is logged.
  readLine?(line: string): HeadlessLine
  // A protocol agent: its session per run, in place of userLine and readLine.
  session?(start: HeadlessSessionStart, io: HeadlessIo): HeadlessSession
  // Asks for permission through Got6's MCP prompt tool.
  permissions?: HeadlessPermissions
  // Reaches Got6's MCP tools without the prompt tool; used only when the run has such tools.
  mcp?: HeadlessMcp
}

// A line-based agent as a session: each message is one userLine, each output line is read on its own.
export function lineSession(agent: HeadlessAgent, io: Pick<HeadlessIo, "write">): HeadlessSession {
  return {
    send: (text) => (agent.userLine ? io.write(agent.userLine(text)) : false),
    readLine: (line) => (agent.readLine ? agent.readLine(line) : { events: agent.parseLine?.(line) ?? [], steps: [] }),
  }
}

export interface HeadlessLine {
  events: HeadlessEvent[]
  steps: ActivityStep[]
}

export const BLOCKED_NOTE_TAIL = "Got6 could not ask you about them."
export const RATE_WARNING_NOTE = "Close to the plan's usage limit."
export const RATE_REJECTED_NOTE = "The plan's usage limit is reached; the agent can't go on until it resets."

export type RunOutput =
  | { kind: "status"; status: AgentStatus }
  | { kind: "session"; sessionId: string }
  | { kind: "commands"; model: string | null; names: string[] }
  | { kind: "connectors"; all: Found[]; own: Found[] }
  | { kind: "reply"; replyId: string; text: string; sessionId: string | null }
  | { kind: "note"; text: string }
  // limits: only when the agent reported its plan's windows in its stream.
  | { kind: "usage"; sessionId: string | null; modelId: string | null; inputTokens: number | null; outputTokens: number | null; contextWindow: number | null; costUsd: number | null; spentTokens?: number; limits?: RunLimits }
  | { kind: "helper"; helperId: string; name: string; running: boolean; task?: string; model?: string; type?: string }
  | { kind: "todos"; open: number; done: number; total: number; now?: string }
  // The turn's main-conversation tool calls reached the nudge threshold; given once a turn.
  | { kind: "toolCalls"; count: number }

type Helper = { toolUseId: string | null; background: boolean }

export interface RunState {
  sessionId: string | null
  model: string | null
  lastText: string | null
  context: { inputTokens: number; outputTokens: number } | null
  denied: ReadonlyMap<string, string>
  turns: number
  // Got6 answers this run's permission prompts, so a denial was the owner's answer or a timeout.
  askHost: boolean
  helpers: ReadonlyMap<string, Helper>
  // Main-conversation tool results seen since the last send.
  toolCalls: number
  rateLimit: "allowed" | "warning" | "rejected"
  // The plan's windows the agent last reported; null when it reports none.
  limits: RunLimits | null
  // The reply text written so far in this turn's latest message (draft events); null when none. It belongs to turn
  // turns + 1, the one running now.
  draft: string | null
  // A turn is running (a send, or the agent's own output since the last turn end).
  open: boolean
  // Turns still to end for what was sent, counting the one running now: send n is answered by turn turns + waiting.
  waiting: number
  // The last ended turn's reply, by turn number; null when that turn wrote none.
  lastReply: { turn: number; text: string } | null
}

// Which turn answers a send: the turn number in one run (see RunState.waiting).
export function turnOfSend(state: RunState): number {
  return state.turns + state.waiting
}

// What one turn has said: its draft while it runs, then its reply. done: it ended (with or without a reply).
export interface TurnView {
  draft: string | null
  reply: string | null
  done: boolean
}

export function turnView(state: RunState, turn: number): TurnView {
  if (state.turns >= turn) return { draft: null, reply: state.lastReply?.turn === turn ? state.lastReply.text : null, done: true }
  // An earlier turn is still running: what it writes is not this turn's.
  return { draft: state.turns + 1 === turn ? state.draft : null, reply: null, done: false }
}

export type RunInput = HeadlessEvent | { kind: "sent" } | { kind: "exited" }

// Helpers kept per run; the oldest go first.
export const MAX_HELPERS = 50

export function newRunState(sessionId: string | null = null, askHost = false): RunState {
  return { sessionId, model: null, lastText: null, context: null, denied: new Map(), turns: 0, askHost, helpers: new Map(), toolCalls: 0, rateLimit: "allowed", limits: null, draft: null, open: false, waiting: 0, lastReply: null }
}

// A draft longer than this stops growing; Talk mode only needs its first sentences.
export const MAX_DRAFT = 20_000

function grownDraft(draft: string | null, input: Extract<HeadlessEvent, { kind: "draft" }>): string {
  const base = input.fresh ? "" : (draft ?? "")
  return base.length >= MAX_DRAFT ? base : (base + input.text).slice(0, MAX_DRAFT)
}

function contextWindowOf(windows: Record<string, number>, model: string | null): number | null {
  if (model !== null && windows[model] !== undefined) return windows[model]
  const sizes = Object.values(windows)
  return sizes.length > 0 ? Math.max(...sizes) : null
}

function deniedNote(tools: readonly string[], askHost: boolean): string {
  const names = [...new Set(tools)].join(", ")
  const calls = tools.length === 1 ? "a tool call" : `${tools.length} tool calls`
  if (askHost) return `Denied: ${calls} (${names}).`
  return `Blocked, needs you: ${calls} (${names}) needed your approval and were denied. ${BLOCKED_NOTE_TAIL}`
}

function endHelpers(state: RunState, ids: readonly string[]): { state: RunState; out: RunOutput[] } {
  const helpers = new Map(state.helpers)
  const out: RunOutput[] = []
  for (const id of ids) if (helpers.delete(id)) out.push({ kind: "helper", helperId: id, name: "", running: false })
  return { state: out.length === 0 ? state : { ...state, helpers }, out }
}

function startHelper(state: RunState, input: Extract<HeadlessEvent, { kind: "helperStart" }>): { state: RunState; out: RunOutput[] } {
  const helpers = new Map(state.helpers)
  const out: RunOutput[] = []
  if (!helpers.has(input.helperId) && helpers.size >= MAX_HELPERS) {
    const oldest = helpers.keys().next()
    if (!oldest.done) {
      helpers.delete(oldest.value)
      out.push({ kind: "helper", helperId: oldest.value, name: "", running: false })
    }
  }
  helpers.set(input.helperId, { toolUseId: input.toolUseId, background: input.background })
  out.push({ kind: "helper", helperId: input.helperId, name: input.name, running: true, ...(input.task ? { task: input.task } : {}), ...(input.model ? { model: input.model } : {}), ...(input.type ? { type: input.type } : {}) })
  return { state: { ...state, helpers }, out }
}

function updateHelper(state: RunState, input: Extract<HeadlessEvent, { kind: "helperUpdate" }>): { state: RunState; out: RunOutput[] } {
  const helper = state.helpers.get(input.helperId)
  if (!helper) return { state, out: [] }
  if (input.ended) return endHelpers(state, [input.helperId])
  if (input.background === null) return { state, out: [] }
  const helpers = new Map(state.helpers)
  helpers.set(input.helperId, { ...helper, background: input.background })
  return { state: { ...state, helpers }, out: [] }
}

// One step of a run: what changed and what to tell Got6.
export function stepRun(state: RunState, input: RunInput): { state: RunState; out: RunOutput[] } {
  switch (input.kind) {
    case "sent": {
      // Sent while a turn runs: that turn (and any sent before) ends first, and its draft stays its own.
      const ahead = state.waiting > 0 ? state.waiting : state.open ? 1 : 0
      return { state: { ...state, toolCalls: 0, draft: ahead > 0 ? state.draft : null, open: true, waiting: ahead + 1 }, out: [{ kind: "status", status: "working" }] }
    }
    case "session": {
      const next = { ...state, sessionId: input.sessionId, model: input.model ?? state.model }
      return { state: next, out: input.sessionId === state.sessionId ? [] : [{ kind: "session", sessionId: input.sessionId }] }
    }
    case "commands":
      return { state, out: [{ kind: "commands", model: input.model ?? state.model, names: input.names }] }
    case "connectors":
      return { state, out: [{ kind: "connectors", all: input.all, own: input.own }] }
    case "text":
      return { state: { ...state, lastText: input.text, open: true }, out: [{ kind: "status", status: "working" }] }
    case "draft":
      return { state: { ...state, draft: grownDraft(state.draft, input), open: true }, out: [] }
    case "context":
      return { state: { ...state, context: { inputTokens: input.inputTokens, outputTokens: input.outputTokens } }, out: [] }
    case "denied": {
      const denied = new Map(state.denied)
      denied.set(input.toolUseId, input.toolName)
      return { state: { ...state, denied }, out: [] }
    }
    case "helperStart":
      return startHelper(state, input)
    case "helperUpdate":
      return updateHelper(state, input)
    case "toolResults": {
      // A helper in the foreground is done when the call that started it has its result.
      const done = [...state.helpers].filter(([, helper]) => !helper.background && helper.toolUseId !== null && input.toolUseIds.includes(helper.toolUseId)).map(([id]) => id)
      const ended = endHelpers(state, done)
      const toolCalls = state.toolCalls + input.toolUseIds.length
      const crossed = state.toolCalls < TOOL_CALLS_BEFORE_NUDGE && toolCalls >= TOOL_CALLS_BEFORE_NUDGE
      return { state: { ...ended.state, toolCalls, open: true }, out: crossed ? [...ended.out, { kind: "toolCalls", count: toolCalls }] : ended.out }
    }
    case "exited": {
      const ended = endHelpers(state, [...state.helpers.keys()])
      return { state: { ...ended.state, draft: null, open: false, waiting: 0 }, out: ended.out }
    }
    case "notice":
      return { state, out: [{ kind: "note", text: input.text }] }
    case "rateLimit": {
      if (input.status === state.rateLimit) return { state, out: [] }
      const next = { ...state, rateLimit: input.status }
      if (input.status === "allowed") return { state: next, out: [] }
      return { state: next, out: [{ kind: "note", text: input.status === "rejected" ? RATE_REJECTED_NOTE : RATE_WARNING_NOTE }] }
    }
    case "limits":
      return { state: { ...state, limits: input.limits }, out: [] }
    case "todos":
      return { state, out: [{ kind: "todos", open: input.open, done: input.done, total: input.total, ...(input.now === undefined ? {} : { now: input.now }) }] }
    case "turnEnd": {
      const out: RunOutput[] = []
      const sessionId = input.sessionId ?? state.sessionId
      if (sessionId !== null && sessionId !== state.sessionId) out.push({ kind: "session", sessionId })
      const denied = new Map(state.denied)
      for (const call of input.denied) denied.set(call.toolUseId, call.toolName)
      const turns = state.turns + 1
      const text = (input.text?.trim() ? input.text : state.lastText) ?? ""
      if (text.trim()) out.push({ kind: "reply", replyId: input.replyId ?? `${sessionId ?? "run"}:${turns}`, text, sessionId })
      if (!input.ok) out.push({ kind: "note", text: "The agent's turn ended with an error." })
      if (denied.size > 0) out.push({ kind: "note", text: deniedNote([...denied.values()], state.askHost) })
      // A helper in the foreground cannot outlive the turn that started it; background ones stay until their notice or the run's exit.
      const left = endHelpers(state, [...state.helpers].filter(([, helper]) => !helper.background).map(([id]) => id))
      out.push(...left.out)
      out.push({
        kind: "usage",
        sessionId,
        modelId: state.model,
        inputTokens: state.context?.inputTokens ?? null,
        outputTokens: state.context?.outputTokens ?? null,
        contextWindow: contextWindowOf(input.contextWindows, state.model),
        costUsd: input.costUsd,
        ...(typeof input.spentTokens === "number" ? { spentTokens: input.spentTokens } : {}),
        ...(state.limits === null ? {} : { limits: state.limits }),
      })
      out.push({ kind: "status", status: denied.size > 0 && !state.askHost ? "blocked" : "idle" })
      const lastReply = text.trim() ? { turn: turns, text } : null
      return { state: { ...left.state, sessionId, lastText: null, denied: new Map(), turns, draft: null, open: false, waiting: Math.max(0, state.waiting - 1), lastReply }, out }
    }
  }
}

// The note for a process that ended without being asked to.
export function exitNote(code: number | null, error: string | null): string {
  const why = error !== null ? `could not run (${error})` : `stopped${code === null ? "" : ` (exit code ${code})`}`
  return `Its process ${why}. A message resumes its session.`
}

// Splits a stream into lines; a line longer than maxLength is skipped whole.
export function createLineSplitter(maxLength: number): (chunk: string) => string[] {
  let pending = ""
  let skipping = false
  return (chunk) => {
    const lines: string[] = []
    let rest = chunk
    for (let at = rest.indexOf("\n"); at !== -1; at = rest.indexOf("\n")) {
      const part = rest.slice(0, at)
      rest = rest.slice(at + 1)
      if (!skipping && pending.length + part.length <= maxLength) lines.push((pending + part).replace(/\r$/, ""))
      pending = ""
      skipping = false
    }
    if (skipping) return lines
    if (pending.length + rest.length > maxLength) {
      pending = ""
      skipping = true
    } else pending += rest
    return lines
  }
}
