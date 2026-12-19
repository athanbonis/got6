// Claude Code hook for Got6's heavy-command queue: PreToolUse on Bash and PowerShell waits for a free slot when the command is
// a test run, build or install; PostToolUse and PostToolUseFailure give the slot back. Node built-ins only. When Got6 cannot
// answer, the command is allowed: Got6 being down never stops an agent.
import { writeSync } from "node:fs"
import { readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// Longer than Got6's own 20 minute wait, so Got6 refuses first and the agent sees its message.
const ACQUIRE_TIMEOUT_MS = 21 * 60_000
const RELEASE_TIMEOUT_MS = 3000
const DEADLINE_MS = ACQUIRE_TIMEOUT_MS + 20_000
const MAX_SENT_CHARS = 50_000
const MAX_REASON_CHARS = 2000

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

async function ask(body, timeoutMs) {
  const info = JSON.parse(await readFile(path.join(dataHome(), "server.json"), "utf8"))
  if (!isRecord(info) || !Number.isInteger(info.port) || typeof info.hookToken !== "string") return null
  const response = await fetch(`http://127.0.0.1:${info.port}/api/hook/queue`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hook-token": info.hookToken },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (response.status !== 200) return null
  const reply = await response.json()
  return isRecord(reply) && typeof reply.deny === "string" && reply.deny.trim() ? reply.deny : null
}

async function main() {
  // GOT6_PANE_ID: set on every run.
  const paneId = process.env.GOT6_PANE_ID
  if (!paneId) return null
  const input = JSON.parse(await readStdin())
  if (!isRecord(input) || (input.tool_name !== "Bash" && input.tool_name !== "PowerShell")) return null
  // Without a call id the slot could not be matched to its release.
  const callId = input.tool_use_id
  if (typeof callId !== "string" || callId === "") return null
  if (input.hook_event_name === "PostToolUse" || input.hook_event_name === "PostToolUseFailure") {
    await ask({ event: "release", paneId, callId }, RELEASE_TIMEOUT_MS)
    return null
  }
  if (input.hook_event_name !== "PreToolUse") return null
  const command = isRecord(input.tool_input) ? input.tool_input.command : null
  // Too long to judge: it runs unqueued.
  if (typeof command !== "string" || command.length > MAX_SENT_CHARS) return null
  const reason = await ask({ event: "acquire", paneId, callId, command, runInBackground: input.tool_input.run_in_background === true, shell: input.tool_name === "Bash" ? "bash" : "powershell" }, ACQUIRE_TIMEOUT_MS)
  if (reason === null) return null
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason.slice(0, MAX_REASON_CHARS) } }
}

// One synchronous write, so the deadline cannot cut the JSON short. A thrown error allows the command.
main().then(
  (output) => {
    if (output) writeSync(1, JSON.stringify(output))
    process.exit(0)
  },
  quit,
)
