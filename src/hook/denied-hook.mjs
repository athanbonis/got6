// Claude Code PermissionDenied hook: Auto mode blocked a tool call. Got6 shows the owner an Allow / Deny card with the
// exact call and waits for the answer. Allow: Got6 lets that one call through and the hook asks Claude to retry it.
// Anything else (Deny, no answer, Got6 not running): no output, so the call stays blocked. Node built-ins only. Always
// exits 0.
import { writeSync } from "node:fs"
import { readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// Got6's card waits 10 minutes; the hook's own timeout (installHook.ts) is 11.
const REQUEST_TIMEOUT_MS = 10 * 60_000 + 30_000
const DEADLINE_MS = 10 * 60_000 + 45_000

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

async function ask(body) {
  const info = JSON.parse(await readFile(path.join(dataHome(), "server.json"), "utf8"))
  if (!isRecord(info) || !Number.isInteger(info.port) || typeof info.hookToken !== "string") return false
  const response = await fetch(`http://127.0.0.1:${info.port}/api/hook/denied`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hook-token": info.hookToken },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (response.status !== 200) return false
  const reply = await response.json()
  return isRecord(reply) && reply.retry === true
}

async function main() {
  // GOT6_PANE_ID: set on every run.
  const paneId = process.env.GOT6_PANE_ID
  if (!paneId) return false
  const input = JSON.parse(await readStdin())
  if (!isRecord(input) || input.hook_event_name !== "PermissionDenied" || typeof input.tool_name !== "string") return false
  const body = {
    paneId,
    toolName: input.tool_name,
    toolInput: isRecord(input.tool_input) ? input.tool_input : {},
    toolUseId: typeof input.tool_use_id === "string" ? input.tool_use_id : "",
    reason: typeof input.reason === "string" ? input.reason : "",
  }
  return ask(body).catch(() => false)
}

// One synchronous write, so the deadline cannot cut it short.
main().then((retry) => {
  if (retry === true) writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionDenied", retry: true } }))
  quit()
}, quit)
