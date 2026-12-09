// A stand-in for `kimi acp`, for tests only. Node built-ins only; it never calls any model.
// Speaks Agent Client Protocol (https://agentclientprotocol.com): JSON-RPC 2.0 over stdio, one object per line.
// Each prompt's text picks a canned turn:
//   "ask <command>"  asks session/request_permission (execute), then runs or skips the command by the answer
//   "tool"           runs a tool call without asking
//   "crash"          exits with code 3
//   "cancel"         ends the turn with stopReason cancelled
//   anything else    replies "echo: <text>" in two chunks
// Switches: FAKE_KIMI_LOOSE=1 starts in a "yolo" mode (and refuses to switch), FAKE_KIMI_AUTH=1 answers authRequired,
// FAKE_KIMI_NOLOAD=1 reports no session loading. "session/load" replays one old message first.
import { createInterface } from "node:readline"

if (process.argv[2] !== "acp") process.exit(2)

const send = (value) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...value })}\n`)
const update = (sessionUpdate, rest) => send({ method: "session/update", params: { sessionId, update: { sessionUpdate, ...rest } } })
let sessionId = null
let mode = process.env.FAKE_KIMI_LOOSE === "1" ? "yolo" : "default"
let nextRequest = 1000
const waiting = new Map()

const request = (method, params) =>
  new Promise((resolve) => {
    const id = nextRequest++
    waiting.set(id, resolve)
    send({ id, method, params })
  })

const modes = () => ({ currentModeId: mode, availableModes: [{ id: "default", name: "Default" }, { id: "yolo", name: "Yolo" }] })
const authError = (id) => send({ id, error: { code: -32000, message: "Authentication required", data: { authMethods: [{ id: "login", name: "Login" }] } } })

async function runTurn(id, text) {
  if (text === "crash") process.exit(3)
  if (text === "cancel") return send({ id, result: { stopReason: "cancelled" } })
  if (text.startsWith("ask ")) {
    const command = text.slice(4)
    update("tool_call", { toolCallId: "call-1", title: `Run ${command}`, kind: "execute", status: "pending", rawInput: { command } })
    const answer = await request("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: "call-1", title: `Run ${command}`, kind: "execute", rawInput: { command } },
      options: [
        { optionId: "always", name: "Always allow", kind: "allow_always" },
        { optionId: "once", name: "Allow once", kind: "allow_once" },
        { optionId: "no", name: "Reject", kind: "reject_once" },
      ],
    })
    const ran = answer.outcome?.outcome === "selected" && answer.outcome.optionId === "once"
    update("tool_call_update", { toolCallId: "call-1", status: ran ? "completed" : "failed", content: [{ type: "content", content: { type: "text", text: ran ? "ran" : "declined" } }] })
    update("agent_message_chunk", { messageId: "m1", content: { type: "text", text: ran ? `ran ${command}` : `skipped ${command}` } })
  } else if (text === "tool") {
    update("tool_call", { toolCallId: "call-2", title: "List files", kind: "read", status: "in_progress", rawInput: { path: "." } })
    update("tool_call_update", { toolCallId: "call-2", status: "completed", content: [{ type: "content", content: { type: "text", text: "a.txt" } }] })
    update("agent_message_chunk", { messageId: "m1", content: { type: "text", text: "listed" } })
  } else {
    update("agent_message_chunk", { messageId: "m1", content: { type: "text", text: "echo: " } })
    update("agent_message_chunk", { messageId: "m1", content: { type: "text", text: text } })
  }
  send({ id, result: { stopReason: "end_turn" } })
}

const lines = createInterface({ input: process.stdin })
lines.on("line", (line) => {
  const message = JSON.parse(line)
  if (message.id !== undefined && message.method === undefined) {
    waiting.get(message.id)?.(message.result ?? {})
    waiting.delete(message.id)
    return
  }
  const { id, method, params } = message
  if (method === "initialize") return send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: process.env.FAKE_KIMI_NOLOAD !== "1" }, authMethods: [{ id: "login", name: "Login" }] } })
  if (method === "session/new") {
    if (process.env.FAKE_KIMI_AUTH === "1") return authError(id)
    sessionId = `kimi-${process.pid}`
    return send({ id, result: { sessionId, modes: modes() } })
  }
  if (method === "session/load") {
    if (process.env.FAKE_KIMI_AUTH === "1") return authError(id)
    sessionId = params.sessionId
    update("agent_message_chunk", { content: { type: "text", text: "old message" } })
    return send({ id, result: { modes: modes() } })
  }
  if (method === "session/set_mode") {
    if (process.env.FAKE_KIMI_LOOSE === "1") return send({ id, error: { code: -32602, message: "no" } })
    mode = params.modeId
    return send({ id, result: {} })
  }
  if (method === "session/prompt") {
    if (params.sessionId !== sessionId) return send({ id, error: { code: -32602, message: "unknown session" } })
    void runTurn(id, params.prompt.map((part) => part.text ?? "").join(""))
    return
  }
  if (id !== undefined) send({ id, error: { code: -32601, message: "unknown method" } })
})
lines.on("close", () => process.exit(0))
