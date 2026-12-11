import { randomUUID } from "node:crypto"
import { boundedText, type ActivityStep, type ToolCategory } from "../../../shared/activity.js"
import { isRecord } from "../../../shared/guards.js"
import type { PermissionMode } from "../../../shared/permissionMode.js"
import { AGY, agyLaunch } from "./antigravityProgram.js"
import type { HeadlessAgent, HeadlessEvent, HeadlessLine } from "../../headless.js"
import { helperName } from "../../helperName.js"

// Google Antigravity CLI (`agy`) run headless; beta, built from the docs and untested with the real CLI.
// Headless and stream-json: https://antigravity.google/docs/cli/headless
// Flags: https://antigravity.google/docs/cli/reference   Modes: https://antigravity.google/docs/cli/modes
// One process takes many user lines on stdin (one `result` per turn); -p is not passed, since its prompt is dropped there.
// Approvals can't be given headless: such a call is soft-denied, the run goes on and stderr names the tool.
// Control requests end the session (exit 2), so none are ever sent. --dangerously-skip-permissions is never used.
// No MCP: https://antigravity.google/docs/mcp only reads servers from the user's or the workspace's mcp_config.json.

export const AGY_HEADLESS_ARGS: readonly string[] = ["--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands"]

const CONVERSATION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export function agyHeadlessArgs(resumeId: string | null, extra: readonly string[]): string[] {
  if (resumeId !== null && !CONVERSATION_ID.test(resumeId)) throw new Error("Not a conversation id.")
  return [...AGY_HEADLESS_ARGS, ...(resumeId === null ? [] : ["--conversation", resumeId]), ...extra]
}

// Ask pins default: since v1.5.7 agy starts in auto where it can unless a mode is pinned. A CLI that refuses
// "default" exits with an error, so it fails closed. Auto needs the terminal sandbox (on Windows 11 24H2 with the
// August 2026 update); where that is missing agy warns and runs in default.
const AGY_MODES: Record<PermissionMode, string> = { ask: "default", edits: "accept-edits", auto: "auto" }

export function agyModeArgs(mode: PermissionMode): string[] {
  return ["--mode", AGY_MODES[mode]]
}

// Plan mode investigates with read-only tools; the sandbox also contains its commands. Not a hard read-only switch.
export function agyReadOnlyArgs(): string[] {
  return ["--mode", "plan", "--sandbox"]
}

export function agyAddDirArgs(folders: readonly string[]): string[] {
  return folders.flatMap((folder) => ["--add-dir", folder])
}

// --mode once: plan wins over any other, else the last one given, else default (never agy's own auto). --sandbox once.
export function agyMergeArgs(args: readonly string[]): string[] {
  const modes: string[] = []
  const rest: string[] = []
  let sandbox = false
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? ""
    if (arg === "--mode" && args[index + 1] !== undefined) {
      modes.push(args[index + 1] ?? "")
      index++
    } else if (arg === "--sandbox") sandbox = true
    else rest.push(arg)
  }
  const mode = modes.includes("plan") ? "plan" : (modes.at(-1) ?? "default")
  return ["--mode", mode, ...(sandbox ? ["--sandbox"] : []), ...rest]
}

export function agyUserLine(text: string): string {
  return `${JSON.stringify({ event: "user", message: { content: text } })}\n`
}

const MAX_ID = 200
const MAX_TOOL_NAME = 200

function boundedId(value: unknown): string | null {
  return typeof value === "string" && value !== "" && value.length <= MAX_ID ? value : null
}

function conversationOf(value: unknown): string | null {
  return typeof value === "string" && CONVERSATION_ID.test(value) ? value : null
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null
}

// By the tool's name: the docs show run_command; the rest is a guess from common words, for the log only.
export function agyToolCategory(name: string): ToolCategory {
  const lower = name.toLowerCase()
  if (/subagent|agent/.test(lower)) return "helper"
  if (/command|shell|terminal/.test(lower)) return "command"
  if (/write|edit|replace|create|delete|move/.test(lower)) return "edit"
  if (/grep|search|find|list|glob/.test(lower)) return /web/.test(lower) ? "web" : "search"
  if (/url|web|browser|fetch/.test(lower)) return "web"
  if (/view|read|open/.test(lower)) return "read"
  return "other"
}

// Usage in a multi-turn run is cumulative; the last totals per conversation give each turn's own. Bounded, oldest out.
const MAX_CONVERSATIONS = 200
const totals = new Map<string, { input: number; output: number; seconds: number; cacheRead: number }>()

