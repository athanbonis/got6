// A stand-in for `claude -p --input-format stream-json --output-format stream-json`, for tests only.
// Node built-ins only. It never calls any model: each user line picks a canned turn.
//   "ask <command>"  asks the MCP permission tool from --mcp-config about a Bash call, then reports the answer
//   "helper"         starts a foreground helper (subagent), which finishes within the turn
//   "update <words>" says "Checking <words>." before a tool call (800 ms), then replies <words>
//   "crash"          exits with code 3
//   "work <words>"   a turn with a tool call; a message that comes meanwhile is picked up into it (folded), and the turn
//                    replies with that message's "say" words. Each message's uuid is echoed as Claude Code does
//   "say <words>"    replies with the words of its first line; with --include-partial-messages it streams them first,
//                    a few characters every 100 ms, as stream_event lines (a helper's text in between, which must not count)
//   mode             replies "mode: <permission mode now>" (from --permission-mode, then set_permission_mode requests;
//                    FAKE_CLAUDE_KEEP_MODE=1 refuses those)
//   "blocked <command>" in auto mode, Auto mode blocks a Bash call: the PermissionDenied hook from --settings runs; if it
//                    says retry, the call is tried again (in auto mode it is blocked again; otherwise it goes to the prompt
//                    tool as "ask" does). A call that stays blocked is reported refused and denied, as Claude Code does
//   anything else    replies "echo: <text>" with usage, cost and a rate-limit warning
import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { createInterface } from "node:readline"

const args = process.argv.slice(2)
const flag = (name) => {
  const at = args.indexOf(name)
  return at === -1 ? null : args[at + 1]
}
const sessionId = flag("--resume") ?? `fake-${process.pid}`
const promptTool = flag("--permission-prompt-tool")
const configFile = flag("--mcp-config")
const partial = args.includes("--include-partial-messages")
const model = "claude-fake-1"
let mode = flag("--permission-mode") ?? "default"
let turn = 0

const emit = (value) => process.stdout.write(`${JSON.stringify(value)}\n`)
// Like Claude Code with a uuid on each message: the turn's first reply frame, the first one after it picks up another
// message, and its result name the messages it answers (user_message_uuid, user_message_uuids).
let answered = []
let echoNext = { stream: false, assistant: false }
const echo = () => (answered.length === 0 ? {} : { user_message_uuid: answered.at(-1), user_message_uuids: answered })
// Like Claude Code 2.1.348: each message with a uuid is reported as queued, started (taken in) and completed.
const lifecycle = (uuid, state) => uuid && emit({ type: "command_lifecycle", command_uuid: uuid, state, uuid: `c-${turn}-${state}`, session_id: sessionId })
function answer(uuid) {
  if (!uuid) return
  lifecycle(uuid, "started")
  answered = [...answered, uuid]
  echoNext = { stream: true, assistant: true }
}
function streamEvent(event, parent = null) {
  const echoed = parent === null && echoNext.stream ? echo() : {}
  if (parent === null) echoNext.stream = false
  emit({ type: "stream_event", uuid: `s-${turn}-${Math.random()}`, session_id: sessionId, parent_tool_use_id: parent, event, ...echoed })
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The API's stream events for one text message, a few characters at a time.
async function streamText(text) {
  streamEvent({ type: "message_start", message: { id: `msg-${turn}`, type: "message", role: "assistant", model, content: [], usage: { input_tokens: 100, output_tokens: 1 } } })
  streamEvent({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } })
  for (let at = 0; at < text.length; at += 6) {
    streamEvent({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: text.slice(at, at + 6) } })
    // A helper writing at the same time: its text is not the reply.
    if (at === 6) streamEvent({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "HELPER" } }, "agent-call-9")
    await pause(100)
  }
  streamEvent({ type: "content_block_stop", index: 0 })
  streamEvent({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 20 } })
  streamEvent({ type: "message_stop" })
}
function assistant(text, parent = null) {
  const echoed = parent === null && echoNext.assistant ? echo() : {}
  if (parent === null) echoNext = { stream: false, assistant: false }
  emit({ type: "assistant", uuid: `a-${turn}-${Math.random()}`, session_id: sessionId, parent_tool_use_id: parent, message: { role: "assistant", model, content: [{ type: "text", text }], usage: { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 20 } }, ...echoed })
}
function result(text) {
  emit({ type: "result", subtype: "success", uuid: `r-${process.pid}-${turn}`, session_id: sessionId, is_error: false, result: text, total_cost_usd: 0.01 * turn, usage: { input_tokens: 100, output_tokens: 20 }, modelUsage: { [model]: { inputTokens: 100, outputTokens: 20, contextWindow: 10000 } }, permission_denials: [], ...echo() })
  for (const uuid of answered) lifecycle(uuid, "completed")
  answered = []
}

