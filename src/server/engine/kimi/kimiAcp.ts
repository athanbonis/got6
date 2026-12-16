import { randomBytes } from "node:crypto"
import { boundedText, type ActivityStep, type ToolCategory } from "../../../shared/activity.js"
import { isRecord } from "../../../shared/guards.js"
import type { HeadlessAgent, HeadlessEvent, HeadlessIo, HeadlessLaunch, HeadlessLine, HeadlessSession, HeadlessSessionStart, PermissionAsk } from "../headless.js"
import { findProgram } from "../../shell/programPath.js"

// Kimi Code CLI (Moonshot; beta, not tried on a real install) through `kimi acp`: Agent Client Protocol, JSON-RPC 2.0 over
// stdio, one JSON object per line. Docs read 2026-12-05:
//   ACP: https://agentclientprotocol.com/protocol/{overview,initialization,session-setup,session-modes,prompt-turn,tool-calls}
//   Kimi: https://www.kimi.com/code/docs/en/kimi-code-cli/reference/kimi-acp.html (methods, auth errors; nothing on modes,
//   permission options or credentials, so those are unconfirmed below).
//
// Flow: initialize → session/new {cwd, mcpServers: []} (or session/load, session/resume) → session/prompt per message.
// Got6 advertises no client capabilities (no fs, no terminal), so Kimi uses its own tools; Got6 never lends it its MCP tools.
// Got6 never calls `authenticate`: not signed in means a note telling the owner to run `kimi login`.

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const MAX_ID = 200
const MAX_NAME = 200
// The owner decides on what they see, so a request is shown whole; only a very long one is cut, and says so.
const MAX_DESCRIPTION = 8000
// JSON-RPC code Kimi's docs give for "authRequired" (kimi-acp.html); the same code is generic, so the message is read too.
const AUTH_REQUIRED = -32000
const PROTOCOL_VERSION = 1

export function kimiArgs(resumeId: string | null, extra: readonly string[]): string[] {
  if (resumeId !== null && !SESSION_ID.test(resumeId)) throw new Error("Not a session id.")
  // The session is resumed in the protocol, not by an argument. Extra start arguments are not used for Kimi.
  void extra
  return ["acp"]
}

// Integration start limits for Kimi: none is known safe, so every one is refused.
export function kimiIntegrationArgs(args: readonly string[]): string[] | null {
  return args.length === 0 ? [] : null
}

// The npm or pip install may be a .cmd shim on Windows; it runs through its script with Got6's Node, never a shell.
export function kimiLaunch(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): HeadlessLaunch | null {
  const found = findProgram("kimi", env, platform)
  return found.ok ? found.launch : null
}

// Session modes (ACP session-modes). Kimi's own mode ids are unconfirmed: only these ids are taken as asking before each tool
// call ("default" and "ask") or stricter ("plan"). Any other id (yolo, auto, accept edits, ...) is treated as looser.
const ASKING_MODES = ["default", "ask"]
const STRICTER_MODES = ["plan"]

// What a session/new, session/load or session/resume reply says about the mode, when it is looser than asking each time or
// missing; otherwise null. fix is the id of an asking mode Got6 may switch to first, when one is offered.
export function kimiModeProblem(reply: Record<string, unknown>): { problem: string; fix: string | null } | null {
  const modes = isRecord(reply.modes) ? reply.modes : null
  const current = modes !== null && typeof modes.currentModeId === "string" ? modes.currentModeId : null
  if (current === null) return { problem: "mode not confirmed", fix: null }
  if (ASKING_MODES.includes(current) || STRICTER_MODES.includes(current)) return null
  const offered = Array.isArray(modes?.availableModes) ? modes.availableModes.flatMap((mode) => (isRecord(mode) && typeof mode.id === "string" ? [mode.id] : [])) : []
  return { problem: `mode ${current.slice(0, MAX_NAME)} instead of asking before each tool call`, fix: ASKING_MODES.find((id) => offered.includes(id)) ?? null }
}

function boundedId(value: unknown): string | null {
  return typeof value === "string" && value !== "" && value.length <= MAX_ID ? value : null
}

function wholeText(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > MAX_DESCRIPTION ? `${trimmed.slice(0, MAX_DESCRIPTION)}\n[cut: ${trimmed.length} characters in all; Deny if unsure]` : trimmed
}

