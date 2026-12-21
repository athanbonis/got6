import { randomBytes } from "node:crypto"
import os from "node:os"
import path from "node:path"
import { redactKeyShapes } from "../../core/keyShapes.js"
import { boundedText, type ActivityStep, type ToolCategory } from "../../../shared/activity.js"
import { isRecord } from "../../../shared/guards.js"
import type { PermissionMode } from "../../../shared/permissionMode.js"
import { CODEX_AUTH_STATUS, CODEX_LOGIN, codexAccountEnv, codexAccountFolderLabel, codexAccountNote } from "./codexAccounts.js"
import { codexHome, codexLimitReached, codexLimits } from "./codexPlanUsage.js"
import type { HeadlessAgent, HeadlessEvent, HeadlessIo, HeadlessLaunch, HeadlessLine, HeadlessSession, HeadlessSessionStart, PermissionAsk } from "../headless.js"
import { helperName } from "../helperName.js"
import { LEAD_LIST_FILES_TOOL, LEAD_READ_FILE_TOOL, LEAD_SEARCH_FILES_TOOL, PERMISSION_MCP_SERVER } from "../toolNames.js"
import { findProgram } from "../../shell/programPath.js"
import { codexFolders } from "./codexInstall.js"
import { codexInput, firstMissing, pictureGoneNote } from "./codexImages.js"
import { mayTakeOwnSteer, mayTakeSteer } from "./codexSteer.js"
import { codexCompactAt, compactLimitOf, isCompactionItem } from "./codexCompaction.js"
import { CODEX_FEATURE_CHECK_MS, CODEX_LEAD_UNCONFIRMED_NOTE, codexLeadGuidance, CODEX_LEAD_UNASKED_NOTE, CODEX_LEAD_SERVERS_NOTE, codexHeldLeadArgs, leadItemProblem, leadWebSearchMode, leadVerdict, shellCheck } from "./codexLead.js"
import { CODEX_LEAD_RESUME_NOTE, leadFallbackNote, CODEX_LEAD_REVIEWER_NOTE, callRule, createCallLedger, leadServers, reviewerConfirmed, type LeadServers } from "./codexLeadMcp.js"
import { codexSearchArgs, createCodexSearch } from "./codexSearchRun.js"
import { codexWebSearch, webSearchStep } from "./codexWebSearch.js"
import { codexWritableRoots, prepareCodexRefs } from "./codexRoots.js"

// OpenAI Codex (tried with the real CLI, 0.179.0) through `codex app-server`: JSON-RPC 2.0 over stdio, one JSON object per
// line, sent without the "jsonrpc" field as the docs show. Marked experimental by OpenAI.
// Docs: https://learn.chatgpt.com/docs/app-server. Method names: codex-rs/app-server-protocol/src/protocol/common.rs; shapes:
// codex-rs/app-server-protocol/src/protocol/v2/{thread,turn,item,account,permissions}.rs in github.com/openai/codex (read 2026-11-29).
//
// Flow: initialize → initialized → thread/start {cwd} or thread/resume {threadId} → turn/start {threadId, input} per message.
// Settings go as root `-c key=value` config overrides before the subcommand (TOML values), which app-server loads
// (codex-rs/cli/src/main.rs passes root_config_overrides to it). Never danger-full-access, never a bypass flag.

interface Tally {
  input: number
  cached: number
  output: number
}

const THREAD_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const MAX_ID = 200
const MAX_NAME = 200
// The owner decides on what they see, so a request is shown whole; only a very long one is cut, and says so.
const MAX_DESCRIPTION = 8000
// Items remembered per run for approvals (file paths of a change); the oldest go first.
const MAX_ITEMS = 200

export function codexArgs(resumeId: string | null, extra: readonly string[]): string[] {
  if (resumeId !== null && !THREAD_ID.test(resumeId)) throw new Error("Not a thread id.")
  // The thread is resumed in the protocol, not by an argument. The reviewer is last, so nothing before it can change it.
  return [...extra, ...codexConfig("approvals_reviewer", APPROVALS_REVIEWER), "app-server"]
}

// Who answers Codex's approval questions: the owner, on Got6's card, in every mode, for every agent. Never Codex's own
// auto reviewer, which the owner's config could switch on. Sent in thread/start, thread/resume and turn/start, and as -c.
export const APPROVALS_REVIEWER = "user"

// One `-c key=value` override; a JSON string or array of strings is valid TOML.
export function codexConfig(key: string, value: string | readonly string[]): string[] {
  return ["-c", `${key}=${JSON.stringify(value)}`]
}

// The space's mode as Codex's sandbox and approval policy (config keys sandbox_mode and approval_policy;
// values from SandboxMode and AskForApproval in v2/shared.rs). Every escalation asks Got6's card.
// Auto and Edits: work inside the workspace sandbox and ask for anything beyond it. ("untrusted" exists on the wire as
// AskForApproval::UnlessTrusted, but OpenAI's docs call it unsupported for app-server, so Edits uses on-request too.)
// Ask: reads only, asks before any edit or command that needs more. The owner's own Codex allow rules run without a card in
// every mode, as already allowed (seen with codex 0.178.0).
// The approval policy goes in thread/start and thread/resume; the thread itself is always read-only, and a mode that may
// write gives each turn its sandbox (turnSandbox). A thread that may write makes Codex save the repo as trusted in the
// owner's own config, which also turns on that repo's .codex settings and hooks (seen with codex 0.178.0).
// No read-only runs (the lead's): Codex can't turn off the user's own MCP servers for one run, so the engine refuses them.
export const CODEX_MODES: Record<PermissionMode, { sandbox: "read-only" | "workspace-write"; approval: "on-request" }> = {
  auto: { sandbox: "workspace-write", approval: "on-request" },
  edits: { sandbox: "workspace-write", approval: "on-request" },
  ask: { sandbox: "read-only", approval: "on-request" },
}

// workspace-write is rooted at the agent's folder only: no extra writable roots, no temp folders (keys of
// [sandbox_workspace_write] from Codex's config docs; unconfirmed against the real CLI).
const WORKSPACE_ONLY_ARGS = [
  ...codexConfig("sandbox_workspace_write.writable_roots", []),
  "-c",
  "sandbox_workspace_write.exclude_tmpdir_env_var=true",
  "-c",
  "sandbox_workspace_write.exclude_slash_tmp=true",
]

const THREAD_SANDBOX = "read-only"

export function codexModeArgs(mode: PermissionMode): string[] {
  const { sandbox, approval } = CODEX_MODES[mode]
  return [...codexConfig("sandbox_mode", THREAD_SANDBOX), ...codexConfig("approval_policy", approval), ...(sandbox === "workspace-write" ? WORKSPACE_ONLY_ARGS : [])]
}

// The turn's `sandboxPolicy` (SandboxPolicy::WorkspaceWrite in v2/permissions.rs) for a mode that may write: the agent's
// folder only. A turn's policy replaces the owner's [sandbox_workspace_write], so their network choice (config/read) is kept.
// null: the turn stays read-only, as its thread.
export function turnSandbox(wanted: { sandbox: string } | null, config: unknown, roots: readonly string[] = []): Record<string, unknown> | null {
  if (wanted?.sandbox !== "workspace-write") return null
  const own = isRecord(config) && isRecord(config.sandbox_workspace_write) ? config.sandbox_workspace_write : {}
  return { type: "workspaceWrite", writableRoots: [...roots], networkAccess: own.network_access === true, excludeTmpdirEnvVar: true, excludeSlashTmp: true }
}

// Approval policies, strictest first.
const APPROVAL_ORDER = ["untrusted", "on-request", "on-failure", "never"]

// Same folder: one slash style, no Windows long-path prefix, no trailing slash; lower case on Windows.
export function samePlace(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  const norm = (value: string): string => {
    const flat = value.replace(/^\\\\\?\\/, "").replace(/\\/g, "/").replace(/\/+$/, "")
    return platform === "win32" ? flat.toLowerCase() : flat
  }
  return norm(a) === norm(b)
}

// A reply that names another reviewer (one that is not named is as asked: older Codex versions do not say).
export function reviewerProblem(reply: Record<string, unknown>): string | null {
  const got = reply.approvalsReviewer
  return got === undefined || got === APPROVALS_REVIEWER ? null : `approvals reviewer ${typeof got === "string" ? got.slice(0, 40) : "unknown"} instead of ${APPROVALS_REVIEWER}`
}

// What the thread reply (ThreadStartResponse / ThreadResumeResponse: sandbox, approvalPolicy, cwd) says, when it is looser
// than asked or missing; null when the thread is read-only, at least as strict, and in the agent's folder (cwd; null when
// nothing may be written there).
export function codexSettingsProblem(asked: { approval: string }, reply: Record<string, unknown>, cwd: string | null = null): string | null {
  const sandbox = isRecord(reply.sandbox) && typeof reply.sandbox.type === "string" ? reply.sandbox.type : null
  const approval = typeof reply.approvalPolicy === "string" ? reply.approvalPolicy : null
  if (sandbox !== "readOnly") return `sandbox ${sandbox ?? "not confirmed"} instead of ${THREAD_SANDBOX}`
  const gotApproval = approval === null ? -1 : APPROVAL_ORDER.indexOf(approval)
  if (gotApproval === -1 || gotApproval > APPROVAL_ORDER.indexOf(asked.approval)) return `approval policy ${approval ?? "not confirmed"} instead of ${asked.approval}`
  // A turn's sandbox is rooted at the thread's folder.
  if (cwd !== null && (typeof reply.cwd !== "string" || !samePlace(reply.cwd, cwd))) return `folder ${typeof reply.cwd === "string" ? reply.cwd : "not confirmed"} instead of ${cwd}`
  return null
}

