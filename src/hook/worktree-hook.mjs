// Claude Code PostToolUse hook on EnterWorktree: Got6 sets up the agent's new worktree, and the agent waits for it.
// Node built-ins only. Anything that goes wrong adds nothing.
import { writeSync } from "node:fs"
import { readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// The setup command may take ten minutes; copies and extra worktrees come first.
const REQUEST_TIMEOUT_MS = 11 * 60_000
const DEADLINE_MS = REQUEST_TIMEOUT_MS + 5000
// Claude Code caps added context at 10 000 characters.
const MAX_CONTEXT_CHARS = 10_000

const quit = () => process.exit(0)
process.on("uncaughtException", quit)
process.on("unhandledRejection", quit)
setTimeout(quit, DEADLINE_MS)

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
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

async function main() {
  // GOT6_PANE_ID: set on every run.
  const paneId = process.env.GOT6_PANE_ID
  if (!paneId) return null
  const input = JSON.parse(await readStdin())
  // A failed call has its error text as tool_response.
  if (!isRecord(input) || input.tool_name !== "EnterWorktree" || typeof input.cwd !== "string" || typeof input.tool_response === "string") return null
  const server = await readServerInfo()
  if (!server) return null

  const response = await fetch(`http://127.0.0.1:${server.port}/api/hook/worktree`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hook-token": server.hookToken },
    body: JSON.stringify({ paneId, cwd: input.cwd }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (response.status !== 200) return null
  const reply = await response.json()
  if (!isRecord(reply) || typeof reply.context !== "string" || !reply.context.trim() || reply.context.length > MAX_CONTEXT_CHARS) return null
  return { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: reply.context } }
}

// One synchronous write, so the deadline cannot cut the JSON short.
main().then((output) => {
  if (output) writeSync(1, JSON.stringify(output))
  quit()
}, quit)