function json(value: unknown): string {
  return value === undefined || value === null ? "" : (JSON.stringify(value, null, 2) ?? "")
}

// ToolKind (ACP tool-calls) to a step category and the name the card shows.
const KINDS: Record<string, { name: string; category: ToolCategory }> = {
  read: { name: "Read", category: "read" },
  edit: { name: "File change", category: "edit" },
  delete: { name: "File delete", category: "edit" },
  move: { name: "File move", category: "edit" },
  search: { name: "Search", category: "search" },
  execute: { name: "Command", category: "command" },
  fetch: { name: "Web", category: "web" },
  think: { name: "Thinking", category: "other" },
  switch_mode: { name: "Mode change", category: "other" },
}

function kindOf(kind: unknown): { name: string; category: ToolCategory } {
  return (typeof kind === "string" && Object.hasOwn(KINDS, kind) ? KINDS[kind] : undefined) ?? { name: "Tool", category: "other" }
}

// ToolCallContent: {type:"content", content:{type:"text", text}} or {type:"diff", path, oldText, newText}.
function contentLines(content: unknown): string[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((part) => {
    if (!isRecord(part)) return []
    if (part.type === "diff" && typeof part.path === "string") return [`Change ${part.path}${typeof part.newText === "string" ? `:\n${part.newText}` : ""}`]
    if (part.type === "content" && isRecord(part.content) && part.content.type === "text" && typeof part.content.text === "string") return [part.content.text]
    return []
  })
}

function locationLines(locations: unknown): string[] {
  if (!Array.isArray(locations)) return []
  return locations.flatMap((place) => (isRecord(place) && typeof place.path === "string" ? [place.path] : []))
}

// A request for permission (session/request_permission): everything the card shows comes from the tool call. Null when the
// params are not a request; "none" when Kimi offers no one-time Allow, so there is nothing the card could grant.
export function permissionAsk(params: Record<string, unknown>): PermissionAsk | "none" | null {
  if (!Array.isArray(params.options) || !isRecord(params.toolCall)) return null
  if (!optionOf(params, "allow_once")) return "none"
  const call = params.toolCall
  const title = typeof call.title === "string" ? call.title.trim() : ""
  const where = locationLines(call.locations)
  const input = json(call.rawInput)
  const parts = [title, ...(where.length === 0 ? [] : [`Files: ${where.join(", ")}`]), ...contentLines(call.content), ...(input === "" ? [] : [input])].filter((part) => part !== "")
  return { toolName: kindOf(call.kind).name, description: wholeText(parts.join("\n\n")) }
}

function optionOf(params: Record<string, unknown>, kind: string): string | null {
  if (!Array.isArray(params.options)) return null
  for (const option of params.options) if (isRecord(option) && option.kind === kind && boundedId(option.optionId) !== null) return String(option.optionId)
  return null
}

// Allow picks the one-time allow only (never allow_always); Deny picks the one-time reject, else the request is cancelled.
export function permissionAnswer(params: Record<string, unknown>, allow: boolean): Record<string, unknown> {
  const picked = optionOf(params, allow ? "allow_once" : "reject_once")
  return { outcome: picked === null ? { outcome: "cancelled" } : { outcome: "selected", optionId: picked } }
}

export const NO_ALLOW_NOTE = "Kimi asked something Got6 can't show as an Allow, so it was declined without asking you."
export const SIGN_IN_NOTE = "Kimi is not signed in. Run kimi login in a terminal, then send again."

// What an error reply says; null when the reply is not an error.
function errorOf(message: Record<string, unknown>): { text: string; auth: boolean } | null {
  if (message.error === undefined) return null
  const error = isRecord(message.error) ? message.error : {}
  const text = typeof error.message === "string" && error.message !== "" ? error.message : "Kimi refused the request."
  return { text, auth: error.code === AUTH_REQUIRED && (/auth|log ?in|sign/i.test(text) || (isRecord(error.data) && error.data.authMethods !== undefined)) }
}

type Pending = "initialize" | "session" | "mode" | "prompt"

// A message waiting for its turn; id when Got6 wants to know it was taken in.
interface Waiting {
  text: string
  id: string | undefined
}