// Integration start limits for Codex: none is known safe yet, so every one is refused. Named here so a later allow-list
// never lets these through in any spelling: config overrides, sandbox and approval flags, profiles and bypasses.
const CODEX_BANNED_ARG = /^(-c|--config|-s|--sandbox|-a|--ask-for-approval|--full-auto|--yolo|--dangerously-bypass-approvals-and-sandbox|-p|--profile)(=|$)|sandbox|approval/i
const CODEX_INTEGRATION_FLAGS: ReadonlySet<string> = new Set()

export function codexIntegrationArgs(args: readonly string[]): string[] | null {
  if (args.some((arg) => CODEX_BANNED_ARG.test(arg.trim()))) return null
  return args.every((arg) => CODEX_INTEGRATION_FLAGS.has(arg)) ? [...args] : null
}

// Got6's MCP endpoint for this run, as a streamable HTTP server; the token is read from the named variable, which is
// blank in the commands Codex runs (shell_environment_policy.set). An exclude here would replace the owner's own list, so
// the thread sends both (codexEnvPolicy). Seen working with codex 0.178.0.
// tools: the model sees only `shown` (enabled_tools); a tool in `preApproved` never asks, every other one asks the owner
// (approval_mode "prompt"; the ask arrives as mcpServer/elicitation/request).
// toolTimeoutSec: Codex's own limit for one tool call (default 60 seconds), longer than any card's wait.
export function codexMcpArgs(url: string, tokenEnv: string, tools?: { shown: readonly string[]; preApproved: readonly string[]; toolTimeoutSec?: number }): string[] {
  const key = `mcp_servers.${PERMISSION_MCP_SERVER}`
  const timeout = tools?.toolTimeoutSec === undefined ? [] : ["-c", `${key}.tool_timeout_sec=${Math.trunc(tools.toolTimeoutSec)}`]
  const perTool = tools === undefined ? [] : [...timeout, ...codexConfig(`${key}.enabled_tools`, tools.shown), ...codexConfig(`${key}.default_tools_approval_mode`, "prompt"), ...tools.preApproved.flatMap((name) => codexConfig(`${key}.tools.${name}.approval_mode`, "approve"))]
  return [...codexConfig(`${key}.url`, url), ...codexConfig(`${key}.bearer_token_env_var`, tokenEnv), ...perTool, ...codexConfig(`shell_environment_policy.set.${tokenEnv}`, "")]
}

const OWN_ENV = "GOT6_*"

// What keeps Got6's variables from the commands Codex runs, as a thread's `config`: the owner's own list (config/read) with
// Got6's added. Codex has two styles and refuses a mix: exclude (an array) or filters (pattern: "include" | "exclude").
// null when the owner's list can't be read: theirs then stays as it is, and only the token is blank (codexMcpArgs).
export function codexEnvPolicy(config: unknown): Record<string, unknown> | null {
  if (!isRecord(config)) return null
  const policy = config.shell_environment_policy ?? {}
  if (!isRecord(policy)) return null
  const filters = policy.filters ?? null
  if (filters !== null) return isRecord(filters) ? { "shell_environment_policy.filters": { ...filters, [OWN_ENV]: "exclude" } } : null
  const exclude = policy.exclude ?? []
  if (!Array.isArray(exclude) || !exclude.every((entry) => typeof entry === "string")) return null
  return { "shell_environment_policy.exclude": [...exclude.filter((entry) => entry !== OWN_ENV), OWN_ENV] }
}

// Strictest first. Any other value (danger-full-access) is dropped.
const SANDBOX_ORDER = ["read-only", "workspace-write"]

function tomlString(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value)
    return typeof parsed === "string" ? parsed : value
  } catch {
    return value
  }
}

// The extra folders of a Codex run travel in its start arguments as `--got6-dir <folder>` pairs, so a first start (no saved
// record yet) and a resume are alike; codexMergeArgs takes them out again.
export const CODEX_DIR_FLAG = "--got6-dir"
export function codexDirArgs(folders: readonly string[]): string[] {
  return folders.flatMap((folder) => [CODEX_DIR_FLAG, folder])
}
export function codexDirsIn(args: readonly string[]): string[] {
  return args.flatMap((arg, index) => (arg === CODEX_DIR_FLAG && args[index + 1] !== undefined ? [args[index + 1] as string] : []))
}

// Each -c key once, the last value kept, except the sandbox: the strictest given wins, so a read-only job stays read-only.
export function codexMergeArgs(args: readonly string[]): string[] {
  const values = new Map<string, string>()
  const rest: string[] = []
  let sandbox: string | null = null
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? ""
    const next = args[index + 1]
    // An extra folder only Got6 reads (codexDirArgs): the session opens it in the turn's sandbox; Codex never sees it.
    if (arg === CODEX_DIR_FLAG && next !== undefined) {
      index++
      continue
    }
    const at = next === undefined ? -1 : next.indexOf("=")
    if (arg !== "-c" || next === undefined || at <= 0) {
      rest.push(arg)
      continue
    }
    index++
    const key = next.slice(0, at)
    if (key === "sandbox_mode") {
      const value = tomlString(next.slice(at + 1))
      const rank = SANDBOX_ORDER.indexOf(value)
      if (rank !== -1 && (sandbox === null || rank < SANDBOX_ORDER.indexOf(sandbox))) sandbox = value
      continue
    }
    values.delete(key)
    values.set(key, next)
  }
  const config = [...(sandbox === null ? [] : codexConfig("sandbox_mode", sandbox)), ...[...values.values()].flatMap((value) => ["-c", value])]
  return [...config, ...rest]
}

// The npm package installs a .cmd shim on Windows; it runs through its script with Got6's Node, never a shell.
// Also in the folder its installer uses, so a fresh install works without a restart.
export function codexLaunch(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home: string = os.homedir()): HeadlessLaunch | null {
  const found = findProgram("codex", env, platform, process.execPath, codexFolders(env, platform, home))
  return found.ok ? found.launch : null
}

function boundedId(value: unknown): string | null {
  return typeof value === "string" && value !== "" && value.length <= MAX_ID ? value : null
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null
}

function wholeText(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > MAX_DESCRIPTION ? `${trimmed.slice(0, MAX_DESCRIPTION)}\n[cut: ${trimmed.length} characters in all; Deny if unsure]` : trimmed
}

function json(value: unknown): string {
  return value === undefined ? "" : (JSON.stringify(value, null, 2) ?? "")
}

// Got6's own file tools, shown like any other read or search.
const GOT6_FILE_STEPS: ReadonlyMap<string, ToolCategory> = new Map([[LEAD_READ_FILE_TOOL, "read"], [LEAD_LIST_FILES_TOOL, "search"], [LEAD_SEARCH_FILES_TOOL, "search"]])

// What one ThreadItem (v2/item.rs, tagged by "type") shows as a tool step; null for items that are not tool calls.
function toolOf(item: Record<string, unknown>): { name: string; category: ToolCategory; input: string } | null {
  switch (item.type) {
    case "commandExecution":
      return { name: "Command", category: "command", input: typeof item.command === "string" ? item.command : "" }
    case "fileChange":
      return { name: "Edit", category: "edit", input: changedFiles(item).join("\n") }
    case "mcpToolCall": {
      const name = `${typeof item.server === "string" ? item.server : "mcp"}.${typeof item.tool === "string" ? item.tool : "tool"}`
      return { name: name.slice(0, MAX_NAME), category: (item.server === PERMISSION_MCP_SERVER && typeof item.tool === "string" ? GOT6_FILE_STEPS.get(item.tool) : undefined) ?? "other", input: json(item.arguments) }
    }
    case "dynamicToolCall":
      return { name: (typeof item.tool === "string" ? item.tool : "tool").slice(0, MAX_NAME), category: "other", input: json(item.arguments) }
    case "imageView":
      return { name: "View image", category: "read", input: typeof item.path === "string" ? item.path : "" }
    case "collabAgentToolCall":
      return { name: `Sub-agents: ${typeof item.tool === "string" ? item.tool : "call"}`, category: "helper", input: typeof item.prompt === "string" ? item.prompt : "" }
    default:
      return null
  }
}

// FileUpdateChange: {path, kind: {type: "add"|"delete"|"update"}, diff}.
function changedFiles(item: Record<string, unknown>): string[] {
  if (!Array.isArray(item.changes)) return []
  return item.changes.flatMap((change) => {
    if (!isRecord(change) || typeof change.path !== "string") return []
    const kind = isRecord(change.kind) && typeof change.kind.type === "string" ? change.kind.type : "change"
    return [`${kind} ${change.path}`]
  })
}

