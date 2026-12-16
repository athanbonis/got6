// A stand-in for `codex [-c key=value ...] app-server`, for tests only. Node built-ins only; it never calls any model.
// Speaks the documented protocol (https://learn.chatgpt.com/docs/app-server): JSON-RPC over stdio, one object per line,
// no "jsonrpc" field. Each turn's text picks a canned turn:
//   "ask <command>"  asks item/commandExecution/requestApproval, then runs or skips the command by the answer
//   "edit <file>"    asks item/fileChange/requestApproval for that file
//   "helper"         spawns a sub-agent (collabAgentToolCall) that finishes within the turn
//   "subact"         a sub-agent as 0.178.0 reports it (subAgentActivity started, then completed), twice each as item/started and item/completed
//   "subact fail"    the same, but the sub-agent's own thread ends failed and no "completed" is sent
//   "subact hold"    started; the turn ends first and "completed" follows 3 s later
//   "sub <what>"     starts a sub-agent as 0.178.0 reports it (subAgentActivity) and plays, from the sub-agent's thread: edit, ask, perm
//                    or mcp (a request, its answer reported), command, foreign or own (an item nobody asked about)
//   "tool"           runs a command without asking, with output
//   "update <words>" says "Checking <words>." before a command (800 ms), then replies <words>
//   "mcp <server> <tool>"  asks mcpServer/elicitation/request for that tool call (as 0.178.0 does), then reports the answer
//   "mcprun <server> <tool> [ro|noask]"  an MCP tool call item with its ask first; "ro" marks the tool readOnlyHint, "noask" runs it with no ask (a gap)
//   "mcpbad <what>"        asks an elicitation that is not an mcp_tool_call approval ("kind"), has a form it should not ("field"), or another mode ("mode")
//   "call <tool> <json>"   really calls that tool on Got6's MCP server (the url and token Codex was given) and reports the answer as
//                          "result: <text>" (or "error: ..."). It gives up after FAKE_CODEX_TOOL_MS milliseconds (default: the
//                          tool_timeout_sec it was given), sending a cancel first when FAKE_CODEX_CANCEL=1, else just dropping the connection.
//   "env"                  reports the value of GOT6_MCP_TOKEN in its own environment
//   "crash"          exits with code 3
//   "unauth"         fails the turn with an unauthorized error
// FAKE_CODEX_NOAUTH=1 refuses thread/start as not signed in. FAKE_CODEX_GONE=1 refuses thread/resume as a missing thread.
// FAKE_CODEX_LOOSE and FAKE_CODEX_WIDE make the thread report a looser sandbox.
//   "perm"           asks item/permissions/requestApproval, then reports the answer
//   "params"         reports the thread's start or resume params as JSON
// experimentalFeature/list lists shell_tool (and view_image) as on unless a --disable flag turned it off. FAKE_CODEX_SHELL=on lists
// shell_tool as on whatever the flags, missing leaves it out, error refuses the call and silent never answers.
// A turn/start or turn/steer also logs "input: <its input as JSON>".
// Every method it gets is logged to the file in FAKE_CODEX_LOG, when set.
//   "search <query>" runs a hosted web search: a webSearch item (its query only known when it is done), then "searched"
//   "open <url>"     opens a page with the hosted web search
// A process started with no Got6 MCP server and web_search="indexed" is a search run: any text it gets is searched for. It writes
// what it was given (arguments, folder, GOT6_* names, thread params and the text) as JSON to FAKE_CODEX_SEARCH_LOG, and
// FAKE_CODEX_SEARCH picks how it goes: "command", "patch", "mcp" or "ask" (it tries one), "none" (answers without searching),
// "hang" (never ends), "crash", "fail", "nofiles" (thread/start doesn't say which instruction files it reads; FAKE_CODEX_SOURCES, a JSON list, is what it says else), "server" (an MCP
// server still on), "noservers" (the list is refused), "loose" (may write).
//   "hold [ms]"      keeps the turn open until a steer says "go" (or "fail", "interrupt") or the time (default 60 s) is up, then
//                    replies "held: <what was steered>". turn/steer is refused when the turn is not the active one, and for a
//                    message starting "nosteer"; "late" and "latefail" end the turn first and answer the steer after it; "crash" exits unanswered.
//                    A steer "search <query>" runs a hosted web search in the open turn.
//                    Each steer's text is also logged to FAKE_CODEX_LOG as "steer: <text>".
//   "long <n,n,...>" is a "hold" that first reports the thread's context as each n tokens, 40 ms apart (last.totalTokens, in a
//                    window of FAKE_CODEX_WINDOW, default 10000). An entry "compact" is a context compaction (a contextCompaction item
//                    started and completed); one may follow it with the smaller size. A steer "go" ends it; each steer is logged.
//                    With FAKE_CODEX_LIMIT_ON_STEER=1 the first steer of the process is accepted and the turn then fails on the usage limit.
//   anything else    replies "echo: <text>" with token usage and rate limits
// Its -c arguments are reported back in the first reply as "config: ..." when the text is "config".
// FAKE_CODEX_SERVERS (JSON) is the owner's mcp_servers in config/read; FAKE_CODEX_ON names one more feature listed as on.
// config/read gives FAKE_CODEX_OWNER_RULES as the owner's developer_instructions and OWN_* as their excluded variables; FAKE_CODEX_NO_CONFIG=1 refuses it.
// config/read also gives FAKE_CODEX_COMPACT_LIMIT as the owner's model_auto_compact_token_limit.
// The thread's developerInstructions are reported back as "instructions: ..." (or "none") when the text is "instructions".
// Accounts: CODEX_HOME is the account's folder. With FAKE_CODEX_HOMES=1 a thread exists only in the folder it was started in
// (a marker file under $CODEX_HOME/sessions), so a resume on another folder is "no rollout found". $CODEX_HOME/fake-config.json
// ({"mcp_servers": {...}}) is that folder's own config in config/read. The text "home" reports $CODEX_HOME ("none" when unset).
// `login status` (as `codex login status`: its answer on stderr) is "Logged in using ChatGPT" (exit 0) when $CODEX_HOME/fake-auth
// exists, else "Not logged in" (exit 1). `login` prints a localhost link, then the sign-in link, writes fake-auth after
// FAKE_CODEX_LOGIN_MS (default 50) and exits 0 (1 with FAKE_CODEX_LOGIN_FAIL=1). It never opens a browser or any network.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { createInterface } from "node:readline"

