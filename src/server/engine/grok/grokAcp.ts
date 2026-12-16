import { randomBytes } from "node:crypto"
import { boundedText, type ActivityStep, type ToolCategory } from "../../../shared/activity.js"
import { isRecord } from "../../../shared/guards.js"
import type { HeadlessAgent, HeadlessEvent, HeadlessIo, HeadlessLaunch, HeadlessLine, HeadlessSession, HeadlessSessionStart } from "../headless.js"
import { findProgram } from "../../shell/programPath.js"

// xAI Grok CLI (beta, READ-ONLY, untested with the real CLI) through `grok agent stdio`: ACP, JSON-RPC 2.0 over stdio,
// one JSON object per line. Docs read 2026-12-05:
//   https://docs.grok.com/build/cli/headless-scripting (ACP: initialize, authenticate, session/new, session/prompt;
//     text arrives in session/update chunks; sign-in is `grok login` or XAI_API_KEY)
//   https://docs.grok.com/build/modes-and-commands (Ask mode: "File edits, deletes, and shell commands are refused";
//     MCP tools are not restricted)
//   https://docs.grok.com/build/cli/reference (subcommands and flags; no flag starts in a mode, so the mode is set in ACP)
// Why ACP and not `grok -p`: print mode is one process per message, and a run here keeps one process and feeds it lines.
// Everything beyond those pages (mode ids, session/load, update shapes) is the public ACP spec and is unconfirmed for Grok.
//
// Read-only, in layers; any layer failing ends the run before or at once after:
//  1. The mode must offer "ask" and take it (session/set_mode); otherwise it refuses to run.
//  2. Got6 offers no file writing and no terminal in clientCapabilities, and refuses fs/ and terminal/ requests.
//  3. Every permission request is rejected, never shown and never allowed. --always-approve is never passed.
//  4. A tool call whose kind is not read, search or think stops the run (an MCP tool is "other", and a web fetch, so they stop too).
// Not covered: a write the CLI itself does that it reports under an allowed kind. Unconfirmed.

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const MAX_ID = 200
const MAX_NAME = 200

export const GROK_SIGN_IN_NOTE = "Grok is not signed in. Run grok login in a terminal (or set XAI_API_KEY), then send again."
export const GROK_NO_ASK_NOTE = "Grok did not take its read-only Ask mode, so Got6 stopped it before sending anything. Got6 only runs Grok read-only."
export const GROK_WEB_STOPPED_NOTE = "Grok tried to read the web, so Got6 stopped it. Web reads are off for Grok: a URL could carry repo content out."
export const GROK_NO_RESUME_NOTE = "Grok cannot load the earlier session, so Got6 stopped it instead of starting a new one. Start a new agent to go on."
export const GROK_WRITE_STOPPED_NOTE = "Grok tried to use a tool that is not read-only, so Got6 stopped it. Got6 only runs Grok read-only."

export function grokArgs(resumeId: string | null, extra: readonly string[]): string[] {
  if (resumeId !== null && !SESSION_ID.test(resumeId)) throw new Error("Not a session id.")
  // The session is loaded in the protocol, not by an argument.
  return [...extra, "agent", "stdio"]
}

export function grokLaunch(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): HeadlessLaunch | null {
  const found = findProgram("grok", env, platform)
  return found.ok ? found.launch : null
}

// ACP ToolKind values a read-only run may use. Anything else, or no kind (ACP's default is "other"), stops it.
// "fetch" (web reads) is off by default: a URL could carry repo content out.
const READ_KINDS: ReadonlyMap<string, ToolCategory> = new Map([
  ["read", "read"],
  ["search", "search"],
  ["think", "other"],
])

function boundedId(value: unknown): string | null {
  return typeof value === "string" && value !== "" && value.length <= MAX_ID ? value : null
}

function stringOf(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null
}

// Text parts of ToolCallContent ({type:"content", content:{type:"text", text}}).
function contentText(content: unknown): string {
  if (!Array.isArray(content)) return ""
  return content.flatMap((part) => (isRecord(part) && isRecord(part.content) && typeof part.content.text === "string" ? [part.content.text] : [])).join("\n")
}

type Pending = "initialize" | "authenticate" | "session" | "mode" | "turn"

// A message waiting for its turn; id when Got6 wants to know it was taken in.
interface Waiting {
  text: string
  id: string | undefined
}

interface GrokRun {
  nextId: number
  pending: Map<number, Pending>
  sessionId: string | null
  askModeId: string | null
  loadSession: boolean
  authMethods: string[]
  ready: boolean
  // Ended or refused: every later line is ignored and nothing more is sent.
  stopped: boolean
  turnActive: boolean
  queue: Waiting[]
  text: string
  nonce: string
  turns: number
}

const EMPTY: HeadlessLine = { events: [], steps: [] }

// The mode named ask: by id first, then by name. Null when none.
export function askModeId(modes: unknown): string | null {
  if (!isRecord(modes) || !Array.isArray(modes.availableModes)) return null
  const entries = modes.availableModes.filter(isRecord)
  const byId = entries.find((mode) => typeof mode.id === "string" && /^ask$/i.test(mode.id))
  const byName = entries.find((mode) => typeof mode.name === "string" && /^ask$/i.test(mode.name))
  return boundedId((byId ?? byName)?.id) ?? null
}