// The files a completed change left in place (not deleted), as full paths.
export function writtenFiles(item: Record<string, unknown>, cwd: string): string[] {
  if (!Array.isArray(item.changes)) return []
  return item.changes.flatMap((change) => {
    if (!isRecord(change) || typeof change.path !== "string" || change.path === "") return []
    if (isRecord(change.kind) && change.kind.type === "delete") return []
    return [path.resolve(cwd, change.path)]
  })
}

function resultOf(item: Record<string, unknown>): { output: string; error: boolean } | null {
  const failed = item.status === "failed" || item.status === "declined"
  switch (item.type) {
    case "commandExecution":
      return { output: typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : "", error: failed || (typeof item.exitCode === "number" && item.exitCode !== 0) }
    case "fileChange": {
      const diffs = Array.isArray(item.changes) ? item.changes.flatMap((change) => (isRecord(change) && typeof change.diff === "string" ? [change.diff] : [])) : []
      return { output: diffs.join("\n"), error: failed }
    }
    case "mcpToolCall":
    case "dynamicToolCall": {
      const error = isRecord(item.error) && typeof item.error.message === "string" ? item.error.message : null
      return { output: error ?? json(item.result ?? item.contentItems), error: failed || error !== null }
    }
    default:
      return null
  }
}

const MAX_ENDED = 200
const ENDED_AGENT = new Set(["completed", "errored", "shutdown", "notFound", "interrupted"])

// A request Got6 sends and the reply it waits for.
type Pending = "initialize" | "features" | "config" | "thread" | "turn" | "steer" | "limits"

// A message waiting for its turn; id when Got6 wants to know it was taken in.
interface Waiting {
  text: string
  id: string | undefined
  // Attached pictures' absolute paths; they go as localImage inputs beside the text.
  images?: readonly string[]
}

// The run's state; changed only by the session below.
interface CodexRun {
  nextId: number
  nextSideId: number
  pending: Map<number, Pending>
  threadId: string | null
  model: string | null
  ready: boolean
  broken: boolean
  turnActive: boolean
  turnId: string | null
  queue: Waiting[]
  // The message the turn now starting was given, until Codex takes it.
  startingId: string | undefined
  // Ids of the messages the running turn answers: its own, then each steer Codex accepted.
  answering: string[]
  // Messages sent with turn/steer and not answered yet, by request id; the turn each was meant for.
  // own: Got6's own text (steerNow), which is dropped, never queued, when Codex refuses it.
  steering: Map<number, { message: Waiting; turnId: string; own?: true }>
  // A steer was refused in this turn: the rest wait for their own turns.
  steerBlocked: boolean
  // Got6's own steer was refused in this turn: no more of those, but the owner's messages still go in.
  ownSteerBlocked: boolean
  // The owner's model_auto_compact_token_limit, when set (config/read).
  compactLimit: number | null
  lastText: string | null
  contextWindow: number | null
  usage: { inputTokens: number | null; outputTokens: number | null; cacheReadTokens: number | null }
  // Whole-thread token counts (input incl. cached, cached, output): the last seen, and as of the turn's start. A turn's usage
  // is the difference, so every model call of the turn counts, not just the latest one.
  tally: Tally | null
  tallyBase: Tally | null
  // The thread's running total (input, output) when the last turn ended; a turn's use is the rise since.
  totalSeen: number
  totalNow: number
  // A resumed thread's total already holds earlier turns: the first report sets the start point.
  totalStarted: boolean
  files: Map<string, string[]>
  helpers: Set<string>
  // Names of the sub-agents running, and of those already ended: a repeated "started" does not bring one back, a new turn on its own thread does.
  helperNames: Map<string, string>
  endedHelpers: Map<string, string>
  // Sub-agents reported as subAgentActivity: they can outlive the turn that started them, so the turn's end leaves them.
  lasting: Set<string>
  // This process's own mark, and its turns so far.
  nonce: string
  turns: number
  // The saved thread was gone and a fresh one was asked for; once per run.
  restarted: boolean
}

const EMPTY: HeadlessLine = { events: [], steps: [] }

export const CODEX_LOST_CONTEXT_NOTE = "Codex lost its earlier context."

// thread/resume for a thread with no saved session: an invalid-request error, "no rollout found for thread id ..." (the
// message is confirmed for other thread methods in codex-rs/app-server; for resume it is unconfirmed).
function threadGone(error: unknown): boolean {
  return isRecord(error) && error.code === -32600 && typeof error.message === "string" && /no rollout found|not found/i.test(error.message)
}

export const CODEX_SIGN_IN_NOTE = "Codex is not signed in. Run codex login in a terminal, then send again."

// CodexErrorInfo (v2/error.rs) is a plain string or a one-key object; its name, lower case, or null.
export function codexErrorKind(error: Record<string, unknown>): string | null {
  const info = error.codexErrorInfo
  if (typeof info === "string") return info.toLowerCase()
  const key = isRecord(info) ? Object.keys(info)[0] : undefined
  return key === undefined ? null : key.toLowerCase()
}

// A request error may carry the info in its data.
export function rpcErrorKind(error: Record<string, unknown>): string | null {
  return codexErrorKind(error) ?? (isRecord(error.data) ? codexErrorKind(error.data) : null)
}

// An error Codex reported, as what the owner reads: sign-in and the plan's limit get their own notes.
function errorLine(text: string, kind: string | null): HeadlessLine {
  if (kind === "unauthorized") return { events: [{ kind: "notice", text: CODEX_SIGN_IN_NOTE }], steps: [{ kind: "error", text: CODEX_SIGN_IN_NOTE }] }
  const events: HeadlessEvent[] = kind === "usagelimitexceeded" ? [{ kind: "rateLimit", status: "rejected" }] : []
  return { events, steps: [{ kind: "error", text: boundedText(text) }] }
}

// Side requests (not the conversation) count from here, so the turn requests keep their own numbers.
const SIDE_ID_START = 1_000_000

// "/name rest" runs a skill: Codex names a skill as "$name" in the text. Unverified with the real CLI.
export function codexInputText(text: string): string {
  const match = /^\/([A-Za-z0-9][A-Za-z0-9_.:-]*)(?=\s|$)/.exec(text.trim())
  return match ? `$${text.trim().slice(1)}` : text
}