const args = process.argv.slice(2)
const HOME = process.env.CODEX_HOME
if (args[0] === "login") {
  const authFile = HOME ? path.join(HOME, "fake-auth") : null
  if (args[1] === "status") {
    const signedIn = authFile !== null && existsSync(authFile)
    process.stderr.write(signedIn ? "Logged in using ChatGPT\n" : "Not logged in\n")
    process.exit(signedIn ? 0 : 1)
  }
  process.stdout.write("Starting local login server on http://localhost:1455.\nIf your browser did not open, navigate to this URL to authenticate:\n\nhttps://auth.openai.com/oauth/authorize?client_id=fake&state=abc\n\n")
  // Top-level await: the rest of the file never runs for a login (it ends in the timer).
  await new Promise(() => {
    setTimeout(() => {
      if (process.env.FAKE_CODEX_LOGIN_FAIL === "1") process.exit(1)
      if (authFile !== null) writeFileSync(authFile, "x")
      process.exit(0)
    }, Number(process.env.FAKE_CODEX_LOGIN_MS ?? 50))
  })
}

const config = []
for (let at = 0; at < args.length; at++) if (args[at] === "-c") config.push(args[++at])
const disabled = []
for (let at = 0; at < args.indexOf("app-server"); at++) if (args[at] === "--disable") disabled.push(args[++at])
if (!args.includes("app-server")) process.exit(2)

// The MCP servers config/read reports: the folder's own (fake-config.json) when it has one, else FAKE_CODEX_SERVERS.
const ownServers = () => {
  const file = HOME ? path.join(HOME, "fake-config.json") : null
  if (file !== null && existsSync(file)) return JSON.parse(readFileSync(file, "utf8")).mcp_servers
  return process.env.FAKE_CODEX_SERVERS ? JSON.parse(process.env.FAKE_CODEX_SERVERS) : null
}

