// Claude Code PreCompact, PostCompact and SessionStart(compact) hook: a compaction becomes a safe handover. Got6 steers the
// summary to be the agent's notebook, saves it, and hands it back. Node built-ins only. Always exits 0: a slow or failing
// hook never stops a compaction.
import { writeSync } from "node:fs"
import { readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

const REQUEST_TIMEOUT_MS = 20_000
const DEADLINE_MS = 25_000
// Claude Code caps this text at 10 000 characters.
const MAX_TEXT_CHARS = 10_000
// Used when Got6 cannot answer: the same headings and limit as Got6's notebook ask.
const FALLBACK_INSTRUCTIONS =
  "Write the summary as a notebook so a fresh you can carry on, in markdown, under these headings: Goal, Decisions (with why), Open questions, Current state (what is done, what is next), Owner preferences, Links (PRs, tickets, docs, files). Aim for about 7000 characters (roughly 1000 words), with the most important first in each section. Over 8192 characters it is cut: Current state, Owner preferences and Links are kept, the other sections lose their end."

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
  if (!isRecord(info) || !Number.isInteger(info.port) || typeof info.hookToken !== "string") return null
  const response = await fetch(`http://127.0.0.1:${info.port}/api/hook/compact`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hook-token": info.hookToken },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (response.status !== 200) return null
  const reply = await response.json()
  return isRecord(reply) && typeof reply.text === "string" && reply.text.trim() && reply.text.length <= MAX_TEXT_CHARS ? reply.text : null
}

async function main() {
  // GOT6_PANE_ID: set on every run.
  const paneId = process.env.GOT6_PANE_ID
  if (!paneId) return null
  const input = JSON.parse(await readStdin())
  if (!isRecord(input)) return null
  const name = input.hook_event_name
  const event = name === "PreCompact" ? "precompact" : name === "PostCompact" ? "postcompact" : name === "SessionStart" ? "sessionstart" : null
  if (event === null) return null
  // A helper (subagent) compacting its own context: not the agent's handover, so no note and no notebook.
  if (typeof input.agent_id === "string" && input.agent_id !== "") return null
  const body = {
    event,
    paneId,
    sessionId: typeof input.session_id === "string" ? input.session_id : null,
    trigger: typeof input.trigger === "string" ? input.trigger : null,
    summary: typeof input.compact_summary === "string" ? input.compact_summary : null,
  }
  const text = await ask(body).catch(() => null)
  if (event === "precompact") return text ?? FALLBACK_INSTRUCTIONS
  if (event === "sessionstart" && text !== null) return JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } })
  return null
}

// One synchronous write, so the deadline cannot cut it short. PreCompact prints plain text, SessionStart prints JSON.
main().then((output) => {
  if (output) writeSync(1, output)
  quit()
}, quit)