function turnUsage(conversation: string | null, usage: Record<string, unknown>, seconds: number | null): { input: number | null; output: number | null; seconds: number | null; cacheRead: number | null } {
  const now = { input: count(usage.input_tokens), output: count(usage.output_tokens), seconds, cacheRead: count(usage.cache_read_tokens) }
  if (conversation === null) return now
  const before = totals.get(conversation)
  totals.delete(conversation)
  totals.set(conversation, { input: now.input ?? 0, output: now.output ?? 0, seconds: now.seconds ?? 0, cacheRead: now.cacheRead ?? 0 })
  for (const oldest of totals.keys()) {
    if (totals.size <= MAX_CONVERSATIONS) break
    totals.delete(oldest)
  }
  // A new process counts from zero again: totals that went down are the turn's own.
  const less = (value: number | null, last: number | undefined): number | null => (value === null || last === undefined || value < last ? value : value - last)
  return { input: less(now.input, before?.input), output: less(now.output, before?.output), seconds: less(now.seconds, before?.seconds), cacheRead: less(now.cacheRead, before?.cacheRead) }
}

function errorText(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null
  if (isRecord(value) && typeof value.message === "string") return value.message.trim() || null
  return null
}

function resultLine(result: Record<string, unknown>): HeadlessLine {
  const conversation = conversationOf(result.conversation_id)
  const ok = result.status === "SUCCESS"
  const usage = isRecord(result.usage) ? result.usage : {}
  const own = turnUsage(conversation, usage, count(result.duration_seconds))
  const error = ok ? null : errorText(result.error)
  const turnEnd: HeadlessEvent = {
    kind: "turnEnd",
    // Each result is read once; its own id keeps a resumed run's replies apart from earlier ones.
    replyId: `agy-${randomUUID()}`,
    sessionId: conversation,
    ok,
    text: typeof result.response === "string" ? result.response : null,
    denied: [],
    costUsd: null,
    contextWindows: {},
  }
  const steps: ActivityStep[] = [
    ...(error === null ? [] : [{ kind: "error" as const, text: boundedText(error) }]),
    { kind: "usage", ok, costUsd: null, inputTokens: own.input, outputTokens: own.output, durationMs: own.seconds === null ? null : Math.round(own.seconds * 1000), ...(own.cacheRead === null ? {} : { cacheReadTokens: own.cacheRead }) },
  ]
  return { events: [turnEnd], steps }
}

function contextEvent(usage: unknown): HeadlessEvent[] {
  if (!isRecord(usage)) return []
  const input = count(usage.input_tokens)
  if (input === null) return []
  return [{ kind: "context", inputTokens: input + (count(usage.cache_read_tokens) ?? 0), outputTokens: count(usage.output_tokens) ?? 0 }]
}

function helperEvents(info: unknown, stepId: string): { events: HeadlessEvent[]; steps: ActivityStep[] } {
  if (!isRecord(info) || !Array.isArray(info.subagents)) return { events: [], steps: [] }
  const events: HeadlessEvent[] = []
  const steps: ActivityStep[] = []
  for (const agent of info.subagents) {
    if (!isRecord(agent)) continue
    const helperId = boundedId(agent.conversation_id)
    if (helperId === null) continue
    const name = helperName(agent.role, helperName(agent.type_name, "")) || "sub-agent"
    const type = helperName(agent.type_name, "")
    events.push({ kind: "helperStart", helperId, toolUseId: stepId, name, background: false, ...(type ? { type } : {}) })
    steps.push({ kind: "helper", helperId, name, running: true, summary: "" })
  }
  return { events, steps }
}

// Tool steps are logged once, when DONE, with their input and output together.
function stepLine(update: Record<string, unknown>): HeadlessLine {
  const conversation = conversationOf(update.conversation_id) ?? "run"
  const index = count(update.step_index)
  const stepId = index === null ? null : `${conversation}:${index}`
  const events = contextEvent(update.usage)
  const steps: ActivityStep[] = []
  if (stepId !== null) {
    const helpers = helperEvents(update.subagent_info, stepId)
    events.push(...helpers.events)
    steps.push(...helpers.steps)
  }
  if (update.step_type !== "tool" || update.state !== "DONE") return { events, steps }
  const info = isRecord(update.tool_info) ? update.tool_info : {}
  const rawName = stringOrNull(info.name) ?? stringOrNull(update.tool_name)
  if (rawName === null) return { events, steps }
  const name = rawName.slice(0, MAX_TOOL_NAME)
  const input = info.parameters === undefined ? "" : boundedText(JSON.stringify(info.parameters, null, 2) ?? "")
  const error = errorText(isRecord(info.error) ? info.error : null)
  const output = typeof info.output === "string" ? info.output : info.output === undefined ? "" : (JSON.stringify(info.output, null, 2) ?? "")
  steps.push({ kind: "tool", toolUseId: stepId, name, category: agyToolCategory(name), input, helper: null })
  steps.push({ kind: "result", toolUseId: stepId, output: boundedText(error ?? output), error: error !== null, helper: null })
  // A helper's step is done once its call's step is.
  if (stepId !== null) events.push({ kind: "toolResults", toolUseIds: [stepId] })
  return { events, steps }
}