// Like Claude Code: a Bash(prefix:*) rule from --allowedTools runs a matching command without asking.
const allowedPrefixes = (flag("--allowedTools") ?? "").split(",").flatMap((rule) => {
  const match = /^Bash\((.+):\*\)$/.exec(rule.trim())
  return match ? [match[1]] : []
})

async function askPermission(command) {
  if (allowedPrefixes.some((prefix) => command === prefix || command.startsWith(`${prefix} `))) return { behavior: "allow" }
  if (promptTool === null || configFile === null) return { behavior: "deny", message: "no permission tool" }
  // Like Claude Code, expand ${VAR} from the environment in the config file's text.
  const server = JSON.parse(readFileSync(configFile, "utf8").replace(/\$\{(\w+)\}/g, (_, name) => process.env[name] ?? "")).mcpServers.got6
  const post = async (body) => {
    const response = await fetch(server.url, { method: "POST", headers: { ...server.headers, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(body) })
    return response.status === 202 ? null : response.json()
  }
  await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-claude", version: "0" } } })
  await post({ jsonrpc: "2.0", method: "notifications/initialized" })
  const name = promptTool.split("__").at(-1)
  const answer = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: { tool_name: "Bash", input: { command }, tool_use_id: `tool-${turn}` } } })
  return JSON.parse(answer.result.content[0].text)
}

// The PermissionDenied hook command from the (merged) --settings, run as Claude Code runs a command hook.
function deniedHook(toolUseId, command) {
  const settings = args.flatMap((arg, at) => (args[at - 1] === "--settings" ? [JSON.parse(arg)] : []))
  const hook = settings.flatMap((one) => one.hooks?.PermissionDenied ?? []).flatMap((group) => group.hooks ?? [])[0]
  if (!hook) return Promise.resolve(false)
  return new Promise((resolve) => {
    const child = spawn(hook.command, { shell: true, stdio: ["pipe", "pipe", "ignore"] })
    let out = ""
    child.stdout.on("data", (chunk) => (out += chunk))
    child.on("close", () => {
      try {
        resolve(JSON.parse(out).hookSpecificOutput?.retry === true)
      } catch {
        resolve(false)
      }
    })
    child.stdin.end(JSON.stringify({ hook_event_name: "PermissionDenied", session_id: sessionId, tool_name: "Bash", tool_input: { command }, tool_use_id: toolUseId, reason: "Runs a command that deletes files." }))
  })
}

async function blockedTurn(command) {
  const blocked = (id) => {
    emit({ type: "assistant", uuid: `a-${turn}-${id}`, session_id: sessionId, parent_tool_use_id: null, message: { role: "assistant", model, content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } })
    emit({ type: "user", uuid: `u-${turn}-${id}`, session_id: sessionId, parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: "Permission for this action has been denied." }] }, tool_result_meta: [{ id, non_execution_kind: "automode-denied", refused_by: "auto_mode" }] })
  }
  const first = `tool-b${turn}`
  if (mode !== "auto") return askPermission(command)
  blocked(first)
  if (!(await deniedHook(first, command))) return { behavior: "deny", denied: [first] }
  // The mode change Got6 wrote comes in on stdin meanwhile.
  await pause(200)
  if (mode !== "auto") return { ...(await askPermission(command)), retried: [first] }
  const second = `tool-b${turn}-again`
  blocked(second)
  await deniedHook(second, command)
  return { behavior: "deny", denied: [first, second] }
}