export function createCodexSession(start: HeadlessSessionStart, io: HeadlessIo): HeadlessSession {
  // The lead is held: read-only and asking, whatever the space's mode; Got6 declines every ask it makes.
  const lead = start.lead === true
  let wanted = lead ? CODEX_MODES.ask : start.mode === null ? null : CODEX_MODES[start.mode]
  // The owner's MCP servers stay on for the lead when "Lead uses my connectors" is on (default); see codexLeadMcp.ts.
  const connectors = lead && start.leadConnectors !== false
  let instructions = lead ? codexLeadGuidance(connectors) : start.instructions
  let servers: LeadServers = { config: {}, owner: [], why: null }
  let ownerConfig: unknown = null
  let fellBack = false
  // Said once ahead of the first message when the servers are off though the switch is on.
  let fallbackNote: string | null = null
  const ledger = createCallLedger()
  // Set again once the owner's config is read, before the thread starts.
  // Besides the agent's folder: the git folders a commit writes, and its extra worktrees (codexRoots.ts).
  // Looked at again at every turn start: a worktree the agent made meanwhile counts then.
  const rootsNow = (): string[] => {
    prepareCodexRefs(start.cwd, start.name)
    return codexWritableRoots(start.cwd, start.dirs, start.name)
  }
  let sandboxPolicy = turnSandbox(wanted, null, rootsNow())
  let turnConfig: unknown = null
  // The thread said it runs in the agent's folder (checked when a mode that may write started it, see codexSettingsProblem).
  let cwdConfirmed = false
  // A turn's sandboxPolicy stays for the turns after it, so once a turn could write, an Ask turn says read-only itself.
  let wroteTurn = false
  const run: CodexRun = {
    nextId: 1,
    nextSideId: SIDE_ID_START,
    pending: new Map(),
    threadId: null,
    model: null,
    ready: false,
    broken: false,
    turnActive: false,
    turnId: null,
    queue: [],
    startingId: undefined,
    answering: [],
    steering: new Map(),
    steerBlocked: false,
    ownSteerBlocked: false,
    compactLimit: null,
    lastText: null,
    contextWindow: null,
    usage: { inputTokens: null, outputTokens: null, cacheReadTokens: null },
    tally: null,
    tallyBase: null,
    totalSeen: 0,
    totalNow: 0,
    totalStarted: false,
    files: new Map(),
    helpers: new Set(),
    helperNames: new Map(),
    endedHelpers: new Map(),
    lasting: new Set(),
    nonce: randomBytes(6).toString("hex"),
    turns: 0,
    restarted: false,
  }

  const send = (message: Record<string, unknown>): boolean => io.write(`${JSON.stringify(message)}\n`)
  const request = (method: string, params: Record<string, unknown>, kind: Pending): boolean => {
    const id = run.nextId++
    run.pending.set(id, kind)
    return send({ method, id, params })
  }

  // The plan's windows, so the bars fill before the first turn. A refusal is ignored.
  const readLimits = (): void => {
    const id = run.nextSideId++
    run.pending.set(id, "limits")
    send({ method: "account/rateLimits/read", id })
  }

  const startTurn = (waiting: Waiting): boolean => {
    const { text, id } = waiting
    if (run.threadId === null) return false
    run.startingId = id
    run.turnActive = true
    run.answering = []
    run.steerBlocked = false
    run.ownSteerBlocked = false
    run.lastText = null
    const told = fallbackNote === null ? "" : `${fallbackNote}\n\n`
    fallbackNote = null
    if (sandboxPolicy !== null && sandboxPolicy.type === "workspaceWrite") sandboxPolicy = { ...sandboxPolicy, writableRoots: rootsNow() }
    if (sandboxPolicy !== null && sandboxPolicy.type !== "readOnly") wroteTurn = true
    return request("turn/start", { threadId: run.threadId, input: codexInput(`${told}${codexInputText(text)}`, waiting.images), approvalsReviewer: APPROVALS_REVIEWER, ...(sandboxPolicy === null ? {} : { sandboxPolicy }) }, "turn")
  }

  // A picture that is gone when its turn starts: the message is refused with a plain note, and never sent.
  const missingPicture = (waiting: Waiting): string | null => firstMissing(waiting.images ?? [])
  const refusePicture = (waiting: Waiting, gone: string): HeadlessLine => ({
    events: [turnEnd(false, null, waiting.id)],
    steps: [{ kind: "error", text: pictureGoneNote(gone) }],
  })

  // The first message in line goes into the running turn, when Codex can take it there. If Codex refuses it, it stays
  // first in line for a turn of its own, and nothing after it is steered past it.
  const pumpSteer = (): void => {
    const next = run.queue[0]
    const turnId = run.turnId
    if (next === undefined || turnId === null || run.threadId === null || !run.turnActive) return
    const facts = { ready: run.ready, broken: run.broken, turnId, starting: run.startingId !== undefined, blocked: run.steerBlocked, inFlight: run.steering.size > 0 }
    if (!mayTakeSteer(facts, codexInputText(next.text) !== next.text) || missingPicture(next) !== null) return
    run.queue.shift()
    const id = run.nextId++
    run.pending.set(id, "steer")
    run.steering.set(id, { message: next, turnId })
    if (send({ method: "turn/steer", id, params: { threadId: run.threadId, input: codexInput(codexInputText(next.text), next.images), expectedTurnId: turnId } })) return
    // Not written (the input is closed): nothing was sent, so it stays where it was.
    run.pending.delete(id)
    run.steering.delete(id)
    run.queue.unshift(next)
  }

  // Got6's own text into the running turn, when nothing of the owner waits. False: nothing was sent.
  const steerOwn = (text: string): boolean => {
    const turnId = run.turnId
    if (turnId === null || run.threadId === null || !run.turnActive || run.broken) return false
    const facts = { ready: run.ready, broken: run.broken, turnId, starting: run.startingId !== undefined, blocked: run.steerBlocked, inFlight: run.steering.size > 0 }
    if (run.ownSteerBlocked || !mayTakeOwnSteer(facts, run.queue.length)) return false
    const id = run.nextId++
    run.pending.set(id, "steer")
    run.steering.set(id, { message: { text, id: undefined }, turnId, own: true })
    if (send({ method: "turn/steer", id, params: { threadId: run.threadId, input: codexInput(text), expectedTurnId: turnId } })) return true
    run.pending.delete(id)
    run.steering.delete(id)
    return false
  }

  // One turn at a time: the next waits until the turn before it ends, and until no steer is still unanswered.
  // Returns what came before, then the refusals: those must follow the end of the turn before, or they would take its reply.
  const flush = (before: HeadlessLine = EMPTY): HeadlessLine => {
    const out = { events: [...before.events], steps: [...before.steps] }
    while (run.ready && !run.turnActive && !run.broken && run.steering.size === 0) {
      const next = run.queue.shift()
      if (next === undefined) break
      const gone = missingPicture(next)
      if (gone === null) {
        startTurn(next)
        break
      }
      const refused = refusePicture(next, gone)
      out.events.push(...refused.events)
      out.steps.push(...refused.steps)
    }
    return out
  }

  // Codex input counts cached input too, so cached input is taken off; Codex does not split out cache writes.
  const takeSpent = (): number => {
    const spent = Math.max(0, run.totalNow - run.totalSeen)
    run.totalSeen = run.totalNow
    return spent
  }

  // dropped: the message Codex never took, when the end is a refusal.
  const turnEnd = (ok: boolean, replyId: string | null, dropped?: string): HeadlessEvent => ({
    kind: "turnEnd",
    replyId,
    sessionId: run.threadId,
    ok,
    text: ok ? run.lastText : null,
    denied: [],
    costUsd: null,
    spentTokens: takeSpent(),
    contextWindows: run.contextWindow !== null && run.model !== null ? { [run.model]: run.contextWindow } : run.contextWindow !== null ? { codex: run.contextWindow } : {},
    ...(dropped === undefined ? {} : { dropped: [dropped] }),
  })

  // A start that failed: the session cannot go on, so what waits is dropped and later messages are refused.
  const fail = (text: string, kind: string | null = null): HeadlessLine => {
    run.broken = true
    run.queue = []
    const reported = errorLine(text, kind)
    return { events: [turnEnd(false, null), ...reported.events], steps: reported.steps }
  }

  const remember = (id: string, files: string[]): void => {
    run.files.set(id, files)
    for (const oldest of run.files.keys()) {
      if (run.files.size <= MAX_ITEMS) break
      run.files.delete(oldest)
    }
  }

  // ThreadStartParams / ThreadResumeParams: sandbox (SandboxMode) and approvalPolicy (AskForApproval), as in the -c overrides.
  // approvalsReviewer is always sent: the owner, whatever the mode.
  const settings = wanted === null ? { approvalsReviewer: APPROVALS_REVIEWER } : { sandbox: THREAD_SANDBOX, approvalPolicy: wanted.approval, approvalsReviewer: APPROVALS_REVIEWER }

  // The thread's own config overrides, known once the owner's config was read.
  let threadConfig: Record<string, unknown> = {}
  // The lead's approvals always go to the owner, whatever approvals_reviewer says in their config.
  const threadParams = (): Record<string, unknown> => ({ cwd: start.cwd, ...settings, ...(lead ? { approvalsReviewer: "user" } : {}), ...(Object.keys(threadConfig).length === 0 ? {} : { config: threadConfig }) })

  // Got6's base guidance goes as developerInstructions, which Codex reads only when a thread is made (it ignores them on a
  // resume, and the thread keeps its own; seen with codex 0.178.0). They replace the owner's developer_instructions, so
  // those stay, before Got6's. own: the owner's text; null when Codex did not say.
  const newThread = (own: string | null): HeadlessLine => {
    if (!instructions) {
      request("thread/start", threadParams(), "thread")
      return EMPTY
    }
    // Not known: the owner's own text might be lost, so Got6's is left out, and "What it did" says so.
    if (own === null) {
      request("thread/start", threadParams(), "thread")
      return { events: [{ kind: "guidance", text: null }], steps: [{ kind: "error", text: CODEX_NO_GUIDANCE_NOTE }] }
    }
    const developerInstructions = [own, instructions].filter((text) => text.trim() !== "").join("\n\n")
    request("thread/start", { ...threadParams(), developerInstructions }, "thread")
    return { events: [{ kind: "guidance", text: instructions }], steps: [] }
  }
  let ownInstructions: string | null = null

  // The owner's own values that Got6's would replace or must switch off, asked before any thread starts or resumes.
  const readConfig = (): void => {
    const id = run.nextSideId++
    run.pending.set(id, "config")
    send({ method: "config/read", id, params: { includeLayers: false, cwd: start.cwd } })
  }

  // The lead's start check: experimentalFeature/list must list shell_tool as off. Nothing else is sent until it does.
  // The time limit covers the config read after it too.
  let featureTimer: ReturnType<typeof setTimeout> | null = null
  const clearFeatureTimer = (): void => {
    if (featureTimer !== null) clearTimeout(featureTimer)
    featureTimer = null
  }
  // The lead may not go on: nothing more is sent and the run ends with the note.
  const refuseLead = (note: string): HeadlessLine => {
    run.broken = true
    run.queue = []
    clearFeatureTimer()
    io.stop(note)
    return EMPTY
  }
  const checkShell = (): void => {
    request("experimentalFeature/list", { limit: 300 }, "features")
    featureTimer = setTimeout(() => {
      featureTimer = null
      if (!run.broken && !run.ready) refuseLead(CODEX_LEAD_UNCONFIRMED_NOTE)
    }, CODEX_FEATURE_CHECK_MS)
    featureTimer.unref()
  }

  const onResponse = (id: number, message: Record<string, unknown>): HeadlessLine => {
    const kind = run.pending.get(id)
    if (kind === undefined) return EMPTY
    run.pending.delete(id)
    const error = isRecord(message.error) && typeof message.error.message === "string" ? message.error.message : message.error !== undefined ? "Codex refused the request." : null
    const result = isRecord(message.result) ? message.result : {}
    const errorKind = isRecord(message.error) ? rpcErrorKind(message.error) : null
    if (kind === "steer") return onSteerResponse(id, error)
    if (kind === "limits") {
      const byId = isRecord(result.rateLimitsByLimitId) ? result.rateLimitsByLimitId : {}
      const limits = error === null ? codexLimits(byId.codex ?? result.rateLimits) : null
      return limits === null ? EMPTY : { events: [{ kind: "limits", limits }], steps: [] }
    }
    if (kind === "initialize") {
      if (error !== null) return fail(`Codex did not start: ${error}`, errorKind)
      send({ method: "initialized", params: {} })
      // The lead starts a thread only once Codex says its shell is off.
      if (lead) checkShell()
      else readConfig()
      return EMPTY
    }
    if (kind === "features") {
      if (run.broken) return EMPTY
      const checked = error !== null ? ({ ok: false, note: CODEX_LEAD_UNCONFIRMED_NOTE } as const) : shellCheck(result)
      if (!checked.ok) return refuseLead(checked.note)
      readConfig()
      return EMPTY
    }
    if (kind === "config") {
      if (run.broken) return EMPTY
      clearFeatureTimer()
      const config = error === null && isRecord(result.config) ? result.config : null
      const found = lead ? leadServers(config, connectors) : { config: {}, owner: [], why: null }
      if (found === null) return refuseLead(CODEX_LEAD_SERVERS_NOTE)
      servers = found
      ownerConfig = config
      const held = lead ? { web_search: leadWebSearchMode(start.mode), ...found.config } : {}
      if (lead && found.why !== null) {
        instructions = codexLeadGuidance(false)
        fallbackNote = leadFallbackNote(found.why)
      }
      const own = config === null ? null : (config.developer_instructions ?? "")
      ownInstructions = typeof own === "string" ? own : null
      run.compactLimit = compactLimitOf(config)
      threadConfig = { ...codexEnvPolicy(config), ...held }
      sandboxPolicy = turnSandbox(wanted, config, rootsNow())
      turnConfig = config
      const said = found.why === null ? EMPTY : { events: [{ kind: "notice", text: found.why } satisfies HeadlessEvent], steps: [{ kind: "error", text: found.why } satisfies ActivityStep] }
      if (start.resumeId === null) {
        const made = newThread(ownInstructions)
        return { events: [...said.events, ...made.events], steps: [...said.steps, ...made.steps] }
      }
      // A resume names the folder too, so the sandbox is rooted there whatever the process's own folder is.
      request("thread/resume", { threadId: start.resumeId, ...threadParams() }, "thread")
      return said
    }
    if (kind === "thread") {
      // The saved thread is gone: a fresh one starts and the chat says so. Never silent, and once per run.
      if (error !== null && start.resumeId !== null && !run.restarted && threadGone(message.error)) {
        run.restarted = true
        const fresh = newThread(ownInstructions)
        return { events: [{ kind: "notice", text: CODEX_LOST_CONTEXT_NOTE }, ...fresh.events], steps: [{ kind: "error", text: CODEX_LOST_CONTEXT_NOTE }, ...fresh.steps] }
      }
      const thread = isRecord(result.thread) ? boundedId(result.thread.id) : null
      if (error !== null || thread === null || !THREAD_ID.test(thread)) return fail(`Codex could not ${start.resumeId === null ? "start" : "resume"} the thread${error === null ? "." : `: ${error}`}`, errorKind)
      // The thread must run at least as strictly as asked; otherwise nothing is sent and the run ends.
      const problem = wanted === null ? null : codexSettingsProblem(wanted, result, sandboxPolicy === null ? null : start.cwd)
      const reviewer = reviewerProblem(result)
      if (problem !== null || reviewer !== null) {
        run.broken = true
        run.queue = []
        io.stop(problem !== null ? `Codex did not take the space's permission mode (${problem}), so Got6 stopped it before sending anything. Check its config, then send again.` : `Codex did not take Got6's approval setting (${reviewer}), so Got6 stopped it before sending anything. Check its config, then send again.`)
        return EMPTY
      }
      cwdConfirmed = typeof result.cwd === "string" && samePlace(result.cwd, start.cwd)
      // The owner's servers stay only when Codex says approvals go to the owner; else the thread is made again without them.
      if (servers.owner.length > 0 && !reviewerConfirmed(result)) {
        // A thread that is already loaded keeps its servers, and the process ends with the refusal, so no second resume.
        if (start.resumeId !== null) return refuseLead(CODEX_LEAD_RESUME_NOTE)
        const off = fellBack ? null : leadServers(ownerConfig, false)
        if (off === null) return refuseLead(CODEX_LEAD_REVIEWER_NOTE)
        fellBack = true
        fallbackNote = leadFallbackNote(CODEX_LEAD_REVIEWER_NOTE)
        servers = off
        instructions = codexLeadGuidance(false)
        threadConfig = { ...threadConfig, ...off.config }
        for (const key of Object.keys(threadConfig)) if (key === "approvals_reviewer" || key.endsWith(".default_tools_approval_mode") || key.endsWith(".approval_mode")) delete threadConfig[key]
        const again = start.resumeId === null ? newThread(ownInstructions) : (request("thread/resume", { threadId: start.resumeId, ...threadParams() }, "thread"), EMPTY)
        return { events: [{ kind: "notice", text: CODEX_LEAD_REVIEWER_NOTE }, ...again.events], steps: [{ kind: "error", text: CODEX_LEAD_REVIEWER_NOTE }, ...again.steps] }
      }
      run.threadId = thread
      run.model = typeof result.model === "string" && result.model !== "" ? result.model.slice(0, MAX_NAME) : null
      run.ready = true
      readLimits()
      return flush({ events: [{ kind: "session", sessionId: thread, model: run.model }], steps: [] })
    }
    // turn/start: its reply carries the turn, so Codex has the message; a refused one ends that turn here.
    const startedId = run.startingId
    run.startingId = undefined
    if (error !== null) {
      run.turnActive = false
      return flush({ events: [turnEnd(false, null, startedId)], steps: [{ kind: "error", text: boundedText(`Codex refused the message: ${error}`) } satisfies ActivityStep] })
    }
    if (isRecord(result.turn)) run.turnId = boundedId(result.turn.id) ?? run.turnId
    if (startedId === undefined) return EMPTY
    run.answering = [startedId]
    pumpSteer()
    return { events: [{ kind: "answering", ids: [...run.answering] }], steps: [] }
  }

  // turn/steer: Codex took the message into the turn (its answer is the message's ✓✓), or refused it, and it keeps its
  // place in line for a turn of its own. A refusal means the turn is over or can't be steered; later messages wait too.
  const onSteerResponse = (id: number, error: string | null): HeadlessLine => {
    const sent = run.steering.get(id)
    run.steering.delete(id)
    if (sent === undefined) return EMPTY
    if (error !== null) {
      if (sent.own === true) {
        // Got6's own text is dropped, and costs the owner nothing: a message that waited for this answer goes in now.
        run.ownSteerBlocked = true
        pumpSteer()
        return flush()
      }
      if (!run.broken) run.queue.unshift(sent.message)
      run.steerBlocked = true
      return flush()
    }
    if (sent.own === true) {
      pumpSteer()
      return flush()
    }
    const answeredId = sent.message.id
    const inTurn = run.turnActive && run.turnId === sent.turnId
    // Taken in, but the turn had already ended: it has no reply to give, so only the check marks come.
    if (inTurn && answeredId !== undefined) run.answering.push(answeredId)
    const line: HeadlessLine = answeredId === undefined ? EMPTY : { events: [inTurn ? { kind: "answering", ids: [...run.answering] } : { kind: "taken", ids: [answeredId] }], steps: [] }
    pumpSteer()
    return flush(line)
  }

  // Sub-agent threads report through the same connection; only the agent's own thread ends a turn.
  const mine = (params: Record<string, unknown>): boolean => params.threadId === undefined || run.threadId === null || params.threadId === run.threadId
  const helperOf = (params: Record<string, unknown>): string | null => {
    const thread = boundedId(params.threadId)
    return thread !== null && thread !== run.threadId ? thread : null
  }

  const itemStarted = (params: Record<string, unknown>): HeadlessLine => {
    const item = isRecord(params.item) ? params.item : null
    const id = item === null ? null : boundedId(item.id)
    if (item === null) return EMPTY
    if (isCompactionItem(item) && helperOf(params) === null) return { events: [{ kind: "compaction", phase: "started" }], steps: [] }
    const problem = lead ? leadItemProblem(item, start.mode, servers.owner) : null
    if (problem !== null) return refuseLead(problem)
    if (item.type === "subAgentActivity") return subAgentEvents(item)
    if (item.type === "fileChange" && id !== null) remember(id, changedFiles(item))
    const tool = toolOf(item)
    if (tool === null) return EMPTY
    return { events: [], steps: [{ kind: "tool", toolUseId: id, name: tool.name, category: tool.category, input: boundedText(redactKeyShapes(tool.input)), helper: helperOf(params) }] }
  }

  const endHelper = (helperId: string, summary: string, events: HeadlessEvent[], steps: ActivityStep[]): void => {
    if (!run.helpers.delete(helperId)) return
    run.lasting.delete(helperId)
    if (run.endedHelpers.size >= MAX_ENDED) run.endedHelpers.clear()
    run.endedHelpers.set(helperId, run.helperNames.get(helperId) ?? "sub-agent")
    run.helperNames.delete(helperId)
    events.push({ kind: "helperUpdate", helperId, background: null, ended: true })
    steps.push({ kind: "helper", helperId, name: "", running: false, summary: boundedText(summary) })
  }

  // Codex 0.178.0 reports a sub-agent as subAgentActivity (started, interacted, interrupted, completed), on item/started and item/completed.
  const subAgentEvents = (item: Record<string, unknown>): { events: HeadlessEvent[]; steps: ActivityStep[] } => {
    const events: HeadlessEvent[] = []
    const steps: ActivityStep[] = []
    const helperId = boundedId(item.agentThreadId)
    if (helperId === null) return { events, steps }
    if (item.kind === "started") {
      if (run.helpers.has(helperId) || run.endedHelpers.has(helperId)) return { events, steps }
      run.helpers.add(helperId)
      run.lasting.add(helperId)
      const path = typeof item.agentPath === "string" ? item.agentPath.split("/").filter(Boolean).pop() : undefined
      const name = helperName(path, "sub-agent")
      run.helperNames.set(helperId, name)
      events.push({ kind: "helperStart", helperId, toolUseId: boundedId(item.id), name, background: true })
      steps.push({ kind: "helper", helperId, name, running: true, summary: "" })
    } else if (item.kind === "completed" || item.kind === "interrupted") {
      endHelper(helperId, item.kind, events, steps)
    }
    return { events, steps }
  }

  const collabEvents = (item: Record<string, unknown>): { events: HeadlessEvent[]; steps: ActivityStep[] } => {
    const events: HeadlessEvent[] = []
    const steps: ActivityStep[] = []
    const callId = boundedId(item.id)
    if (item.tool === "spawnAgent" && item.status === "completed" && Array.isArray(item.receiverThreadIds)) {
      for (const thread of item.receiverThreadIds) {
        const helperId = boundedId(thread)
        if (helperId === null || run.helpers.has(helperId)) continue
        run.helpers.add(helperId)
        const name = helperName(item.prompt, "sub-agent")
        run.helperNames.set(helperId, name)
        events.push({ kind: "helperStart", helperId, toolUseId: callId, name, background: true })
        steps.push({ kind: "helper", helperId, name, running: true, summary: "" })
      }
    }
    const states = isRecord(item.agentsStates) ? item.agentsStates : {}
    for (const [thread, state] of Object.entries(states)) {
      if (!isRecord(state) || typeof state.status !== "string" || !ENDED_AGENT.has(state.status)) continue
      endHelper(thread, typeof state.message === "string" ? state.message : state.status, events, steps)
    }
    return { events, steps }
  }

  const itemCompleted = (params: Record<string, unknown>): HeadlessLine => {
    const item = isRecord(params.item) ? params.item : null
    if (item === null) return EMPTY
    const id = boundedId(item.id)
    if (isCompactionItem(item) && helperOf(params) === null) return { events: [{ kind: "compaction", phase: "ended" }], steps: [] }
    const problem = lead ? leadItemProblem(item, start.mode, servers.owner) : null
    if (problem !== null) return refuseLead(problem)
    // A call to the owner's server that ran with no card: the thread config did not close a gap, so the lead stops.
    if (lead && item.type === "mcpToolCall" && typeof item.server === "string" && servers.owner.includes(item.server) && typeof item.tool === "string" && item.status !== "inProgress" && !ledger.completed(item.server, item.tool, item.status === "completed")) return refuseLead(CODEX_LEAD_UNASKED_NOTE)
    const helper = helperOf(params)
    if (item.type === "subAgentActivity") return subAgentEvents(item)
    if (item.type === "agentMessage" && typeof item.text === "string") {
      if (helper !== null || !item.text.trim()) return EMPTY
      run.lastText = item.text
      return { events: [{ kind: "text", text: item.text }], steps: [] }
    }
    if (item.type === "collabAgentToolCall" && helper === null) return collabEvents(item)
    // Its query is known only now, so the whole search is logged here.
    const search = codexWebSearch(item)
    if (search !== null) {
      const { name, input, output } = webSearchStep(search)
      return { events: [], steps: [{ kind: "tool", toolUseId: id, name, category: "web", input: boundedText(input), helper }, ...(id === null ? [] : [{ kind: "result" as const, toolUseId: id, output: boundedText(output), error: false, helper }])] }
    }
    const result = resultOf(item)
    if (result === null || id === null) return EMPTY
    const written = item.type === "fileChange" && item.status === "completed" ? writtenFiles(item, start.cwd) : []
    return { events: written.length > 0 ? [{ kind: "wrote", paths: written }] : [], steps: [{ kind: "result", toolUseId: id, output: boundedText(result.output), error: result.error, helper }] }
  }

  const spentOf = (input: number, figures: Record<string, unknown>): number => Math.max(0, input - (count(figures.cachedInputTokens) ?? 0)) + (count(figures.outputTokens) ?? 0)

  // ThreadTokenUsage (v2/thread.rs): last is the latest model call, so its input is how full the context is now.
  const tokenUsage = (params: Record<string, unknown>): HeadlessLine => {
    const usage = isRecord(params.tokenUsage) ? params.tokenUsage : null
    if (usage === null) return EMPTY
    const window = count(usage.modelContextWindow)
    if (window !== null && window > 0) run.contextWindow = window
    const total = isRecord(usage.total) ? usage.total : null
    const totalIn = total === null ? null : count(total.inputTokens)
    const last = isRecord(usage.last) ? usage.last : null
    if (total !== null && totalIn !== null) {
      run.tally = { input: totalIn, cached: count(total.cachedInputTokens) ?? 0, output: count(total.outputTokens) ?? 0 }
      // The first update of a turn that has no start count yet: what the thread had before is the total less this call.
      if (run.tallyBase === null) {
        const lastIn = last === null ? null : count(last.inputTokens)
        run.tallyBase = lastIn === null || last === null ? { ...run.tally } : { input: Math.max(0, totalIn - lastIn), cached: Math.max(0, run.tally.cached - (count(last.cachedInputTokens) ?? 0)), output: Math.max(0, run.tally.output - (count(last.outputTokens) ?? 0)) }
      }
      run.totalNow = spentOf(totalIn, total)
      if (!run.totalStarted) {
        // Only this first call counts; what the thread used before this process is left out.
        const lastIn = last === null ? null : count(last.inputTokens)
        run.totalSeen = Math.max(0, run.totalNow - (last === null || lastIn === null ? 0 : spentOf(lastIn, last)))
        run.totalStarted = true
      }
    }
    const inputTokens = last === null ? null : count(last.inputTokens)
    const outputTokens = last === null ? null : count(last.outputTokens)
    // The latest model call's whole size is what fills the context now; it is what Codex compares with its limit.
    const live = last === null ? null : (count(last.totalTokens) ?? (inputTokens === null ? null : inputTokens + (outputTokens ?? 0)))
    const liveEvents: HeadlessEvent[] = live !== null && run.contextWindow !== null ? [{ kind: "contextLive", tokens: live, windowSize: run.contextWindow, compactAt: codexCompactAt(run.compactLimit, run.contextWindow) }] : []
    if (inputTokens === null) return { events: liveEvents, steps: [] }
    run.usage = { inputTokens, outputTokens, cacheReadTokens: last === null ? null : count(last.cachedInputTokens) }
    return { events: [{ kind: "context", inputTokens, outputTokens: outputTokens ?? 0 }, ...liveEvents], steps: [] }
  }

  const rateLimits = (params: Record<string, unknown>): HeadlessLine => {
    const limits = codexLimits(params.rateLimits)
    if (limits === null) return EMPTY
    return { events: [{ kind: "limits", limits }, { kind: "rateLimit", status: codexLimitReached(params.rateLimits) ? "rejected" : "allowed" }], steps: [] }
  }

  // Turn (v2/thread_data.rs): status completed, interrupted or failed; error {message} on a failure.
  const turnCompleted = (params: Record<string, unknown>): HeadlessLine => {
    const turn = isRecord(params.turn) ? params.turn : {}
    const turnId = boundedId(turn.id) ?? run.turnId
    const ok = turn.status === "completed"
    run.turns++
    const events: HeadlessEvent[] = []
    // Sub-agents of the older collab form still listed when the turn ends are ended with it. The others can still run: Codex reports their end later, and the process's exit ends any left.
    for (const helperId of [...run.helpers]) {
      if (run.lasting.has(helperId)) continue
      events.push({ kind: "helperUpdate", helperId, background: null, ended: true })
      run.helpers.delete(helperId)
      run.helperNames.delete(helperId)
    }
    const error = isRecord(turn.error) && typeof turn.error.message === "string" ? turn.error.message : null
    const reported = error === null || !isRecord(turn.error) ? EMPTY : errorLine(error, codexErrorKind(turn.error))
    // Before the turn's end: a limit must be known when the turn stops on it.
    events.push(...reported.events)
    // Turn ids are not documented as unique across processes, so each process adds its own nonce: a reply is still passed on once.
    events.push(turnEnd(ok, `${run.threadId ?? "thread"}:${turnId ?? run.turns}:${run.nonce}`))
    const duration = count(turn.durationMs)
    // The whole turn's tokens (every model call), not the latest call's; Codex input counts cached input too, so the step
    // keeps the uncached part, like the other engines. No usage update in the turn: nothing is claimed.
    const turnUsed = run.tally !== null && run.tallyBase !== null ? { input: Math.max(0, run.tally.input - run.tallyBase.input), cached: Math.max(0, run.tally.cached - run.tallyBase.cached), output: Math.max(0, run.tally.output - run.tallyBase.output) } : null
    run.tallyBase = run.tally === null ? null : { ...run.tally }
    const steps: ActivityStep[] = [
      ...reported.steps,
      turnUsed === null
        ? // Codex gave no whole-thread count: the latest call's figures, as before.
          { kind: "usage", ok, costUsd: null, inputTokens: run.usage.inputTokens === null ? null : Math.max(0, run.usage.inputTokens - (run.usage.cacheReadTokens ?? 0)), outputTokens: run.usage.outputTokens, durationMs: duration, ...(run.usage.cacheReadTokens === null ? {} : { cacheReadTokens: run.usage.cacheReadTokens }) }
        : { kind: "usage", ok, costUsd: null, inputTokens: Math.max(0, turnUsed.input - turnUsed.cached), outputTokens: turnUsed.output, durationMs: duration, cacheReadTokens: turnUsed.cached },
    ]
    run.turnActive = false
    run.turnId = null
    run.answering = []
    run.steerBlocked = false
    run.ownSteerBlocked = false
    run.lastText = null
    return flush({ events, steps })
  }

  // A sub-agent's own thread ending a turn (done, failed or interrupted) ends it, if it was still counted.
  const subAgentTurnEnded = (params: Record<string, unknown>): HeadlessLine => {
    const helperId = boundedId(params.threadId)
    const events: HeadlessEvent[] = []
    const steps: ActivityStep[] = []
    if (helperId !== null) endHelper(helperId, "ended", events, steps)
    return { events, steps }
  }

  // An ended sub-agent given more work starts a new turn on its own thread: it counts again until that turn ends.
  const subAgentTurnStarted = (params: Record<string, unknown>): HeadlessLine => {
    const helperId = boundedId(params.threadId)
    const name = helperId === null ? undefined : run.endedHelpers.get(helperId)
    if (helperId === null || name === undefined || run.helpers.has(helperId)) return EMPTY
    run.endedHelpers.delete(helperId)
    run.helpers.add(helperId)
    run.lasting.add(helperId)
    run.helperNames.set(helperId, name)
    return {
      events: [{ kind: "helperStart", helperId, toolUseId: null, name, background: true }],
      steps: [{ kind: "helper", helperId, name, running: true, summary: "" }],
    }
  }

  const onNotification = (method: string, params: Record<string, unknown>): HeadlessLine => {
    switch (method) {
      case "turn/started":
        if (!mine(params)) return subAgentTurnStarted(params)
        if (isRecord(params.turn) && run.turnActive) run.turnId = boundedId(params.turn.id) ?? run.turnId
        pumpSteer()
        return EMPTY
      case "item/started":
        return itemStarted(params)
      case "item/completed":
        return itemCompleted(params)
      case "thread/tokenUsage/updated":
        return mine(params) ? tokenUsage(params) : EMPTY
      case "account/rateLimits/updated":
        return rateLimits(params)
      case "turn/completed":
        if (mine(params)) return run.turnActive ? turnCompleted(params) : EMPTY
        return subAgentTurnEnded(params)
      case "error": {
        if (!mine(params)) return EMPTY
        // An error Codex is retrying is not final: nothing is shown for it.
        if (params.willRetry === true || !isRecord(params.error) || typeof params.error.message !== "string") return EMPTY
        return errorLine(params.error.message, codexErrorKind(params.error))
      }
      default:
        return EMPTY
    }
  }

  const onRequest = (id: string | number, method: string, params: Record<string, unknown>): void => {
    // A held lead is never asked about: no card, every such request is declined.
    const held = lead ? leadVerdict(method, params, servers.owner) : null
    if (held !== null) {
      send({ id, result: approvalAnswer(method, params, false) })
      if (held.stop) refuseLead(held.note)
      else io.emit({ events: [], steps: [{ kind: "error", text: held.note }] })
      return
    }
    const ask = approvalAsk(method, params, run.files)
    if (ask === null) {
      send({ id, error: { code: -32601, message: "Got6 does not support this request." } })
      return
    }
    const itemId = boundedId(params.itemId) ?? String(id)
    // The owner's servers: Ask asks every call; Auto (the fallback) runs the ones the server marks read-only. Got6's own server always asks.
    const meta = isRecord(params._meta) ? params._meta : null
    const server = typeof params.serverName === "string" ? params.serverName : null
    if (lead && method === ELICITATION_METHOD && meta !== null && server !== null && servers.owner.includes(server) && typeof meta.tool_name === "string" && callRule(start.mode, meta) === "run") {
      ledger.allowed(server, meta.tool_name)
      send({ id, result: approvalAnswer(method, params, true) })
      return
    }
    if ("refused" in ask) {
      send({ id, result: approvalAnswer(method, params, false) })
      io.emit({ events: [{ kind: "notice", text: ask.refused }], steps: [{ kind: "error", text: ask.refused }] })
      return
    }
    void io.ask(ask).then((outcome) => {
      if (lead && outcome.allow && method === ELICITATION_METHOD && server !== null && meta !== null && typeof meta.tool_name === "string") ledger.allowed(server, meta.tool_name)
      send({ id, result: approvalAnswer(method, params, outcome.allow) })
      if (!outcome.allow) io.emit({ events: [{ kind: "denied", toolUseId: itemId, toolName: ask.toolName, ...(outcome.by === undefined ? {} : { by: outcome.by }) }], steps: [] })
    })
  }

  // Opens the connection at once; messages wait until the thread is there.
  request("initialize", { clientInfo: { name: "got6", title: "Got6", version: "1.0.0" } }, "initialize")

  return {
    send(text, id, images) {
      if (run.broken) return false
      const waiting: Waiting = { text, id, ...(images === undefined || images.length === 0 ? {} : { images }) }
      if (!run.ready || run.turnActive) {
        run.queue.push(waiting)
        pumpSteer()
        return true
      }
      // A picture gone already: refused outright, so the sender hears it and nothing is queued.
      if (missingPicture(waiting) !== null) return false
      return startTurn(waiting)
    },
    steerNow: steerOwn,
    // A space's new mode from the next turn on: only the turn's sandbox differs between modes (the approval policy is
    // the same). A mode that may write needs the thread's folder confirmed. A turn already running
    // keeps its sandbox. { type: "readOnly" } is SandboxPolicy::ReadOnly in v2/permissions.rs (not tried on the real CLI).
    setMode(mode) {
      // The lead's turns stay held whatever the mode; its run-command tool reads the mode itself.
      if (lead) return true
      if (run.broken || wanted === null) return false
      const next = CODEX_MODES[mode]
      if (next.approval !== wanted.approval) return false
      const write = turnSandbox(next, turnConfig, rootsNow())
      if (write !== null && !cwdConfirmed) return false
      wanted = next
      sandboxPolicy = write ?? (wroteTurn ? { type: "readOnly" } : null)
      return true
    },
    readLine(raw) {
      let message: unknown
      try {
        message = JSON.parse(raw)
      } catch {
        return EMPTY
      }
      if (!isRecord(message)) return EMPTY
      const { id, method } = message
      const params = isRecord(message.params) ? message.params : {}
      const hasId = typeof id === "number" || typeof id === "string"
      if (hasId && typeof method === "string") {
        onRequest(id, method, params)
        return EMPTY
      }
      if (typeof id === "number" && method === undefined) return onResponse(id, message)
      if (typeof method === "string") return onNotification(method, params)
      return EMPTY
    },
  }
}