// The id of the sign-in method to use: an API key only when the environment has one, else the cached login.
export function grokAuthMethod(offered: readonly string[], env: NodeJS.ProcessEnv = process.env): string | null {
  if ((env.XAI_API_KEY ?? "") !== "" && offered.includes("xai.api_key")) return "xai.api_key"
  return offered.includes("cached_token") ? "cached_token" : null
}

// A refused call as the chat names it, by its ACP kind: the title can be the whole command.
const DENIED_NAMES: Record<string, string> = { execute: "Command", edit: "File change", delete: "File change", move: "File change", fetch: "Web page" }

export function createGrokSession(start: HeadlessSessionStart, io: HeadlessIo): HeadlessSession {
  const run: GrokRun = { nextId: 1, pending: new Map(), sessionId: null, askModeId: null, loadSession: false, authMethods: [], ready: false, stopped: false, turnActive: false, queue: [], text: "", nonce: randomBytes(6).toString("hex"), turns: 0 }

  const write = (message: Record<string, unknown>): boolean => io.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`)
  const request = (method: string, params: Record<string, unknown>, kind: Pending): boolean => {
    const id = run.nextId++
    run.pending.set(id, kind)
    return write({ method, id, params })
  }

  // Ends the run with a note for the owner; what waits is dropped.
  const refuse = (note: string): HeadlessLine => {
    run.stopped = true
    run.queue = []
    io.stop(note)
    return EMPTY
  }

  const startTurn = ({ text, id }: Waiting): boolean => {
    if (run.sessionId === null) return false
    run.turnActive = true
    run.text = ""
    const sent = request("session/prompt", { sessionId: run.sessionId, prompt: [{ type: "text", text }] }, "turn")
    // The answer to session/prompt comes only when the turn ends, so the turn's start is when the message is taken in.
    if (sent && id !== undefined) io.emit({ events: [{ kind: "taken", ids: [id] }], steps: [] })
    return sent
  }

  const flush = (): void => {
    if (!run.ready || run.turnActive || run.stopped) return
    const next = run.queue.shift()
    if (next !== undefined) startTurn(next)
  }

  const errorOf = (message: Record<string, unknown>): string | null => (isRecord(message.error) ? (typeof message.error.message === "string" ? message.error.message : "refused") : null)

  const openSession = (): void => {
    const params = { cwd: start.cwd, mcpServers: [] }
    if (start.resumeId === null) request("session/new", params, "session")
    else if (run.loadSession) request("session/load", { sessionId: start.resumeId, ...params }, "session")
    else refuse(GROK_NO_RESUME_NOTE)
  }

  const onResponse = (id: number, message: Record<string, unknown>): HeadlessLine => {
    const kind = run.pending.get(id)
    if (kind === undefined) return EMPTY
    run.pending.delete(id)
    const error = errorOf(message)
    const result = isRecord(message.result) ? message.result : {}
    if (kind === "initialize") {
      if (error !== null) return refuse(`Grok did not start: ${error}`)
      run.loadSession = isRecord(result.agentCapabilities) && result.agentCapabilities.loadSession === true
      run.authMethods = Array.isArray(result.authMethods) ? result.authMethods.flatMap((method) => (isRecord(method) && typeof method.id === "string" ? [method.id] : [])) : []
      const method = grokAuthMethod(run.authMethods)
      if (method === null) return refuse(GROK_SIGN_IN_NOTE)
      request("authenticate", { methodId: method, _meta: { headless: true } }, "authenticate")
      return EMPTY
    }
    if (kind === "authenticate") {
      if (error !== null) return refuse(GROK_SIGN_IN_NOTE)
      openSession()
      return EMPTY
    }
    if (kind === "session") {
      const sessionId = start.resumeId ?? boundedId(result.sessionId)
      if (error !== null || sessionId === null || !SESSION_ID.test(sessionId)) return refuse(`Grok could not ${start.resumeId === null ? "start" : "load"} the session${error === null ? "." : `: ${error}`}`)
      const ask = askModeId(result.modes)
      if (ask === null) return refuse(GROK_NO_ASK_NOTE)
      run.sessionId = sessionId
      run.askModeId = ask
      request("session/set_mode", { sessionId, modeId: ask }, "mode")
      return EMPTY
    }
    if (kind === "mode") {
      if (error !== null || run.sessionId === null) return refuse(GROK_NO_ASK_NOTE)
      run.ready = true
      flush()
      return { events: [{ kind: "session", sessionId: run.sessionId, model: null }], steps: [] }
    }
    return turnDone(error, result)
  }

  const turnDone = (error: string | null, result: Record<string, unknown>): HeadlessLine => {
    run.turns++
    const ok = error === null && result.stopReason === "end_turn"
    const turnEnd: HeadlessEvent = {
      kind: "turnEnd",
      replyId: `${run.sessionId ?? "session"}:${run.turns}:${run.nonce}`,
      sessionId: run.sessionId,
      ok,
      text: ok && run.text.trim() ? run.text : null,
      denied: [],
      costUsd: null,
      contextWindows: {},
    }
    const steps: ActivityStep[] = [
      ...(error === null ? [] : [{ kind: "error" as const, text: boundedText(`Grok refused the message: ${error}`) }]),
      { kind: "usage", ok, costUsd: null, inputTokens: null, outputTokens: null, durationMs: null },
    ]
    run.turnActive = false
    run.text = ""
    flush()
    return { events: [turnEnd], steps }
  }

  // A tool call or its update. Stops the run for any kind that is not read-only.
  const toolUpdate = (update: Record<string, unknown>, isCall: boolean): HeadlessLine => {
    const id = boundedId(update.toolCallId)
    const kind = stringOf(update.kind)
    if (kind === "fetch") return refuse(GROK_WEB_STOPPED_NOTE)
    if ((isCall || kind !== null) && (kind === null || !READ_KINDS.has(kind))) return refuse(GROK_WRITE_STOPPED_NOTE)
    if (isCall) {
      const name = (stringOf(update.title) ?? "Tool").slice(0, MAX_NAME)
      return { events: [], steps: [{ kind: "tool", toolUseId: id, name, category: READ_KINDS.get(kind ?? "") ?? "other", input: "", helper: null }] }
    }
    if (id === null || (update.status !== "completed" && update.status !== "failed")) return EMPTY
    return { events: [], steps: [{ kind: "result", toolUseId: id, output: boundedText(contentText(update.content)), error: update.status === "failed", helper: null }] }
  }

  const onUpdate = (params: Record<string, unknown>): HeadlessLine => {
    const update = isRecord(params.update) ? params.update : null
    if (update === null) return EMPTY
    switch (update.sessionUpdate) {
      case "agent_message_chunk":
        // Outside a turn this is the replay of an earlier conversation (session/load), never a new reply.
        if (run.turnActive && isRecord(update.content) && update.content.type === "text" && typeof update.content.text === "string") run.text += update.content.text
        return EMPTY
      case "tool_call":
        return run.turnActive ? toolUpdate(update, true) : EMPTY
      case "tool_call_update":
        return run.turnActive ? toolUpdate(update, false) : EMPTY
      case "current_mode_update": {
        const mode = stringOf(update.currentModeId) ?? stringOf(update.modeId)
        return run.ready && mode !== run.askModeId ? refuse(GROK_NO_ASK_NOTE) : EMPTY
      }
      default:
        return EMPTY
    }
  }

  // Grok's own requests. A permission request is always rejected (never an Allow card); file writing and terminals are not offered.
  const onRequest = (id: string | number, method: string, params: Record<string, unknown>): void => {
    if (method !== "session/request_permission") {
      write({ id, error: { code: -32601, message: "Got6 runs Grok read-only and does not support this request." } })
      return
    }
    const options = Array.isArray(params.options) ? params.options.filter(isRecord) : []
    const reject = options.find((option) => option.kind === "reject_once") ?? options.find((option) => option.kind === "reject_always")
    const optionId = reject === undefined ? null : boundedId(reject.optionId)
    write({ id, result: { outcome: optionId === null ? { outcome: "cancelled" } : { outcome: "selected", optionId } } })
    const call = isRecord(params.toolCall) ? params.toolCall : {}
    io.emit({ events: [{ kind: "denied", toolUseId: boundedId(call.toolCallId) ?? String(id), toolName: DENIED_NAMES[stringOf(call.kind) ?? ""] ?? "a tool", by: "got6" }], steps: [] })
  }

  request(
    "initialize",
    { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "got6", title: "Got6", version: "1.0.0" } },
    "initialize",
  )

  return {
    send(text, id) {
      if (run.stopped) return false
      if (!run.ready || run.turnActive) {
        run.queue.push({ text, id })
        return true
      }
      return startTurn({ text, id })
    },
    readLine(raw) {
      if (run.stopped) return EMPTY
      let message: unknown
      try {
        message = JSON.parse(raw)
      } catch {
        return EMPTY
      }
      if (!isRecord(message)) return EMPTY
      const { id, method } = message
      const params = isRecord(message.params) ? message.params : {}
      if ((typeof id === "number" || typeof id === "string") && typeof method === "string") {
        onRequest(id, method, params)
        return EMPTY
      }
      if (typeof id === "number" && method === undefined) return onResponse(id, message)
      if (method === "session/update") return onUpdate(params)
      return EMPTY
    },
  }
}

// What Setup says of Grok, through the adapter. It only tells: the layers above enforce it, and a test keeps the two
// the same, so lifting the limit means changing both.
export const GROK_READ_ONLY = true

export const GROK_HEADLESS = {
  command: "grok",
  readOnly: GROK_READ_ONLY,
  launch: () => grokLaunch(),
  args: grokArgs,
  session: createGrokSession,
  reportsPickup: true,
} satisfies HeadlessAgent