async function handle(text, uuid) {
  turn += 1
  answer(uuid)
  if (text === "crash") process.exit(3)
  if (text === "mode") {
    assistant(`mode: ${mode}`)
    result(`mode: ${mode}`)
    return
  }
  if (text.startsWith("work ")) {
    // Works a while (a tool call); a message that came meanwhile is picked up into this turn, as Claude Code does
    // between tool calls, and the turn answers it from then on. No turn of its own follows for it.
    const words = text.slice(5).split("\n")[0]
    if (partial) await streamText(words)
    emit({ type: "assistant", uuid: `a-${turn}-tool`, session_id: sessionId, parent_tool_use_id: null, message: { role: "assistant", model, content: [{ type: "tool_use", id: `tool-w${turn}`, name: "Bash", input: { command: "true" } }] } })
    await pause(800)
    emit({ type: "user", uuid: `u-${turn}`, session_id: sessionId, parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `tool-w${turn}`, content: "ok" }] } })
    const picked = pending.shift()
    const said = picked ? picked.text.replace(/^say /, "").split("\n")[0] : words
    if (picked) answer(picked.uuid)
    if (partial) await streamText(said)
    assistant(said)
    result(said)
    return
  }
  if (text.startsWith("update ")) {
    // A short text before a tool call (an update), the call (800 ms), then the reply.
    const words = text.slice(7).split("\n")[0]
    assistant(`Checking ${words}.`)
    emit({ type: "assistant", uuid: `a-${turn}-tool`, session_id: sessionId, parent_tool_use_id: null, message: { role: "assistant", model, content: [{ type: "tool_use", id: `tool-u${turn}`, name: "Bash", input: { command: "true" } }] } })
    await pause(800)
    emit({ type: "user", uuid: `u-${turn}`, session_id: sessionId, parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `tool-u${turn}`, content: "ok" }] } })
    assistant(words)
    result(words)
    return
  }
  if (text.startsWith("blocked ")) {
    const command = text.slice(8)
    const outcome = await blockedTurn(command)
    const said = outcome.behavior === "allow" ? "Ran it." : "Not allowed."
    assistant(said)
    // Every blocked call is listed in permission_denials, the retried one too (assumed): Got6 leaves out one the owner allowed.
    const denials = [...(outcome.retried ?? []), ...(outcome.denied ?? [])].map((id) => ({ tool_name: "Bash", tool_use_id: id, tool_input: { command } }))
    emit({ type: "result", subtype: "success", uuid: `r-${process.pid}-${turn}`, session_id: sessionId, is_error: false, result: said, total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20 }, modelUsage: { [model]: { inputTokens: 100, outputTokens: 20, contextWindow: 10000 } }, permission_denials: denials, ...echo() })
    return
  }
  if (text.startsWith("ask ")) {
    const answer = await askPermission(text.slice(4))
    const said = answer.behavior === "allow" ? "Ran it." : `Not allowed: ${answer.message}`
    assistant(said)
    result(said)
    return
  }
  if (text === "helper") {
    emit({ type: "assistant", uuid: `a-${turn}`, session_id: sessionId, parent_tool_use_id: null, message: { role: "assistant", model, content: [{ type: "tool_use", id: "agent-call-1", name: "Agent", input: { description: "Check the beds" } }] } })
    emit({ type: "system", subtype: "task_started", task_id: "task-1", tool_use_id: "agent-call-1", description: "Check the beds", task_type: "local_agent", is_backgrounded: false, uuid: `t-${turn}`, session_id: sessionId })
    // Gives the test time to see the helper running before it finishes.
    await new Promise((resolve) => setTimeout(resolve, 300))
    assistant("Helper says hi.", "agent-call-1")
    emit({ type: "user", uuid: `u-${turn}`, session_id: sessionId, parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "agent-call-1", content: "beds fine" }] } })
    assistant("The helper checked the beds.")
    result("The helper checked the beds.")
    return
  }
  if (text.startsWith("say ")) {
    const words = text.slice(4).split("\n")[0]
    if (partial) await streamText(words)
    assistant(words)
    result(words)
    return
  }
  emit({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning" }, uuid: `rl-${turn}`, session_id: sessionId })
  if (partial) await streamText(`echo: ${text}`)
  assistant(`echo: ${text}`)
  result(`echo: ${text}`)
}

emit({ type: "system", subtype: "init", uuid: "init", session_id: sessionId, model, cwd: process.cwd(), tools: ["Bash"], mcp_servers: [], slash_commands: ["compact", "cost", "config", "btw", "review"] })
// Messages wait here in order; each starts its own turn unless a "work" turn picks it up.
const pending = []
let running = null
const runPending = async () => {
  for (let next = pending.shift(); next; next = pending.shift()) await handle(next.text, next.uuid)
}
const kick = () => {
  running ??= runPending().finally(() => {
    running = null
    if (pending.length > 0) kick()
  })
}
const lines = createInterface({ input: process.stdin })
lines.on("line", (line) => {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  if (message?.type === "control_request" && message.request?.subtype === "set_permission_mode") {
    // Answered at once, between turns or not, as claude -p does; the next message runs in the new mode.
    const request_id = message.request_id
    if (process.env.FAKE_CLAUDE_KEEP_MODE === "1") emit({ type: "control_response", response: { subtype: "error", request_id, error: "Cannot set permission mode" } })
    else {
      mode = message.request.mode
      emit({ type: "control_response", response: { subtype: "success", request_id, response: { mode } } })
    }
    return
  }
  const uuid = typeof message?.uuid === "string" ? message.uuid : null
  pending.push({ text: message?.message?.content?.[0]?.text ?? "", uuid })
  lifecycle(uuid, "queued")
  kick()
})
lines.on("close", async () => {
  while (running) await running
  process.exit(0)
})