// Every field of each approval request (CommandExecutionRequestApprovalParams, FileChangeRequestApprovalParams in v2/item.rs;
// PermissionsRequestApprovalParams in v2/permissions.rs). A request with any other field is declined unseen: it might
// grant something the card can't show.
const COMMAND_FIELDS = new Set(["kind", "threadId", "turnId", "itemId", "startedAtMs", "approvalId", "environmentId", "reason", "networkApprovalContext", "command", "cwd", "commandActions", "additionalPermissions", "proposedExecpolicyAmendment", "proposedNetworkPolicyAmendments", "availableDecisions"])
const FILE_FIELDS = new Set(["threadId", "turnId", "itemId", "startedAtMs", "reason", "grantRoot"])
const PERMISSION_FIELDS = new Set(["threadId", "turnId", "itemId", "environmentId", "startedAtMs", "cwd", "reason", "permissions"])
// CommandExecutionApprovalKind.
const COMMAND_KINDS = new Set(["command", "humanCommand", "writeStdin"])
// RequestPermissionProfile / AdditionalPermissionProfile, AdditionalNetworkPermissions, AdditionalFileSystemPermissions.
const PROFILE_FIELDS = new Set(["network", "fileSystem"])
const NETWORK_FIELDS = new Set(["enabled"])
const FILE_SYSTEM_FIELDS = new Set(["read", "write", "globScanMaxDepth", "entries"])

