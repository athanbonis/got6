// A stand-in for `claude -p --input-format stream-json --output-format stream-json`, for tests only.
// Node built-ins only. It never calls any model: each user line picks a canned turn.
//   "ask <command>"  asks the MCP permission tool from --mcp-config about a Bash call, then reports the answer
//   "helper"         starts a foreground helper (subagent), which finishes within the turn
//   "crash"          exits with code 3
//   anything else    replies "echo: <text>" with usage, cost and a rate-limit warning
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
const model = "claude-fake-1"
let turn = 0

const emit = (value) => process.stdout.write(`${JSON.stringify(value)}\n`)
const assistant = (text, parent = null) =>
  emit({ type: "assistant", uuid: `a-${turn}-${Math.random()}`, session_id: sessionId, parent_tool_use_id: parent, message: { role: "assistant", model, content: [{ type: "text", text }], usage: { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 20 } } })
const result = (text) =>
  emit({ type: "result", subtype: "success", uuid: `r-${process.pid}-${turn}`, session_id: sessionId, is_error: false, result: text, total_cost_usd: 0.01 * turn, usage: { input_tokens: 100, output_tokens: 20 }, modelUsage: { [model]: { inputTokens: 100, outputTokens: 20, contextWindow: 10000 } }, permission_denials: [] })

async function askPermission(command) {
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

async function handle(text) {
  turn += 1
  if (text === "crash") process.exit(3)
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
  emit({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning" }, uuid: `rl-${turn}`, session_id: sessionId })
  assistant(`echo: ${text}`)
  result(`echo: ${text}`)
}

emit({ type: "system", subtype: "init", uuid: "init", session_id: sessionId, model, cwd: process.cwd(), tools: ["Bash"], mcp_servers: [], slash_commands: ["compact", "cost", "config", "btw", "review"] })
let queue = Promise.resolve()
const lines = createInterface({ input: process.stdin })
lines.on("line", (line) => {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  const text = message?.message?.content?.[0]?.text ?? ""
  queue = queue.then(() => handle(text))
})
lines.on("close", () => queue.then(() => process.exit(0)))
