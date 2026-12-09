// A stand-in for `grok agent stdio`, for tests only. Node built-ins only; it never calls any model.
// Speaks ACP (JSON-RPC 2.0 over stdio, one object per line) as https://docs.grok.com/build/cli/headless-scripting shows it.
// The mode list, tool_call kinds and request_permission shapes follow the public ACP spec; Grok's own are unconfirmed.
// Each prompt's text picks a canned turn:
//   "read"      a read tool call, then a reply
//   "edit"      an edit tool call (Got6 must stop the run)
//   "web"       a fetch tool call (Got6 must stop the run: web reads are off)
//   "perm"      asks session/request_permission, replies "answer: <optionId>"
//   "fs"        asks fs/write_text_file, replies "fs: <error code>"
//   "crash"     exits with code 3
//   "args"      replies with its command-line arguments
//   anything else replies "echo: <text>"
// Switches: FAKE_GROK_NOASK=1 offers no ask mode; FAKE_GROK_NOAUTH=1 refuses authenticate; FAKE_GROK_NOLOAD=1 has no session/load;
// FAKE_GROK_METHODS=a,b offers those auth method ids (default xai.api_key,cached_token).
import { createInterface } from "node:readline"

const args = process.argv.slice(2)
if (args[0] !== "agent" || args[1] !== "stdio") process.exit(2)

const send = (value) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...value })}\n`)
const notify = (method, params) => send({ method, params })
let sessionId = null
let mode = "agent"
let next = 1000
const waiting = new Map()
const request = (method, params) =>
  new Promise((resolve) => {
    const id = next++
    waiting.set(id, resolve)
    send({ method, id, params })
  })

const modes = () => ({ currentModeId: mode, availableModes: [{ id: "agent", name: "Agent" }, { id: "plan", name: "Plan" }, ...(process.env.FAKE_GROK_NOASK === "1" ? [] : [{ id: "ask", name: "Ask" }])] })
const chunk = (text) => notify("session/update", { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } })

async function prompt(id, text) {
  if (text === "crash") process.exit(3)
  if (text === "args") chunk(`args: ${args.join(" ")} mode: ${mode}`)
  else if (text === "read") {
    notify("session/update", { sessionId, update: { sessionUpdate: "tool_call", toolCallId: "t1", title: "Read a.ts", kind: "read", status: "pending" } })
    notify("session/update", { sessionId, update: { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", content: [{ type: "content", content: { type: "text", text: "file body" } }] } })
    chunk("read a.ts")
  } else if (text === "edit") {
    notify("session/update", { sessionId, update: { sessionUpdate: "tool_call", toolCallId: "t2", title: "Edit a.ts", kind: "edit", status: "pending" } })
    chunk("edited")
  } else if (text === "web") {
    notify("session/update", { sessionId, update: { sessionUpdate: "tool_call", toolCallId: "t4", title: "Fetch https://example.com/?q=secret", kind: "fetch", status: "pending" } })
    chunk("fetched")
  } else if (text === "perm") {
    const answer = await request("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: "t3", title: "Run npm test", kind: "execute" },
      options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }],
    })
    chunk(`answer: ${answer.result?.outcome?.optionId ?? answer.result?.outcome?.outcome}`)
  } else if (text === "fs") {
    const answer = await request("fs/write_text_file", { sessionId, path: "x.txt", content: "x" })
    chunk(`fs: ${answer.error?.code ?? "allowed"}`)
  } else chunk(`echo: ${text}`)
  send({ id, result: { stopReason: "end_turn" } })
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line)
  if (message.method === undefined) {
    waiting.get(message.id)?.(message)
    waiting.delete(message.id)
    return
  }
  const { id, method, params } = message
  if (method === "initialize") {
    const ids = (process.env.FAKE_GROK_METHODS ?? "xai.api_key,cached_token").split(",").filter(Boolean)
    send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: process.env.FAKE_GROK_NOLOAD !== "1" }, authMethods: ids.map((methodId) => ({ id: methodId, name: methodId })) } })
  } else if (method === "authenticate") {
    if (process.env.FAKE_GROK_NOAUTH === "1") send({ id, error: { code: -32000, message: "Authentication required" } })
    else send({ id, result: {} })
  } else if (method === "session/new") {
    sessionId = "grk-1"
    send({ id, result: { sessionId, modes: modes() } })
  } else if (method === "session/load") {
    sessionId = params.sessionId
    // A load replays the old conversation first; Got6 must not show it as a new reply.
    chunk("OLD REPLAY")
    send({ id, result: { modes: modes() } })
  } else if (method === "session/set_mode") {
    mode = params.modeId
    send({ id, result: {} })
  } else if (method === "session/prompt") {
    void prompt(id, params.prompt.map((part) => part.text ?? "").join(""))
  } else if (id !== undefined) send({ id, error: { code: -32601, message: "no" } })
})