// An MCP tool call that needs approval (McpServerElicitationRequestParams; seen with codex 0.178.0). Any other field,
// mode or kind is declined unseen.
export const ELICITATION_METHOD = "mcpServer/elicitation/request"
const ELICITATION_FIELDS = new Set(["threadId", "turnId", "serverName", "environmentId", "mode", "message", "requestedSchema", "_meta"])
const ELICITATION_META_FIELDS = new Set(["codex_approval_kind", "tool_name", "tool_description", "tool_params", "tool_params_display", "tool_annotations", "persist"])

// An approval sends an empty form ({type: "object", properties: {}}); one with questions needs more than Allow or Deny.
function asksNothingMore(schema: unknown): boolean {
  if (schema === undefined || schema === null) return true
  return isRecord(schema) && onlyKnown(schema, SCHEMA_FIELDS) && schema.type === "object" && isRecord(schema.properties) && Object.keys(schema.properties).length === 0
}
const SCHEMA_FIELDS = new Set(["type", "properties"])

export const UNKNOWN_REQUEST_NOTE = "Codex asked for something Got6 can't show in full, so it was declined without asking you."

type Refused = { refused: string }

function onlyKnown(value: Record<string, unknown>, known: ReadonlySet<string>): boolean {
  return Object.keys(value).every((key) => known.has(key))
}