// One stdout line: an `event` field names it and its payload sits under the same key. Unknown or malformed gives nothing.
export function readAgyLine(raw: string): HeadlessLine {
  let line: unknown
  try {
    line = JSON.parse(raw)
  } catch {
    return { events: [], steps: [] }
  }
  if (!isRecord(line) || typeof line.event !== "string") return { events: [], steps: [] }
  const payload = line[line.event]
  if (line.event === "init") {
    const init = isRecord(payload) ? payload : {}
    const conversation = conversationOf(line.conversation_id) ?? conversationOf(init.conversation_id)
    return { events: conversation === null ? [] : [{ kind: "session", sessionId: conversation, model: stringOrNull(init.model) }], steps: [] }
  }
  if (!isRecord(payload)) return { events: [], steps: [] }
  if (line.event === "step_update") return stepLine(payload)
  if (line.event === "result") return resultLine(payload)
  return { events: [], steps: [] }
}

export function parseAgyLine(raw: string): HeadlessEvent[] {
  return readAgyLine(raw).events
}

export const AGY_SIGN_IN_NOTE = "Antigravity is not signed in. Run agy once in a terminal to sign in, then send again."

// Ask pins --mode default, which the reference does not list. A CLI that refuses it exits at start (safe); this says why.
// Spaces have no plan mode, so the way out is Edits or Auto.
export const AGY_ASK_REFUSED_NOTE = "Antigravity refused the Ask mode; pick Edits or Auto for this space."

// A flag error naming the mode value "default". Auto's own fallback warning ("continues in default mode") is not one.
function refusesDefaultMode(line: string): boolean {
  return /\bmode\b/i.test(line) && /\bdefault\b/i.test(line) && !/\bcontinu|\bfall(?:s|ing)? back/i.test(line) && /\b(invalid|unknown|unsupported|unrecognized|not (a )?valid|not allowed|must be one of)\b/i.test(line)
}

// A tool-like name in a stderr notice: quoted, or after the word "tool".
function deniedToolName(line: string): string {
  const quoted = /[`"']([A-Za-z][A-Za-z0-9_.:-]{0,79})[`"']/.exec(line)?.[1]
  const named = /\btool:?\s+([A-Za-z][A-Za-z0-9_.:-]{0,79})/i.exec(line)?.[1]
  return quoted ?? named ?? "a tool"
}

let deniedCount = 0

// stderr notices. The docs give no wording, only that a soft-denied call's notice names the tool and that a run
// without saved sign-in fails with "authentication required"; both are matched loosely. Anything else is ignored.
export function parseAgyErrorLine(raw: string): HeadlessEvent[] {
  const line = raw.trim()
  if (line === "") return []
  if (/authentication required/i.test(line)) return [{ kind: "notice", text: AGY_SIGN_IN_NOTE }]
  if (refusesDefaultMode(line)) return [{ kind: "notice", text: AGY_ASK_REFUSED_NOTE }]
  if (/\b(soft[- ]?denied|denied|requires? approval|needs? approval|approval required|not approved)\b/i.test(line)) {
    deniedCount = (deniedCount + 1) % 1_000_000
    return [{ kind: "denied", toolUseId: `agy-denied-${deniedCount}`, toolName: deniedToolName(line) }]
  }
  return []
}

export const AGY_EFFORTS = ["low", "medium", "high", "xhigh", "max"]

export const AGY_HEADLESS: HeadlessAgent = {
  // Found on PATH or in its install folder at each start; plain "agy" (which then fails to start) when neither has it.
  get command() {
    return agyLaunch()?.file ?? AGY
  },
  args: (resumeId, extra) => [...(agyLaunch()?.prefix ?? []), ...agyHeadlessArgs(resumeId, extra)],
  modeArgs: agyModeArgs,
  readOnlyArgs: agyReadOnlyArgs,
  dirArgs: agyAddDirArgs,
  mergeArgs: agyMergeArgs,
  userLine: agyUserLine,
  parseLine: parseAgyLine,
  readLine: readAgyLine,
  parseErrorLine: parseAgyErrorLine,
}
