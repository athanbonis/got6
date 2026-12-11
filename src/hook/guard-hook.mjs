// Claude Code PreToolUse hook: Got6 denies writes by an agent that has not entered its worktree yet, or (Spaces as folders
// beta) writes in its repos' main checkouts. Node built-ins only. When Got6 cannot answer the call is allowed, so Got6 being
// down never stops an agent; except for an agent in a plain space folder (GOT6_FOLDER_AGENT), whose calls into its repos'
// main checkouts (GOT6_GUARDED_DIRS) are then denied.
import { realpathSync, writeSync } from "node:fs"
import { readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const REQUEST_TIMEOUT_MS = 3000
const DEADLINE_MS = 3500
const MAX_REASON_CHARS = 2000
const UNREACHABLE = "Got6 is not reachable; try again."

// What to answer when Got6 gives none: null allows.
let fallback = null
const write = (output) => {
  if (output) writeSync(1, JSON.stringify(output))
}
const quit = () => {
  write(fallback)
  process.exit(0)
}
process.on("uncaughtException", quit)
process.on("unhandledRejection", quit)
setTimeout(quit, DEADLINE_MS)

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function deny(reason) {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason.slice(0, MAX_REASON_CHARS) } }
}

async function readStdin() {
  let raw = ""
  for await (const chunk of process.stdin) raw += chunk
  return raw
}

// GOT6_HOOK_HOME: set on every run. Otherwise the same rule as src/server/core/dataDir.ts.
function dataHome() {
  const chosen = (process.env.GOT6_HOOK_HOME || process.env.GOT6_HOME)?.trim()
  if (chosen) return chosen
  return path.join(os.homedir(), ".got6")
}

async function readServerInfo() {
  const home = dataHome()
  const info = JSON.parse(await readFile(path.join(home, "server.json"), "utf8"))
  if (!isRecord(info) || !Number.isInteger(info.port) || typeof info.hookToken !== "string") return null
  return info
}

// Longer than this, a path or command is sent as "oversized", which Got6 treats as a write: never dropped, never allowed unchecked.
const MAX_SENT_CHARS = 50_000

function edit(file) {
  if (typeof file !== "string") return null
  return file.length > MAX_SENT_CHARS ? { kind: "oversized", tool: "edit" } : { kind: "edit", path: file }
}

// Claude's tools as the guard's actions; file contents are never sent.
function actionOf(toolName, toolInput) {
  const input = isRecord(toolInput) ? toolInput : {}
  if (toolName === "Edit" || toolName === "Write" || toolName === "MultiEdit") return edit(input.file_path)
  if (toolName === "NotebookEdit") return edit(input.notebook_path)
  if (toolName === "Bash" || toolName === "PowerShell") {
    if (typeof input.command !== "string") return null
    if (input.command.length > MAX_SENT_CHARS) return { kind: "oversized", tool: "command" }
    return { kind: "command", shell: toolName === "Bash" ? "bash" : "powershell", command: input.command }
  }
  return null
}

const windows = process.platform === "win32"

// Git Bash writes C:\x as /c/x.
function native(file) {
  const drive = windows ? /^\/([A-Za-z])(\/|$)/.exec(file) : null
  return drive ? `${drive[1]}:\\${file.slice(3)}` : file
}

// The real path of a file that may not exist yet: its nearest existing folder resolved, the rest kept.
function realish(file) {
  const resolved = path.resolve(file)
  try {
    return realpathSync.native(resolved)
  } catch {
    const parent = path.dirname(resolved)
    return parent === resolved ? resolved : path.join(realish(parent), path.basename(resolved))
  }
}

function comparable(file) {
  const plain = file.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/$/, "")
  return windows ? plain.toLowerCase() : plain
}

function inside(file, dir) {
  const a = comparable(file)
  const b = comparable(dir)
  return a === b || a.startsWith(`${b}/`)
}

// Text forms of a folder as a command may name it: either slash, and on Windows Git Bash's /c/... too.
function forms(dir) {
  const plain = comparable(dir)
  const drive = /^([a-z]):\/(.*)$/i.exec(plain)
  return drive ? [plain, comparable(`/${drive[1]}/${drive[2]}`)] : [plain]
}

// Without Got6: a call in or into a guarded folder is denied; reading commands too, since they cannot be told apart here.
function offlineDecision(cwd, action) {
  if (process.env.GOT6_FOLDER_AGENT !== "1") return null
  let dirs
  try {
    dirs = JSON.parse(process.env.GOT6_GUARDED_DIRS ?? "[]")
  } catch {
    return action.kind === "other" ? null : deny(UNREACHABLE)
  }
  if (!Array.isArray(dirs)) return deny(UNREACHABLE)
  const given = dirs.filter((dir) => typeof dir === "string" && dir !== "").map(native)
  const guarded = given.map(realish)
  if (action.kind === "oversized") return deny(UNREACHABLE)
  const here = realish(native(cwd))
  if (action.kind === "edit") {
    const file = realish(path.resolve(here, native(action.path)))
    return guarded.some((dir) => inside(file, dir)) ? deny(UNREACHABLE) : null
  }
  if (guarded.some((dir) => inside(here, dir))) return deny(UNREACHABLE)
  const text = comparable(action.command)
  return [...given, ...guarded].some((dir) => forms(dir).some((form) => text.includes(form))) ? deny(UNREACHABLE) : null
}

async function main() {
  // GOT6_PANE_ID: set on every run.
  const paneId = process.env.GOT6_PANE_ID
  if (!paneId) return null
  const input = JSON.parse(await readStdin())
  if (!isRecord(input) || typeof input.cwd !== "string") return null
  const action = actionOf(input.tool_name, input.tool_input)
  if (action === null) return null
  fallback = offlineDecision(input.cwd, action)
  const server = await readServerInfo()
  if (!server) return fallback

  const response = await fetch(`http://127.0.0.1:${server.port}/api/hook/guard`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hook-token": server.hookToken },
    body: JSON.stringify({ paneId, cwd: input.cwd, action }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (response.status === 204) return null
  if (response.status !== 200) return fallback
  const reply = await response.json()
  if (!isRecord(reply) || typeof reply.deny !== "string" || !reply.deny.trim()) return fallback
  return deny(reply.deny)
}

// One synchronous write, so the deadline cannot cut the JSON short. A thrown error answers with the fallback.
main().then(
  (output) => {
    fallback = null
    write(output)
    process.exit(0)
  },
  quit,
)