function paths(value: unknown): string[] | null {
  if (value === undefined || value === null) return []
  return Array.isArray(value) && value.every((entry) => typeof entry === "string") ? value : null
}

// A permission profile in plain words, one line per thing it grants; null when it has anything unknown.
export function profileLines(profile: unknown): string[] | null {
  if (profile === undefined || profile === null) return []
  if (!isRecord(profile) || !onlyKnown(profile, PROFILE_FIELDS)) return null
  const lines: string[] = []
  const { network, fileSystem } = profile
  if (network !== undefined && network !== null) {
    if (!isRecord(network) || !onlyKnown(network, NETWORK_FIELDS)) return null
    if (network.enabled === true) lines.push("Network access: on")
  }
  if (fileSystem !== undefined && fileSystem !== null) {
    if (!isRecord(fileSystem) || !onlyKnown(fileSystem, FILE_SYSTEM_FIELDS)) return null
    const read = paths(fileSystem.read)
    const write = paths(fileSystem.write)
    if (read === null || write === null) return null
    lines.push(...read.map((path) => `Read: ${path}`), ...write.map((path) => `Write: ${path}`))
    if (fileSystem.entries !== undefined && fileSystem.entries !== null) {
      if (!Array.isArray(fileSystem.entries)) return null
      for (const entry of fileSystem.entries) {
        if (!isRecord(entry) || !onlyKnown(entry, new Set(["path", "access"])) || typeof entry.access !== "string") return null
        lines.push(`${entry.access}: ${JSON.stringify(entry.path)}`)
      }
    }
  }
  return lines
}