const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`)
const notify = (method, params) => send({ method, params })
const searchRun = config.includes('web_search="indexed"') && !config.some((entry) => entry.startsWith("mcp_servers.got6."))
const searchCase = searchRun ? process.env.FAKE_CODEX_SEARCH : undefined
let threadId = null
let limitHit = false
// The developerInstructions the thread was started or resumed with; null when none.
let developerInstructions = null
let startParams = null
// The thread's own config overrides, reported with the -c ones.
let threadConfig = []
let turnNumber = 0
let nextRequest = 1000
// The running "hold" turn, when there is one.
let active = null
const waiting = new Map()

const request = (method, params) =>
  new Promise((resolve) => {
    const id = nextRequest++
    waiting.set(id, resolve)
    send({ method, id, params })
  })

const item = (turnId, value) => {
  notify("item/started", { item: value, threadId, turnId, startedAtMs: Date.now() })
}
const done = (turnId, value) => {
  notify("item/completed", { item: value, threadId, turnId, completedAtMs: Date.now() })
}

const usage = (turnId, tokens = 1200) =>
  notify("thread/tokenUsage/updated", {
    threadId,
    turnId,
    tokenUsage: {
      total: { totalTokens: tokens, inputTokens: tokens - 200, cachedInputTokens: 800, outputTokens: 200, reasoningOutputTokens: 50 },
      last: { totalTokens: tokens, inputTokens: tokens - 200, cachedInputTokens: 800, outputTokens: 200, reasoningOutputTokens: 50 },
      modelContextWindow: Number(process.env.FAKE_CODEX_WINDOW ?? 10000),
    },
  })

const limits = () =>
  notify("account/rateLimits/updated", {
    rateLimits: { limitId: "codex", primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1900000000 }, secondary: { usedPercent: 7, windowDurationMins: 10080, resetsAt: 1900500000 } },
  })

// The thread's effective sandbox and approval policy, as asked; FAKE_CODEX_LOOSE=1 reports full access instead.
const SANDBOX_TYPES = { "read-only": "readOnly", "workspace-write": "workspaceWrite" }
// FAKE_CODEX_WIDE=1 reports a thread that may write.
const settings = (params) =>
  process.env.FAKE_CODEX_LOOSE === "1"
    ? { sandbox: { type: "dangerFullAccess" }, approvalPolicy: "never" }
    : {
        // FAKE_CODEX_REVIEWER overrides what the thread says about who reviews approvals ("none" leaves it out).
        ...(process.env.FAKE_CODEX_REVIEWER === "none" ? {} : { approvalsReviewer: process.env.FAKE_CODEX_REVIEWER ?? params.approvalsReviewer ?? "auto_review" }),
        sandbox: {
          type: process.env.FAKE_CODEX_WIDE === "1" ? "workspaceWrite" : (SANDBOX_TYPES[params.sandbox] ?? "workspaceWrite"),
          networkAccess: false,
        },
        approvalPolicy: params.approvalPolicy ?? "on-request",
        cwd: params.cwd ?? process.cwd(),
      }

const reply = (turnId, text) => done(turnId, { type: "agentMessage", id: `msg-${turnId}`, text, phase: "final_answer" })

const webSearch = (turnId, query, action) => {
  const id = `ws-${turnId}`
  item(turnId, { type: "webSearch", id, query: "", action: null })
  done(turnId, { type: "webSearch", id, query, action, results: [{ title: "Example page", url: "https://example.com/a", snippet: "A page.", domain: "example.com" }] })
}

async function runSearch(turnId, text) {
  if (process.env.FAKE_CODEX_SEARCH_LOG) appendFileSync(process.env.FAKE_CODEX_SEARCH_LOG, `${JSON.stringify({ args, cwd: process.cwd(), pid: process.pid, files: readdirSync(process.cwd()), got6: Object.keys(process.env).filter((name) => name.startsWith("GOT6_")), home: HOME ?? null, params: startParams, text })}\n`)
  if (searchCase === "crash") process.exit(3)
  if (searchCase === "hang") return
  if (searchCase === "fail") return notify("turn/completed", { threadId, turn: { id: turnId, items: [], status: "failed", error: { message: "no luck" }, durationMs: 1 } })
  if (searchCase === "command") return item(turnId, { type: "commandExecution", id: "c1", command: "ls", status: "inProgress" })
  if (searchCase === "patch") return item(turnId, { type: "fileChange", id: "p1", changes: [], status: "inProgress" })
  if (searchCase === "mcp") return item(turnId, { type: "mcpToolCall", id: "m1", server: "mine", tool: "x", status: "inProgress" })
  if (searchCase === "ask") return void request("item/commandExecution/requestApproval", { threadId, turnId, itemId: "c1", command: "ls" })
  if (searchCase !== "none") webSearch(turnId, text, { type: "search", query: text, queries: [text] })
  reply(turnId, process.env.FAKE_CODEX_SEARCH_ANSWER ?? `found: ${text}`)
  notify("turn/completed", { threadId, turn: { id: turnId, items: [], status: "completed", error: null, durationMs: 5 } })
}

async function runTurn(turnId, text) {
  if (searchRun) return runSearch(turnId, text)
  if (text === "crash") process.exit(3)
  if (text === "unauth") {
    notify("error", { threadId, turnId, willRetry: false, error: { message: "401", codexErrorInfo: "unauthorized" } })
    return notify("turn/completed", { threadId, turn: { id: turnId, items: [], status: "failed", error: { message: "401", codexErrorInfo: "unauthorized" }, durationMs: 1 } })
  }
  if (text === "config") {
    reply(turnId, `config: ${[...config, ...threadConfig].join(" | ")}`)
  } else if (text === "instructions") {
    reply(turnId, `instructions: ${developerInstructions ?? "none"}`)
  } else if (text === "home") {
    reply(turnId, `home: ${HOME ?? "none"}`)
  } else if (text === "env") {
    reply(turnId, `token: ${process.env.GOT6_MCP_TOKEN ?? "none"}`)
  } else if (text.startsWith("call ")) {
    reply(turnId, await callTool(text))
  } else if (text.startsWith("mcprun ")) {
    const [, server, tool, flag] = text.split(" ")
    const call = { type: "mcpToolCall", id: `mcp-${turnId}`, server, tool, status: "inProgress", arguments: { a: 1 } }
    item(turnId, call)
    let ran = true
    if (flag !== "noask") {
      const meta = { codex_approval_kind: "mcp_tool_call", tool_name: tool, tool_description: "A tool.", tool_params: { a: 1 }, tool_params_display: [], ...(flag === "ro" ? { tool_annotations: { readOnlyHint: true } } : {}) }
      const answer = await request("mcpServer/elicitation/request", { threadId, turnId, serverName: server, environmentId: null, mode: "form", message: "Allow the tool?", requestedSchema: { type: "object", properties: {} }, _meta: meta })
      ran = answer.action === "accept"
    }
    done(turnId, { ...call, status: ran ? "completed" : "declined", result: ran ? { content: [] } : null })
    reply(turnId, ran ? `ran ${server} ${tool}` : `skipped ${server} ${tool}`)
  } else if (text.startsWith("mcp ") || text.startsWith("mcpbad ")) {
    const [word, first, second] = text.split(" ")
    const meta = { codex_approval_kind: "mcp_tool_call", tool_name: second ?? first, tool_description: "A tool.", tool_params: { a: 1 }, tool_params_display: [], persist: ["session", "always"] }
    const base = { threadId, turnId, serverName: word === "mcp" ? first : "got6", environmentId: null, mode: "form", message: `Allow the tool?`, requestedSchema: { type: "object", properties: {} }, _meta: meta }
    if (word === "mcpbad" && first === "kind") base._meta = { ...meta, codex_approval_kind: "other" }
    if (word === "mcpbad" && first === "field") base.requestedSchema = { type: "object", properties: { name: { type: "string" } } }
    if (word === "mcpbad" && first === "mode") base.mode = "url"
    const answer = await request("mcpServer/elicitation/request", base)
    reply(turnId, `answer: ${JSON.stringify(answer)}`)
  } else if (text.startsWith("ask ")) {
    const command = text.slice(4)
    const id = `cmd-${turnId}`
    item(turnId, { type: "commandExecution", id, command, cwd: process.cwd(), status: "inProgress", commandActions: [] })
    const answer = await request("item/commandExecution/requestApproval", { threadId, turnId, itemId: id, startedAtMs: Date.now(), command, cwd: process.cwd(), reason: "needs network" })
    const ran = answer.decision === "accept"
    done(turnId, { type: "commandExecution", id, command, cwd: process.cwd(), status: ran ? "completed" : "declined", commandActions: [], aggregatedOutput: ran ? "ran" : null, exitCode: ran ? 0 : null })
    reply(turnId, ran ? `ran ${command}` : `skipped ${command}`)
  } else if (text.startsWith("edit ")) {
    const file = text.slice(5)
    const id = `patch-${turnId}`
    const change = { type: "fileChange", id, changes: [{ path: file, kind: { type: "update", move_path: null }, diff: "-a\n+b" }], status: "inProgress" }
    item(turnId, change)
    const answer = await request("item/fileChange/requestApproval", { threadId, turnId, itemId: id, startedAtMs: Date.now(), reason: null, grantRoot: null })
    done(turnId, { ...change, status: answer.decision === "accept" ? "completed" : "declined" })
    reply(turnId, answer.decision === "accept" ? `edited ${file}` : `left ${file}`)
  } else if (text === "perm") {
    const answer = await request("item/permissions/requestApproval", { threadId, turnId, itemId: `perm-${turnId}`, cwd: process.cwd(), reason: "more access", permissions: {} })
    reply(turnId, `answer: ${JSON.stringify(answer)}`)
  } else if (text === "params") {
    reply(turnId, `params: ${JSON.stringify(startParams)}`)
  } else if (text === "helper") {
    const call = { type: "collabAgentToolCall", id: `collab-${turnId}`, tool: "spawnAgent", status: "inProgress", senderThreadId: threadId, receiverThreadIds: [], prompt: "Check the tests", agentsStates: {} }
    item(turnId, call)
    done(turnId, { ...call, status: "completed", receiverThreadIds: ["sub-1"], agentsStates: { "sub-1": { status: "running", message: null } } })
    notify("item/completed", { item: { type: "agentMessage", id: "sub-msg", text: "helper text" }, threadId: "sub-1", turnId: "sub-turn", completedAtMs: Date.now() })
    const wait = { type: "collabAgentToolCall", id: `wait-${turnId}`, tool: "wait", status: "completed", senderThreadId: threadId, receiverThreadIds: ["sub-1"], agentsStates: { "sub-1": { status: "completed", message: "All green" } } }
    item(turnId, { ...wait, status: "inProgress" })
    done(turnId, wait)
    reply(turnId, "helper done")
  } else if (text.startsWith("search ")) {
    webSearch(turnId, text.slice(7), { type: "search", query: text.slice(7), queries: [text.slice(7)] })
    reply(turnId, "searched")
  } else if (text.startsWith("open ")) {
    webSearch(turnId, "", { type: "openPage", url: text.slice(5) })
    reply(turnId, "opened")
  } else if (text.startsWith("subact")) {
    const how = text.slice(7)
    const activity = (kind, extra = {}) => {
      const value = { type: "subAgentActivity", id: `${kind}-${turnId}`, kind, agentThreadId: `sub-act-${turnId}`, agentPath: "/root/checker", ...extra }
      notify("item/started", { threadId, turnId, item: value, startedAtMs: Date.now() })
      done(turnId, value)
    }
    activity("started", { model: "gpt-6-luna" })
    activity("started", { model: "gpt-6-luna" })
    if (how === "hold") {
      setTimeout(() => activity("completed"), 3000)
      reply(turnId, "sub-agent open")
    } else {
      if (how === "fail") notify("turn/completed", { threadId: `sub-act-${turnId}`, turn: { id: "sub-turn", items: [], status: "failed", error: { message: "boom" }, durationMs: 1 } })
      else activity("completed")
      reply(turnId, "sub-agent done")
    }
  } else if (text.startsWith("sub ")) {
    const what = text.slice(4)
    const sub = { threadId: "sub-1", turnId: "sub-turn" }
    const activity = (kind) => done(turnId, { type: "subAgentActivity", id: `${kind}-${turnId}`, kind, agentThreadId: "sub-1", agentPath: "/root/sub" })
    activity("started")
    const asks = {
      edit: ["item/fileChange/requestApproval", { itemId: "sub-item", startedAtMs: Date.now(), reason: null, grantRoot: null }],
      ask: ["item/commandExecution/requestApproval", { itemId: "sub-item", startedAtMs: Date.now(), command: "ls", cwd: process.cwd(), reason: null }],
      perm: ["item/permissions/requestApproval", { itemId: "sub-item", cwd: process.cwd(), reason: "more access", permissions: {} }],
      mcp: ["mcpServer/elicitation/request", { serverName: "github", mode: "form", message: "Allow?", requestedSchema: { type: "object", properties: {} }, _meta: { codex_approval_kind: "mcp_tool_call" } }],
    }
    const items = {
      command: { type: "commandExecution", id: "sub-item", command: "ls", cwd: process.cwd(), status: "inProgress", commandActions: [] },
      foreign: { type: "mcpToolCall", id: "sub-item", server: "github", tool: "create_issue", arguments: {}, status: "inProgress" },
      own: { type: "mcpToolCall", id: "sub-item", server: "got6", tool: "run_command", arguments: {}, status: "inProgress" },
    }
    let said = "done"
    if (asks[what]) said = JSON.stringify(await request(asks[what][0], { ...sub, ...asks[what][1] }))
    else notify("item/started", { item: items[what], ...sub, startedAtMs: Date.now() })
    activity("completed")
    reply(turnId, `sub: ${said}`)
  } else if (text === "hold" || text.startsWith("hold ")) {
    const ms = Number(text.slice(5)) || 60000
    const outcome = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve("completed"), ms)
      active = { turnId, steered: [], end: (status) => (clearTimeout(timer), resolve(status)) }
    })
    const steered = active.steered
    active = null
    reply(turnId, `held: ${steered.join(" | ")}`)
    if (outcome !== "completed") return notify("turn/completed", { threadId, turn: { id: turnId, items: [], status: outcome, error: outcome === "failed" ? { message: "boom" } : null, durationMs: 5 } })
  } else if (text.startsWith("long ")) {
    const sizes = text.slice(5).split(",")
    const outcome = new Promise((resolve) => {
      const timer = setTimeout(() => resolve("completed"), 60000)
      active = { turnId, steered: [], end: (status) => (clearTimeout(timer), resolve(status)) }
    })
    const mine = active
    for (const size of sizes) {
      await new Promise((resolve) => setTimeout(resolve, 40))
      if (size === "compact") {
        const marker = { type: "contextCompaction", id: `compact-${turnId}-${Date.now()}` }
        item(turnId, marker)
        done(turnId, marker)
      } else usage(turnId, Number(size))
    }
    const status = await outcome
    active = null
    if (status === "limit") return notify("turn/completed", { threadId, turn: { id: turnId, items: [], status: "failed", error: { message: "You hit your usage limit", codexErrorInfo: "usageLimitExceeded" }, durationMs: 5 } })
    reply(turnId, `held: ${mine.steered.join(" | ")}`)
    if (status !== "completed") return notify("turn/completed", { threadId, turn: { id: turnId, items: [], status, error: null, durationMs: 5 } })
  } else if (text.startsWith("update ")) {
    // A short text before a command (an update), the command, then the reply; the command waits so a test can look.
    const words = text.slice(7)
    done(turnId, { type: "agentMessage", id: `upd-${turnId}`, text: `Checking ${words}.`, phase: "commentary" })
    const run = { type: "commandExecution", id: `cmd-${turnId}`, command: "ls", cwd: process.cwd(), status: "inProgress", commandActions: [] }
    item(turnId, run)
    await new Promise((resolve) => setTimeout(resolve, 800))
    done(turnId, { ...run, status: "completed", aggregatedOutput: "a.txt\n", exitCode: 0 })
    reply(turnId, words)
  } else if (text === "tool") {
    const run = { type: "commandExecution", id: `cmd-${turnId}`, command: "ls", cwd: process.cwd(), status: "inProgress", commandActions: [] }
    item(turnId, run)
    done(turnId, { ...run, status: "completed", aggregatedOutput: "a.txt\n", exitCode: 0 })
    reply(turnId, "listed")
  } else {
    reply(turnId, `echo: ${text}`)
  }
  usage(turnId)
  limits()
  notify("turn/completed", { threadId, turn: { id: turnId, items: [], status: "completed", error: null, durationMs: 5 } })
}

// What the model would see: the text, then "[image name]" for each localImage (its file's name, either slash style).
const inputText = (input) => input.map((part) => (part.type === "localImage" ? ` [image ${part.path.split(/[\\/]/).pop()}]` : (part.text ?? ""))).join("")

const configValue = (key) => {
  const entry = [...config, ...threadConfig].find((candidate) => typeof candidate === "string" && candidate.startsWith(`${key}=`))
  return entry === undefined ? undefined : JSON.parse(entry.slice(key.length + 1))
}

async function callTool(text) {
  const [, tool, ...rest] = text.split(" ")
  const url = configValue("mcp_servers.got6.url")
  const seconds = Number(configValue("mcp_servers.got6.tool_timeout_sec") ?? 60)
  const limit = Number(process.env.FAKE_CODEX_TOOL_MS ?? seconds * 1000)
  const body = { jsonrpc: "2.0", id: 41, method: "tools/call", params: { name: tool, arguments: JSON.parse(rest.join(" ") || "{}") } }
  const headers = { "content-type": "application/json", authorization: `Bearer ${process.env.GOT6_MCP_TOKEN}` }
  const stop = new AbortController()
  const timer = setTimeout(async () => {
    if (process.env.FAKE_CODEX_CANCEL === "1") await fetch(url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 41 } }) }).catch(() => undefined)
    stop.abort()
  }, limit)
  try {
    const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: stop.signal })
    const answer = await response.json()
    if (answer.error) return `error: ${answer.error.message}`
    return `${answer.result.isError ? "error" : "result"}: ${answer.result.content.map((part) => part.text).join("")}`
  } catch {
    return "error: gave up"
  } finally {
    clearTimeout(timer)
  }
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
  if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, `${method}\n`)
  // The reviewer each request asked for, one line each, for a test.
  if (process.env.FAKE_CODEX_REVIEWERS && ["thread/start", "thread/resume", "turn/start"].includes(method)) appendFileSync(process.env.FAKE_CODEX_REVIEWERS, `${method} ${params?.approvalsReviewer ?? "none"}\n`)
  if (method === "initialize") return send({ id, result: { userAgent: "fake-codex/0" } })
  if (method === "initialized") return
  if (method === "account/rateLimits/read") {
    const codex = { limitId: "codex", primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1900000000 }, secondary: { usedPercent: 7, windowDurationMins: 10080, resetsAt: 1900500000 } }
    return send({ id, result: { rateLimits: codex, rateLimitsByLimitId: { codex } } })
  }
  if (method === "experimentalFeature/list") {
    const mode = process.env.FAKE_CODEX_SHELL
    if (mode === "silent") return
    if (mode === "error") return send({ id, error: { code: -32601, message: "unknown method" } })
    const feature = (name) => ({ name, stage: "stable", enabled: !disabled.includes(name) })
    const data = [feature("view_image"), feature("apply_patch_freeform")]
    if (process.env.FAKE_CODEX_ON) data.push({ name: process.env.FAKE_CODEX_ON, stage: "stable", enabled: true })
    if (mode !== "missing") data.push(mode === "on" ? { name: "shell_tool", stage: "stable", enabled: true } : feature("shell_tool"))
    return send({ id, result: { data, nextCursor: null } })
  }
  if (method === "config/read") {
    if (process.env.FAKE_CODEX_NO_CONFIG === "1") return send({ id, error: { code: -32600, message: "Invalid request: unknown variant `config/read`" } })
    return send({ id, result: { config: { ...(process.env.FAKE_CODEX_COMPACT_LIMIT ? { model_auto_compact_token_limit: Number(process.env.FAKE_CODEX_COMPACT_LIMIT) } : {}), developer_instructions: process.env.FAKE_CODEX_OWNER_RULES ?? null, shell_environment_policy: { exclude: ["OWN_*"] }, ...(ownServers() ? { mcp_servers: ownServers() } : {}) }, origins: {}, layers: null } })
  }
  // FAKE_CODEX_AUTH_FILE=1: signed in only when $CODEX_HOME/fake-auth exists (as `login status` above).
  if (method === "thread/start" && (process.env.FAKE_CODEX_NOAUTH === "1" || (process.env.FAKE_CODEX_AUTH_FILE === "1" && !(HOME && existsSync(path.join(HOME, "fake-auth")))))) {
    return send({ id, error: { code: -32000, message: "Not logged in", data: { codexErrorInfo: "unauthorized" } } })
  }
  if (method === "thread/start" || method === "thread/resume") startParams = params
  if (method === "thread/start" || method === "thread/resume") threadConfig = Object.entries(params.config ?? {}).map(([key, value]) => `thread ${key}=${JSON.stringify(value)}`)
  if (method === "thread/start" || method === "thread/resume") developerInstructions = typeof params.developerInstructions === "string" ? params.developerInstructions : null
  if (method === "thread/start") {
    threadId = `thr-${process.pid}`
    if (process.env.FAKE_CODEX_HOMES === "1" && HOME) {
      mkdirSync(path.join(HOME, "sessions"), { recursive: true })
      writeFileSync(path.join(HOME, "sessions", threadId), "x")
    }
    const sources = searchCase === "nofiles" ? {} : { instructionSources: JSON.parse(process.env.FAKE_CODEX_SOURCES ?? "[]") }
    send({ id, result: { thread: { id: threadId, ephemeral: params.ephemeral === true }, model: "gpt-fake", modelProvider: "openai", cwd: params.cwd, ...sources, ...settings(params), ...(searchCase === "loose" ? { sandbox: { type: "workspaceWrite" } } : {}) } })
    return notify("thread/started", { thread: { id: threadId } })
  }
  if (method === "thread/resume") {
    if (process.env.FAKE_CODEX_GONE === "1") return send({ id, error: { code: -32600, message: `no rollout found for thread id ${params.threadId}` } })
    if (process.env.FAKE_CODEX_HOMES === "1" && !(HOME && existsSync(path.join(HOME, "sessions", params.threadId)))) return send({ id, error: { code: -32600, message: `no rollout found for thread id ${params.threadId}` } })
    threadId = params.threadId
    return send({ id, result: { thread: { id: threadId }, model: "gpt-fake", modelProvider: "openai", ...settings(params) } })
  }
  if (method === "mcpServerStatus/list") {
    if (searchCase === "noservers") return send({ id, error: { code: -32601, message: "unknown method" } })
    const names = Object.keys(process.env.FAKE_CODEX_SERVERS ? JSON.parse(process.env.FAKE_CODEX_SERVERS) : {})
    const off = (name) => threadConfig.includes(`thread mcp_servers.${name}.enabled=false`) && searchCase !== "server"
    return send({ id, result: { data: names.map((name) => ({ name, runtimeStatus: off(name) ? "disabled" : "connected", tools: {} })), nextCursor: null } })
  }
  if (process.env.FAKE_CODEX_LOG && (method === "turn/start" || method === "turn/steer")) appendFileSync(process.env.FAKE_CODEX_LOG, `input: ${JSON.stringify(params.input)}\n`)
  if (method === "turn/start") {
    if (params.threadId !== threadId) return send({ id, error: { code: -32600, message: "unknown thread" } })
    const turnId = `turn-${++turnNumber}`
    send({ id, result: { turn: { id: turnId, items: [], status: "inProgress", error: null } } })
    notify("turn/started", { threadId, turn: { id: turnId } })
    void runTurn(turnId, inputText(params.input))
    return
  }
  if (method === "turn/steer") {
    const said = inputText(params.input)
    if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, `steer: ${said}\n`)
    if (params.threadId !== threadId || active === null || params.expectedTurnId !== active.turnId) return send({ id, error: { code: -32600, message: "expected turn id does not match the active turn" } })
    if (said.startsWith("nosteer")) return send({ id, error: { code: -32600, message: "this turn cannot be steered" } })
    if (said === "crash") process.exit(3)
    if (said !== "latefail") active.steered.push(said)
    const turnId = active.turnId
    if (said === "late" || said === "latefail") {
      active.end("completed")
      return void setTimeout(() => send(said === "late" ? { id, result: { turnId } } : { id, error: { code: -32600, message: "no active turn to steer" } }), 100)
    }
    send({ id, result: { turnId } })
    // The running turn itself searches, as it would for a message it was steered with.
    if (said.startsWith("search ")) webSearch(turnId, said.slice(7), { type: "search", query: said.slice(7), queries: [said.slice(7)] })
    if (process.env.FAKE_CODEX_LIMIT_ON_STEER && !limitHit) {
      limitHit = true
      return active.end("limit")
    }
    if (said === "go") active.end("completed")
    if (said === "fail") active.end("failed")
    if (said === "interrupt") active.end("interrupted")
    return
  }
  if (id !== undefined) send({ id, error: { code: -32601, message: "unknown method" } })
})
lines.on("close", () => process.exit(0))