interface KimiRun {
  nextId: number
  pending: Map<number, Pending>
  sessionId: string | null
  ready: boolean
  broken: boolean
  turnActive: boolean
  // session/load replays the old conversation as updates; none of it is shown.
  replaying: boolean
  queue: Waiting[]
  // The reply being streamed: its chunks, and the message id they share (when Kimi gives one).
  chunks: string[]
  messageId: string | null
  lastText: string | null
  tools: Set<string>
  // The mode Got6 is switching to before it goes on, once.
  switching: boolean
  canLoad: boolean
  canResume: boolean
  contextWindow: number | null
  nonce: string
  turns: number
}

const EMPTY: HeadlessLine = { events: [], steps: [] }

export function createKimiSession(start: HeadlessSessionStart, io: HeadlessIo): HeadlessSession {
  const run: KimiRun = {
    nextId: 1,
    pending: new Map(),
    sessionId: null,
    ready: false,
    broken: false,
    turnActive: false,
    replaying: false,
    queue: [],
    chunks: [],
    messageId: null,
    lastText: null,
    tools: new Set(),
    switching: false,
    canLoad: false,
    canResume: false,
    contextWindow: null,
    nonce: randomBytes(6).toString("hex"),
    turns: 0,
  }
  // Each permission request is answered once, whatever happens to the card.
  const answered = new Set<string | number>()

  const send = (message: Record<string, unknown>): boolean => io.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`)
  const request = (method: string, params: Record<string, unknown>, kind: Pending): boolean => {
    const id = run.nextId++
    run.pending.set(id, kind)
    return send({ id, method, params })
  }

  const startTurn = ({ text, id }: Waiting): boolean => {
    if (run.sessionId === null) return false
    run.turnActive = true
    run.lastText = null
    run.chunks = []
    run.messageId = null
    const sent = request("session/prompt", { sessionId: run.sessionId, prompt: [{ type: "text", text }] }, "prompt")
    // The answer to session/prompt comes only when the turn ends, so the turn's start is when the message is taken in.
    if (sent && id !== undefined) io.emit({ events: [{ kind: "taken", ids: [id] }], steps: [] })
    return sent
  }

  // One message at a time: the next waits until the turn before it ends.
  const flush = (): void => {
    if (!run.ready || run.turnActive || run.broken) return
    const next = run.queue.shift()
    if (next !== undefined) startTurn(next)
  }

  const turnEnd = (ok: boolean, replyId: string | null): HeadlessEvent => ({
    kind: "turnEnd",
    replyId,
    sessionId: run.sessionId,
    ok,
    text: ok ? run.lastText : null,
    denied: [],
    costUsd: null,
    spentTokens: null,
    contextWindows: run.contextWindow === null ? {} : { kimi: run.contextWindow },
  })

  // A start that failed: the session cannot go on, so what waits is dropped and later messages are refused.
  const fail = (text: string): HeadlessLine => {
    run.broken = true
    run.queue = []
    return { events: [turnEnd(false, null)], steps: [{ kind: "error", text: boundedText(text) }] }
  }

  // The streamed chunks as one text event; sets the turn's last text.
  const takeText = (): HeadlessEvent[] => {
    const text = run.chunks.join("")
    run.chunks = []
    run.messageId = null
    if (text.trim() === "") return []
    run.lastText = text
    return [{ kind: "text", text }]
  }

  // Not signed in: the owner is told once to run kimi login; the run ends and the next message starts it again.
  const signedOut = (): HeadlessLine => {
    run.broken = true
    run.queue = []
    io.stop(SIGN_IN_NOTE)
    return { events: [turnEnd(false, null)], steps: [{ kind: "error", text: SIGN_IN_NOTE }] }
  }

  const stopLooser = (problem: string): void => {
    run.broken = true
    run.queue = []
    io.stop(`Kimi did not take Got6's safe mode (${problem}), so Got6 stopped it before sending anything. Check its mode, then send again.`)
  }

  const ready = (): HeadlessLine => {
    run.ready = true
    flush()
    const sessionId = run.sessionId
    return sessionId === null ? EMPTY : { events: [{ kind: "session", sessionId, model: null }], steps: [] }
  }

  const openSession = (): void => {
    const resumeId = start.resumeId
    const params = { cwd: start.cwd, mcpServers: [] }
    if (resumeId === null) {
      request("session/new", params, "session")
    } else if (run.canResume) {
      request("session/resume", { sessionId: resumeId, ...params }, "session")
    } else if (run.canLoad) {
      run.replaying = true
      request("session/load", { sessionId: resumeId, ...params }, "session")
    } else {
      io.emit({ events: [{ kind: "notice", text: "Kimi can't resume a session here, so this is a new one without the earlier conversation." }], steps: [] })
      request("session/new", params, "session")
    }
  }

  const onResponse = (id: number, message: Record<string, unknown>): HeadlessLine => {
    const kind = run.pending.get(id)
    if (kind === undefined) return EMPTY
    run.pending.delete(id)
    const error = errorOf(message)
    const result = isRecord(message.result) ? message.result : {}
    if (kind === "initialize") {
      if (error !== null) return fail(`Kimi did not start: ${error.text}`)
      const caps = isRecord(result.agentCapabilities) ? result.agentCapabilities : {}
      run.canLoad = caps.loadSession === true
      // session/resume is in Kimi's method list; its capability name (sessionCapabilities.resume) is unconfirmed.
      run.canResume = isRecord(caps.sessionCapabilities) && caps.sessionCapabilities.resume !== undefined && caps.sessionCapabilities.resume !== null
      openSession()
      return EMPTY
    }
    if (kind === "session") {
      run.replaying = false
      if (error?.auth === true) return signedOut()
      if (error !== null) return fail(`Kimi could not ${start.resumeId === null ? "start" : "resume"} the session: ${error.text}`)
      // session/new answers with the id; load and resume keep the one asked for.
      const id = start.resumeId ?? boundedId(result.sessionId)
      if (id === null || !SESSION_ID.test(id)) return fail("Kimi did not give a session id.")
      run.sessionId = id
      const problem = kimiModeProblem(result)
      if (problem === null) return ready()
      if (problem.fix === null || run.switching) {
        stopLooser(problem.problem)
        return EMPTY
      }
      run.switching = true
      request("session/set_mode", { sessionId: id, modeId: problem.fix }, "mode")
      return EMPTY
    }
    if (kind === "mode") {
      if (error !== null) {
        stopLooser(`could not switch: ${error.text}`)
        return EMPTY
      }
      return ready()
    }
    // session/prompt: its reply ends the turn.
    const events = takeText()
    run.turns++
    const reason = typeof result.stopReason === "string" ? result.stopReason : null
    const ok = error === null && reason === "end_turn"
    const steps: ActivityStep[] = []
    if (error?.auth === true) steps.push({ kind: "error", text: SIGN_IN_NOTE })
    else if (error !== null) steps.push({ kind: "error", text: boundedText(`Kimi refused the message: ${error.text}`) })
    else if (!ok) steps.push({ kind: "error", text: boundedText(`The turn ended early: ${reason ?? "no reason given"}.`) })
    events.push(turnEnd(ok, `${run.sessionId ?? "session"}:${run.turns}:${run.nonce}`))
    steps.push({ kind: "usage", ok, costUsd: null, inputTokens: null, outputTokens: null, durationMs: null })
    run.turnActive = false
    if (error?.auth === true) {
      signedOut()
      return { events, steps }
    }
    flush()
    return { events, steps }
  }

  const toolCall = (update: Record<string, unknown>): HeadlessLine => {
    const id = boundedId(update.toolCallId)
    const events = takeText()
    if (id === null || run.tools.has(id)) return { events, steps: [] }
    run.tools.add(id)
    const kind = kindOf(update.kind)
    const title = typeof update.title === "string" && update.title.trim() !== "" ? update.title.trim() : kind.name
    const input = json(update.rawInput)
    const name = (typeof update.name === "string" && update.name !== "" ? update.name : kind.name === "Tool" ? title : kind.name).slice(0, MAX_NAME)
    return { events, steps: [{ kind: "tool", toolUseId: id, name, category: kind.category, input: boundedText(input === "" ? title : input), helper: null }] }
  }

  const toolUpdate = (update: Record<string, unknown>): HeadlessLine => {
    const id = boundedId(update.toolCallId)
    if (id === null || (update.status !== "completed" && update.status !== "failed")) return EMPTY
    // Once only: a repeated final update is not a second result.
    if (!run.tools.has(id)) return EMPTY
    run.tools.delete(id)
    const output = contentLines(update.content).join("\n") || json(update.rawOutput)
    return { events: [], steps: [{ kind: "result", toolUseId: id, output: boundedText(output), error: update.status === "failed", helper: null }] }
  }

  const onUpdate = (params: Record<string, unknown>): HeadlessLine => {
    const update = isRecord(params.update) ? params.update : null
    if (update === null || run.replaying || run.sessionId === null || params.sessionId !== run.sessionId) return EMPTY
    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        const content = isRecord(update.content) ? update.content : null
        if (content === null || content.type !== "text" || typeof content.text !== "string") return EMPTY
        const messageId = boundedId(update.messageId)
        // A new message id starts a new message.
        const events = messageId !== null && run.messageId !== null && messageId !== run.messageId ? takeText() : []
        if (messageId !== null) run.messageId = messageId
        run.chunks.push(content.text)
        return { events, steps: [] }
      }
      case "tool_call":
        return toolCall(update)
      case "tool_call_update":
        return toolUpdate(update)
      case "current_mode_update": {
        // Kimi (or its user) switched mode mid-run: only an asking or stricter mode goes on.
        const mode = typeof update.currentModeId === "string" ? update.currentModeId : ""
        if (!ASKING_MODES.includes(mode) && !STRICTER_MODES.includes(mode)) stopLooser(`mode ${mode.slice(0, MAX_NAME) || "unknown"} instead of asking before each tool call`)
        return EMPTY
      }
      case "usage_update": {
        // Unconfirmed for Kimi: ACP's usage_update {used, size} (tokens in context, window size).
        const used = update.used
        const size = update.size
        if (typeof size === "number" && Number.isFinite(size) && size > 0) run.contextWindow = size
        if (typeof used !== "number" || !Number.isFinite(used) || used < 0) return EMPTY
        return { events: [{ kind: "context", inputTokens: used, outputTokens: 0 }], steps: [] }
      }
      default:
        return EMPTY
    }
  }

  const onRequest = (id: string | number, method: string, params: Record<string, unknown>): void => {
    if (method !== "session/request_permission") {
      send({ id, error: { code: -32601, message: "Got6 does not support this request." } })
      return
    }
    const ask = run.sessionId !== null && params.sessionId === run.sessionId ? permissionAsk(params) : null
    if (ask === null) {
      send({ id, error: { code: -32602, message: "Got6 does not know this request." } })
      return
    }
    if (ask === "none") {
      answered.add(id)
      send({ id, result: permissionAnswer(params, false) })
      io.emit({ events: [{ kind: "notice", text: NO_ALLOW_NOTE }], steps: [{ kind: "error", text: NO_ALLOW_NOTE }] })
      return
    }
    const toolUseId = isRecord(params.toolCall) ? (boundedId(params.toolCall.toolCallId) ?? String(id)) : String(id)
    void io.ask(ask).then((outcome) => {
      if (answered.has(id)) return
      answered.add(id)
      send({ id, result: permissionAnswer(params, outcome.allow) })
      if (!outcome.allow) io.emit({ events: [{ kind: "denied", toolUseId, toolName: ask.toolName, ...(outcome.by === undefined ? {} : { by: outcome.by }) }], steps: [] })
    })
  }

  // Opens the connection at once; messages wait until the session is there.
  request("initialize", { protocolVersion: PROTOCOL_VERSION, clientCapabilities: {}, clientInfo: { name: "got6", title: "Got6", version: "1.0.0" } }, "initialize")

  return {
    send(text, id) {
      if (run.broken) return false
      if (!run.ready || run.turnActive) {
        run.queue.push({ text, id })
        return true
      }
      return startTurn({ text, id })
    },
    readLine(raw) {
      let message: unknown
      try {
        message = JSON.parse(raw)
      } catch {
        return EMPTY
      }
      if (!isRecord(message)) return EMPTY
      const { id, method } = message
      const params = isRecord(message.params) ? message.params : {}
      const hasId = typeof id === "number" || typeof id === "string"
      if (hasId && typeof method === "string") {
        onRequest(id, method, params)
        return EMPTY
      }
      if (typeof id === "number" && method === undefined) return onResponse(id, message)
      if (method === "session/update") return onUpdate(params)
      return EMPTY
    },
  }
}

export const KIMI_HEADLESS = {
  command: "kimi",
  launch: () => kimiLaunch(),
  args: kimiArgs,
  session: createKimiSession,
  reportsPickup: true,
} satisfies HeadlessAgent