// The three approval requests Codex sends, as what the owner's card shows: everything Allow would grant comes first, in
// plain words. Refused when a field is unknown or Allow can't be one approval for this call; null for other requests.
export function approvalAsk(method: string, params: Record<string, unknown>, files: ReadonlyMap<string, string[]> = new Map()): PermissionAsk | Refused | null {
  const refused = { refused: UNKNOWN_REQUEST_NOTE }
  const reason = typeof params.reason === "string" && params.reason.trim() !== "" ? params.reason.trim() : null
  const why = reason === null ? [] : [`Why: ${reason}`]
  if (method === "item/commandExecution/requestApproval") {
    if (!onlyKnown(params, COMMAND_FIELDS)) return refused
    const kind = params.kind ?? "command"
    if (typeof kind !== "string" || !COMMAND_KINDS.has(kind)) return refused
    // Allow answers accept: when Codex doesn't offer it, there is no one-time Allow.
    if (Array.isArray(params.availableDecisions) && !params.availableDecisions.includes("accept")) return refused
    const extra = profileLines(params.additionalPermissions)
    if (extra === null) return refused
    const context = params.networkApprovalContext
    if (context !== undefined && context !== null && !(isRecord(context) && onlyKnown(context, new Set(["host", "protocol"])) && typeof context.host === "string")) return refused
    const network = isRecord(context) ? [`Network: lets it reach ${String(context.host)}${typeof context.protocol === "string" ? ` (${context.protocol})` : ""}`] : []
    const grants = [...network, ...extra.map((line) => `Also grants: ${line}`)]
    const command = typeof params.command === "string" ? params.command : ""
    const what = kind === "writeStdin" ? [`Input to a running command: ${command}`] : [command]
    const cwd = typeof params.cwd === "string" ? [`In: ${params.cwd}`] : []
    return { toolName: "Command", description: wholeText([...grants, ...what, ...cwd, ...why].filter((part) => part !== "").join("\n\n")) }
  }
  if (method === "item/fileChange/requestApproval") {
    if (!onlyKnown(params, FILE_FIELDS)) return refused
    if (params.grantRoot !== undefined && params.grantRoot !== null && typeof params.grantRoot !== "string") return refused
    const itemId = boundedId(params.itemId)
    const changed = itemId === null ? [] : (files.get(itemId) ?? [])
    const root = typeof params.grantRoot === "string" ? [`Allow also lets it write anything in ${params.grantRoot} for the rest of this session.`] : []
    return { toolName: "File change", description: wholeText([...root, ...changed, ...why].join("\n\n")) }
  }
  if (method === ELICITATION_METHOD) {
    const meta = params._meta
    if (!onlyKnown(params, ELICITATION_FIELDS) || params.mode !== "form" || !isRecord(meta) || !onlyKnown(meta, ELICITATION_META_FIELDS)) return refused
    if (!asksNothingMore(params.requestedSchema)) return refused
    if (meta.codex_approval_kind !== "mcp_tool_call" || typeof params.serverName !== "string" || typeof meta.tool_name !== "string") return refused
    const about = typeof meta.tool_description === "string" && meta.tool_description.trim() !== "" ? [meta.tool_description.trim()] : []
    const asked = typeof params.message === "string" && params.message.trim() !== "" ? [`Codex says: ${params.message.trim()}`] : []
    const given = meta.tool_params === undefined || meta.tool_params === null ? [] : [`Arguments:\n${json(meta.tool_params)}`]
    return { toolName: `${params.serverName}: ${meta.tool_name}`, description: wholeText([`MCP server: ${params.serverName}\nTool: ${meta.tool_name}`, ...about, ...asked, ...given].join("\n\n")) }
  }
  if (method === "item/permissions/requestApproval") {
    if (!onlyKnown(params, PERMISSION_FIELDS)) return refused
    const lines = profileLines(params.permissions)
    if (lines === null) return refused
    const cwd = typeof params.cwd === "string" ? [`In: ${params.cwd}`] : []
    return { toolName: "Permissions", description: wholeText([`For this turn:\n${lines.length === 0 ? "nothing" : lines.join("\n")}`, ...cwd, ...why].join("\n\n")) }
  }
  return null
}

// Allow is one approval for this call only (accept, never acceptForSession; or the asked permissions for this turn);
// Deny declines and the turn goes on.
export function approvalAnswer(method: string, params: Record<string, unknown>, allow: boolean): Record<string, unknown> {
  // This call only: nothing that persists (no _meta, so no "session" or "always").
  if (method === ELICITATION_METHOD) return { action: allow ? "accept" : "decline", content: null, _meta: null }
  if (method === "item/permissions/requestApproval") return { permissions: allow && isRecord(params.permissions) ? params.permissions : {}, scope: "turn" }
  return { decision: allow ? "accept" : "decline" }
}

export const CODEX_NO_GUIDANCE_NOTE = "Got6's working rules were left out: Codex did not say what your own developer_instructions are."

export const CODEX_HEADLESS = {
  command: "codex",
  resumes: true,
  launch: () => codexLaunch(),
  args: codexArgs,
  modeArgs: codexModeArgs,
  mergeArgs: codexMergeArgs,
  dirArgs: codexDirArgs,
  dirsIn: codexDirsIn,
  session: createCodexSession,
  takesGuidance: true,
  guidanceAtStartOnly: true,
  reportsPickup: true,
  answersById: true,
  mcp: { args: codexMcpArgs, agentTools: true },
  savesNotebookBeforeCompaction: true,
  heldLeadArgs: codexHeldLeadArgs,
  accountEnv: codexAccountEnv,
  defaultAccountFolder: codexHome,
  login: CODEX_LOGIN,
  authStatus: CODEX_AUTH_STATUS,
  accountFolderLabel: codexAccountFolderLabel,
  accountNote: codexAccountNote,
  accountFollowsSession: true,
  search: { args: codexSearchArgs, session: createCodexSearch },
} satisfies HeadlessAgent
