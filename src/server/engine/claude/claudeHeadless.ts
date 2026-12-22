import { boundedText, type ActivityStep, type ToolCategory } from "../../../shared/activity.js"
import { isRecord } from "../../../shared/guards.js"
import { boundedItems } from "../../../shared/stepItems.js"
import type { StepItem } from "../../../shared/types.js"
import { sourcesFromServers } from "../../../shared/connections.js"
import type { PermissionMode } from "../../../shared/permissionMode.js"
import { SETTING_DEFAULTS } from "../../../shared/got6Settings.js"
import type { HeadlessAgent, HeadlessEvent, HeadlessLine, LimitWindow, PermissionAsk, TokenSettings } from "../headless.js"
import { deniedAction } from "../deniedAction.js"
import type { DeniedBy, DeniedCall } from "../deniedNote.js"
import { helperName, plainLine } from "../helperName.js"
import { SHELL_HELPER_TYPE } from "../subagents.js"
import { claudeConfigDir } from "./claudeCommands.js"
import { claudeProjectKey } from "./transcript.js"
import { CLAUDE_AUTH_STATUS, CLAUDE_LOGIN, claudeAccountFolderLabel } from "./claudeAuth.js"
import { prepareClaudeLeadFolder } from "./claudeLeadFolder.js"
import { refusalEvents, rememberRefusal, withAutoAnswers } from "./refusals.js"
import { claudeInstallHint, claudeLaunch } from "./claudeLaunch.js"
import { claudeAllowRule, claudeAllowRuleArgs } from "./allowRule.js"
import { compactHookSettings, DEFAULT_HOOK_SCRIPTS, deniedHookSettings, queueHookSettings, worktreeHookSettings, type HookScripts } from "./installHook.js"
import { artifactEvents, artifactsServerEvent, CLAUDE_ARTIFACT_ENV, CLAUDE_ARTIFACTS_MISSING_NOTE, claudeArtifactArgs, claudeArtifactsOffReason, rememberPublishCalls } from "./claudeArtifacts.js"
import { LEAD_TOOL_NAMES, mcpToolName, PERMISSION_MCP_SERVER, PERMISSION_MCP_TOOL, PRE_ALLOWED_AGENT_TOOLS, WORKTREE_MCP_TOOL } from "../toolNames.js"

// Claude Code in print mode, reading and writing newline-delimited JSON. Flags: https://code.claude.com/docs/en/cli-reference
// Stream messages: https://code.claude.com/docs/en/headless and https://code.claude.com/docs/en/agent-sdk/typescript
// The space's permission mode is added as --permission-mode (auto by default); what still needs approval is asked through Got6 when it can.
export const CLAUDE_HEADLESS_ARGS: readonly string[] = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export function isClaudeSessionId(id: string): boolean {
  return SESSION_ID.test(id)
}

export function claudeHeadlessArgs(resumeId: string | null, extra: readonly string[]): string[] {
  if (resumeId !== null && !isClaudeSessionId(resumeId)) throw new Error("Not a session id.")
  return [...CLAUDE_HEADLESS_ARGS, ...(resumeId === null ? [] : ["--resume", resumeId]), ...extra]
}

// Documented --permission-mode values: https://code.claude.com/docs/en/cli-reference
const CLAUDE_PERMISSION_MODES: Record<PermissionMode, string> = { auto: "auto", ask: "default", edits: "acceptEdits" }

export function claudePermissionModeArgs(mode: PermissionMode): string[] {
  return ["--permission-mode", CLAUDE_PERMISSION_MODES[mode]]
}

// Claude's own editing tools only; Bash can still change files. https://code.claude.com/docs/en/cli-reference
export function claudeReadOnlyArgs(run?: ReadOnlyRun): string[] {
  const all = ["--disallowedTools", "Edit,Write,NotebookEdit"]
  const memory = run?.lead === true ? claudeLeadMemoryArgs(run.cwd, run.configDir) : null
  return memory ?? all
}

export type ReadOnlyRun = { lead: boolean; cwd?: string | undefined; configDir?: string | undefined }

const MAX_MEMORY_KEY = 200

// The lead's own auto-memory folder: <config dir>/projects/<its cwd, every other character as "-">/memory
// (https://code.claude.com/docs/en/memory). null when a path can't be written safely.
export function claudeLeadMemoryFolder(cwd: string | undefined, configDir: string | undefined): string | null {
  if (cwd === undefined || configDir === undefined || configDir.trim() === "") return null
  const key = claudeProjectKey(cwd.replace(/[\\/]+$/, ""))
  if (key === "" || key.length > MAX_MEMORY_KEY) return null
  return `${configDir.replace(/[\\/]+$/, "")}/projects/${key}/memory`
}

// A read-only lead may write only its memory folder. A deny can't be scoped to "everything but" (Edit and Write share
// Edit(path) rules, and a ! carve-out can't reach an absolute rule), so: NotebookEdit and the desk folder stay denied
// (deny beats allow), file tools refuse every write outside the working directories (blockWritesOutsideWorkingDirectories),
// and only the memory folder is added as a working directory with an Edit allow. autoMemoryDirectory pins the folder,
// so the rule and Claude's own memory cannot disagree. null (the full deny) when a rule can't be written.
export function claudeLeadMemoryArgs(cwd: string | undefined, configDir: string | undefined): string[] | null {
  const folder = claudeLeadMemoryFolder(cwd, configDir)
  const memory = folder === null ? null : claudeReadFolderRule(folder)
  const desk = cwd === undefined ? null : claudeReadFolderRule(cwd.replace(/[\\/]+$/, ""))
  if (folder === null || memory === null || desk === null) return null
  // A memory folder inside the desk would be denied with it.
  if (`${folder}/`.replace(/\\/g, "/").startsWith(`${cwd!.replace(/[\\/]+$/, "").replace(/\\/g, "/")}/`)) return null
  const edit = (rule: string): string => `Edit${rule.slice("Read".length)}`
  const settings = JSON.stringify({ autoMemoryDirectory: folder, permissions: { allow: [edit(memory)], deny: [edit(desk)], blockWritesOutsideWorkingDirectories: true } })
  return ["--disallowedTools", `NotebookEdit,${edit(desk)}`, "--add-dir", folder, "--settings", settings]
}

// An untrusted space: only the owner's user settings (Got6's hooks are there), no project or local settings, so none
// of the repo's hooks, env or .mcp.json servers load ("Exclude project settings entirely with --setting-sources",
// https://code.claude.com/docs/en/mcp). The owner's own MCP servers and claude.ai connectors still load: trust is about
// the repo, not the owner. No --strict-mcp-config: it also drops claude.ai connectors (Claude Code 2.1.346 says so:
// "claude.ai connectors are not loaded ... MCP servers are restricted to explicitly passed config"). Checked against a
// real claude 2.1.346: with --setting-sources user a repo's .mcp.json server is gone and a user-scope one stays.
export function claudeUntrustedArgs(): string[] {
  return ["--setting-sources", "user"]
}

// --add-dir grants file access to another folder for this run only, so it is passed again on each resume.
export function claudeAddDirArgs(folders: readonly string[]): string[] {
  return folders.flatMap((folder) => ["--add-dir", folder])
}

// The guard and enter hooks for this run only, as inline settings: https://code.claude.com/docs/en/cli-reference (--settings).
export function claudeWorktreeHookArgs(scripts: Pick<HookScripts, "guard" | "worktree"> = DEFAULT_HOOK_SCRIPTS): string[] {
  return ["--settings", worktreeHookSettings(scripts)]
}

// The notebook-at-compaction hook, for every run; merged with the worktree hooks by claudeMergeArgs.
export function claudeCompactHookArgs(): string[] {
  return ["--settings", compactHookSettings()]
}

// The hook that asks the owner when Auto mode blocks a call, for every run; merged like the others.
export function claudeDeniedHookArgs(): string[] {
  return ["--settings", deniedHookSettings()]
}

// The heavy-command queue hook, for runs started while the Settings switch is on; merged like the others.
export function claudeQueueHookArgs(): string[] {
  return ["--settings", queueHookSettings()]
}

// Got6's worktree tool as Claude names an MCP tool, pre-allowed for runs in a plain space folder.
export const CLAUDE_WORKTREE_TOOL = `mcp__${PERMISSION_MCP_SERVER}__${WORKTREE_MCP_TOOL}`

export function claudeFolderSpaceArgs(): string[] {
  return ["--allowedTools", mcpToolName(WORKTREE_MCP_TOOL)]
}

// The Lead desk's lead: its read-only tools on Got6's MCP server, pre-allowed for its runs only.
export function claudeLeadArgs(): string[] {
  return ["--allowedTools", LEAD_TOOL_NAMES.map(mcpToolName).join(",")]
}

// Talk mode: stream_event lines with the reply's text as it is written (https://code.claude.com/docs/en/headless,
// "Stream responses in real-time"). Output only: the full assistant and result lines still come, and nothing sent to
// the model changes.
export function claudeDraftArgs(): string[] {
  return ["--include-partial-messages"]
}

// A Read rule for one folder and everything under it, as Claude's permission rules write it
// (https://code.claude.com/docs/en/permissions, Read and Edit): gitignore syntax, "//" for an absolute path, and on
// Windows the POSIX form with the drive in lower case (C:\Users\a becomes //c/Users/a). Read only: no Edit, no --add-dir.
// null for a path it can't write safely (relative, or a comma, which would split the --allowedTools list).
export function claudeReadFolderRule(folder: string): string | null {
  if (folder.includes(",") || folder.includes("\n")) return null
  const drive = /^([A-Za-z]):[\\/]/.exec(folder)
  const posix = drive ? `/${drive[1]!.toLowerCase()}/${folder.slice(3).replace(/\\/g, "/")}` : folder
  if (!posix.startsWith("/")) return null
  const trimmed = posix.replace(/\/+$/, "")
  if (trimmed === "") return null
  // gitignore's special characters stay literal; a leading ! or # would mean something else.
  const escaped = trimmed.replace(/[\\*?[\]!#]/g, "\\$&")
  return `Read(/${escaped}/**)`
}

export function claudeReadFolderArgs(folder: string): string[] {
  const rule = claudeReadFolderRule(folder)
  return rule === null ? [] : ["--allowedTools", rule]
}

// Several --allowedTools (a space's limits and the worktree tool) become one, at the first one's place, values joined by commas.
// A repeated --setting-sources with the same value (an untrusted space with limits that ask for it too) or
// --strict-mcp-config is given once.
export function claudeMergeArgs(args: readonly string[]): string[] {
  const flag = "--allowedTools"
  const values: string[] = []
  const out: string[] = []
  const once = new Set<string>()
  let at = -1
  // Inline --settings JSON from several sources (worktree hooks, compaction hook) becomes one, each event's groups joined.
  const settings: string[] = []
  let settingsAt = -1
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? ""
    const value = args[index + 1]
    if (arg === "--strict-mcp-config") {
      if (!once.has(arg)) out.push(arg)
      once.add(arg)
      continue
    }
    if (arg === "--settings" && value !== undefined) {
      settings.push(value)
      if (settingsAt === -1) {
        settingsAt = out.length
        out.push(arg, "")
      }
      index++
      continue
    }
    if (arg === "--setting-sources" && value !== undefined) {
      const pair = `${arg} ${value}`
      if (!once.has(pair)) out.push(arg, value)
      once.add(pair)
      index++
      continue
    }
    if (arg === flag && value !== undefined) {
      values.push(value)
      if (at === -1) {
        at = out.length
        out.push(flag, "")
      }
      index++
      continue
    }
    out.push(arg)
  }
  if (at !== -1) out[at + 1] = values.join(",")
  if (settingsAt !== -1) out[settingsAt + 1] = mergeInlineSettings(settings)
  return out
}

// Inline settings JSON joined into one: each hook event keeps every source's groups, in order. Not JSON: the last one stays.
export function mergeInlineSettings(values: readonly string[]): string {
  if (values.length === 1) return values[0] ?? ""
  const hooks: Record<string, unknown[]> = {}
  const rest: Record<string, unknown> = {}
  const permissions: Record<string, unknown> = {}
  for (const value of values) {
    let parsed: unknown
    try {
      parsed = JSON.parse(value)
    } catch {
      return values.at(-1) ?? ""
    }
    if (!isRecord(parsed)) return values.at(-1) ?? ""
    for (const [key, item] of Object.entries(parsed)) {
      // permissions: lists (allow, deny, ask) are joined, other keys of the last source win.
      if (key === "permissions" && isRecord(item)) {
        for (const [name, entry] of Object.entries(item)) permissions[name] = Array.isArray(entry) ? [...(Array.isArray(permissions[name]) ? (permissions[name] as unknown[]) : []), ...entry] : entry
        continue
      }
      if (key !== "hooks" || !isRecord(item)) {
        rest[key] = item
        continue
      }
      for (const [event, groups] of Object.entries(item)) hooks[event] = [...(hooks[event] ?? []), ...(Array.isArray(groups) ? groups : [])]
    }
  }
  return JSON.stringify({ ...rest, ...(Object.keys(permissions).length > 0 ? { permissions } : {}), hooks })
}

// Token-saving start arguments. --autocompact (claude --help, 2.1.333: auto, or at least 100k tokens) is for agents only;
// the lead keeps its own window. --append-system-prompt (in claude --help) carries the run's guidance
// (src/shared/agentGuidance.ts); the lead gets none.
const MIN_AUTOCOMPACT = 100_000

// The window Got6 asks for: the owner's context size setting, at least 100k.
function claudeCompactWindow(run: { settings?: TokenSettings }): number {
  return Math.max(MIN_AUTOCOMPACT, run.settings?.contextTokens ?? Number(SETTING_DEFAULTS.handoverTokens))
}

// What Settings' "Lead uses my connectors" does for a Claude lead (see claudeTrimmedLeadArgs), in plain words.
export function claudeLeadConnectorsNote(viaProvider: boolean): string {
  return viaProvider
    ? "This lead runs on a provider, so it has no claude.ai connectors. Off: it also drops the MCP servers from your Claude Code config, its helpers too, and hands that work to agents. Only while Trimmed lead is on. Applies at the lead's next start."
    : "On: the lead and its helpers keep your claude.ai connectors and MCP servers. Off: only Got6's own tools, and it hands connector work to agents; each turn costs a little less. Only while Trimmed lead is on. Applies at the lead's next start."
}

// A trimmed lead (Settings, on by default): https://code.claude.com/docs/en/cli-reference. --setting-sources user drops
// project and local settings; --disable-slash-commands drops all skills and commands. It keeps the owner's claude.ai
// connectors and MCP servers unless Settings' "Lead uses my connectors" is off: then --strict-mcp-config keeps only the
// servers given with --mcp-config (Got6's own) and drops .mcp.json, ~/.claude.json, plugin servers and claude.ai
// connectors, and ENABLE_CLAUDEAI_MCP_SERVERS=false (https://code.claude.com/docs/en/mcp, in claudeTokenEnv) makes sure.
export function claudeTrimmedLeadArgs(connectors = true): string[] {
  return [...(connectors ? [] : ["--strict-mcp-config"]), "--setting-sources", "user", "--disable-slash-commands"]
}

// Built-in tools Got6 never uses, for the lead and agents: each one's schema is re-sent on every call (Workflow alone is
// about 24 KB). AskUserQuestion: Got6 has ask_owner. Nothing in Got6 names or parses any of them. They go in the inline
// settings' permissions.deny, not a second --disallowedTools flag, so they add to the read-only and desk denies instead
// of racing them (settings sources merge their deny lists).
export const CLAUDE_UNUSED_TOOLS = ["Workflow", "AskUserQuestion", "ScheduleWakeup", "ReportFindings", "ShareOnboardingGuide"] as const

function inlineSettings(run: { lead: boolean; cwd?: string }): string {
  const allow = run.lead ? claudeLeadNotesRules(run.cwd) : []
  return JSON.stringify({ idleCompaction: false, permissions: { ...(allow.length === 0 ? {} : { allow }), deny: [...CLAUDE_UNUSED_TOOLS] } })
}

const trimmedLead = (run: { lead?: boolean; settings?: TokenSettings }): boolean => run.lead === true && run.settings?.leadTrimmed !== false
const leadWithoutConnectors = (run: { lead?: boolean; settings?: TokenSettings }): boolean => trimmedLead(run) && run.settings?.leadConnectors === false

// The lead's notes permission for inline settings, which have no project root: the desk folder as an absolute path.
// A trimmed lead does not load the desk's own .claude/settings.json, so this is how it gets the rule too.
export function claudeLeadNotesRules(cwd: string | undefined): string[] {
  const read = cwd === undefined ? null : claudeReadFolderRule(`${cwd.replace(/[\\/]+$/, "")}/notes`)
  if (read === null) return []
  const rest = read.slice("Read".length)
  return [`Edit${rest}`, `Write${rest}`]
}

export function claudeTokenArgs(run: { lead: boolean; settings?: TokenSettings; guidance?: string; cwd?: string }): string[] {
  // idleCompaction false: no summary written while an agent is idle (it only applies to interactive sessions today; this is for later versions). Inline for this run, the owner's settings are not read.
  const guidance = run.lead ? "" : (run.guidance ?? "")
  return [...(run.lead ? [] : ["--autocompact", String(claudeCompactWindow(run))]), ...(guidance === "" ? [] : ["--append-system-prompt", guidance]), "--settings", inlineSettings(run), ...(trimmedLead(run) ? claudeTrimmedLeadArgs(!leadWithoutConnectors(run)) : [])]
}

// https://code.claude.com/docs/en/model-config: Claude compacts about 33k tokens below its window.
export const CLAUDE_COMPACT_MARGIN = 33_000

// Where an agent run compacts: the window less the margin. A valid CLAUDE_CODE_AUTO_COMPACT_WINDOW in Got6's own
// environment beats --autocompact, so it is the window then. The lead gets no flag, so its point is not known (null).
export function claudeCompactionPoint(run: { lead: boolean; settings?: TokenSettings }, env: Readonly<Record<string, string | undefined>> = process.env): number | null {
  if (run.lead) return null
  const fromEnv = Number(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW)
  const window = Number.isInteger(fromEnv) && fromEnv >= MIN_AUTOCOMPACT ? fromEnv : claudeCompactWindow(run)
  return window - CLAUDE_COMPACT_MARGIN
}

// Environment defaults, each from https://code.claude.com/docs/en/env-vars:
// CLAUDE_CODE_SUBAGENT_MODEL: default model for sub-agents; a model Claude passes on the Agent call wins over it.
// CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: the Agent tool refuses a new sub-agent past this many (v2.1.217+).
// CLAUDE_CODE_PROMPT_CACHE_TTL: the owner's cache TTL for the conversation (v2.1.242+).
// CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL: always 5m for sub-agents (v2.1.242+). A 1h cache write costs 2x base input and
// a 5m one 1.25x, and a sub-agent rarely sits idle for 5 minutes between its own calls.
export const SUBAGENT_CACHE_TTL = "5m"

export function claudeTokenEnv(run: { lead?: boolean; settings?: TokenSettings } = {}): Record<string, string> {
  const settings = run.settings
  const ttl = settings?.cacheTtl ?? String(SETTING_DEFAULTS.cacheTtl)
  return {
    CLAUDE_CODE_SUBAGENT_MODEL: settings?.subagentModel ?? String(SETTING_DEFAULTS.subagentModel),
    CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: String(settings?.helperCap ?? SETTING_DEFAULTS.helperCap),
    CLAUDE_CODE_PROMPT_CACHE_TTL: ttl,
    CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL: SUBAGENT_CACHE_TTL,
    // API-key, Bedrock and provider runs get the 1h cache only on request; the two TTL variables above win where they are understood (v2.1.242+), this covers older versions.
    ...(ttl === "1h" ? { ENABLE_PROMPT_CACHING_1H: "1" } : {}),
    // https://code.claude.com/docs/en/env-vars: no reminders to check on background helpers (unset means none; this blanks an inherited schedule).
    CLAUDE_CODE_WORKER_CHECKIN_SCHEDULE: "",
    // A lead with its connectors off loads none of the owner's claude.ai connectors.
    ...(leadWithoutConnectors(run) ? { ENABLE_CLAUDEAI_MCP_SERVERS: "false" } : {}),
  }
}

// https://code.claude.com/docs/en/memory: with this set, CLAUDE.md files in --add-dir folders load too.
export const CLAUDE_FOLDER_SPACE_ENV: Readonly<Record<string, string>> = { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" }

// messageId: the message's uuid. Claude Code echoes it as user_message_uuid(s) on the turn that answers it, so Got6 can
// tell which turn answers which message (https://code.claude.com/docs/en/agent-sdk/typescript#user_message_uuid). A
// message picked up mid-turn may be named only on the result; takenEvents below says when it was picked up. Older versions
// echo nothing.
export function claudeUserLine(text: string, messageId?: string): string {
  return `${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] }, parent_tool_use_id: null, ...(messageId === undefined ? {} : { uuid: messageId }) })}\n`
}

// The message ids a main-conversation frame says its turn answers: user_message_uuids, else user_message_uuid.
export function answeredIds(line: Record<string, unknown>): string[] | null {
  if (line.parent_tool_use_id !== null && line.parent_tool_use_id !== undefined) return null
  const many = Array.isArray(line.user_message_uuids) ? line.user_message_uuids.filter((id): id is string => typeof id === "string") : []
  if (many.length > 0) return many.slice(0, 64)
  return typeof line.user_message_uuid === "string" ? [line.user_message_uuid] : null
}

function answeringEvents(line: Record<string, unknown>): HeadlessEvent[] {
  const ids = answeredIds(line)
  return ids === null ? [] : [{ kind: "answering", ids }]
}

// command_lifecycle names a message by its uuid as it goes queued, started, completed. "started" comes when Claude Code
// takes the message in: at once when idle, between tool calls when it is working. Seen in real runs of 2.1.348, with no
// extra flag; not in the docs as far as we know, so a version without it simply reports nothing here.
function takenEvents(line: Record<string, unknown>): HeadlessEvent[] {
  return line.state === "started" && typeof line.command_uuid === "string" ? [{ kind: "taken", ids: [line.command_uuid] }] : []
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null
}

function deniedCalls(value: unknown): ({ toolUseId: string } & DeniedCall)[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.tool_use_id !== "string" || typeof entry.tool_name !== "string") return []
    const command = entry.tool_name === "Bash" && isRecord(entry.tool_input) ? entry.tool_input.command : undefined
    const action = typeof command === "string" ? deniedAction(command) : null
    // auto_mode_unchecked: auto mode could not check the call, so Claude Code denied it.
    return [{ toolUseId: entry.tool_use_id, toolName: entry.tool_name, ...(action === null ? {} : { action }), ...(typeof entry.auto_mode_unchecked === "string" ? { by: "agent" as const } : {}) }]
  })
}

// The turn's tokens from the result line: input, output and cache writes; cache reads are left out.
function spentTokens(value: unknown): number | null {
  if (!isRecord(value)) return null
  return count(value.input_tokens) + count(value.output_tokens) + count(value.cache_creation_input_tokens)
}

function contextWindows(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {}
  const sizes: Record<string, number> = {}
  for (const [model, usage] of Object.entries(value)) {
    if (isRecord(usage) && typeof usage.contextWindow === "number" && usage.contextWindow > 0) sizes[model] = usage.contextWindow
  }
  return sizes
}

const MAX_NOW = 120

interface TodoCounts {
  open: number
  done: number
  total: number
  now?: string
  items: StepItem[]
}

// The list line: the step as planned (content), else its running form.
function itemText(todo: Record<string, unknown>): string {
  return typeof todo.content === "string" && todo.content.trim() ? todo.content : typeof todo.activeForm === "string" ? todo.activeForm : ""
}

function itemState(status: unknown): StepItem["state"] {
  return status === "completed" ? "done" : status === "in_progress" ? "now" : "open"
}

function stepText(todo: Record<string, unknown>): string | undefined {
  const text = typeof todo.activeForm === "string" && todo.activeForm.trim() ? todo.activeForm : typeof todo.content === "string" ? todo.content : ""
  return text.trim() === "" ? undefined : text.trim().slice(0, MAX_NOW)
}

// Steps in the last TodoWrite call of a message (open = pending or in progress); null when it has none.
function todoCounts(content: unknown): TodoCounts | null {
  if (!Array.isArray(content)) return null
  let counts: TodoCounts | null = null
  for (const block of content) {
    if (!isRecord(block) || block.type !== "tool_use" || block.name !== "TodoWrite" || !isRecord(block.input) || !Array.isArray(block.input.todos)) continue
    const todos = block.input.todos.filter(isRecord)
    const active = todos.find((todo) => todo.status === "in_progress")
    const now = active === undefined ? undefined : stepText(active)
    counts = {
      open: todos.filter((todo) => todo.status === "pending" || todo.status === "in_progress").length,
      done: todos.filter((todo) => todo.status === "completed").length,
      total: todos.length,
      ...(now === undefined ? {} : { now }),
      items: boundedItems(todos.map((todo) => ({ text: itemText(todo), state: itemState(todo.status) }))),
    }
  }
  return counts
}

// Fallback for Claude Code's TaskCreate / TaskUpdate: tasks per session, numbered from 1 in the order created.
// Bounded, in memory; ids are assumed to count up from 1.
const MAX_TASK_SESSIONS = 50
const MAX_TASKS = 50
const taskLists = new Map<string, { text: string; subject: string; status: string }[]>()

function taskCounts(sessionId: unknown, content: unknown): TodoCounts | null {
  if (typeof sessionId !== "string" || !Array.isArray(content)) return null
  let touched = false
  const tasks = taskLists.get(sessionId) ?? []
  for (const block of content) {
    if (!isRecord(block) || block.type !== "tool_use" || !isRecord(block.input)) continue
    if (block.name === "TaskCreate" && tasks.length < MAX_TASKS) {
      const text = stepText({ activeForm: block.input.activeForm, content: block.input.subject })
      if (text !== undefined) tasks.push({ text, subject: itemText({ content: block.input.subject, activeForm: text }), status: "pending" })
      touched = true
    } else if (block.name === "TaskUpdate" && typeof block.input.status === "string") {
      const task = tasks[Number(block.input.taskId) - 1]
      if (task !== undefined) task.status = block.input.status
      touched = true
    }
  }
  if (!touched || tasks.length === 0) return null
  taskLists.delete(sessionId)
  taskLists.set(sessionId, tasks)
  for (const oldest of taskLists.keys()) {
    if (taskLists.size <= MAX_TASK_SESSIONS) break
    taskLists.delete(oldest)
  }
  const live = tasks.filter((task) => task.status !== "deleted")
  const active = live.find((task) => task.status === "in_progress")
  return {
    open: live.filter((task) => task.status === "pending" || task.status === "in_progress").length,
    done: live.filter((task) => task.status === "completed").length,
    total: live.length,
    ...(active === undefined ? {} : { now: active.text }),
    items: boundedItems(live.map((task) => ({ text: task.subject, state: itemState(task.status) }))),
  }
}

function assistantEvents(line: Record<string, unknown>): HeadlessEvent[] {
  // A helper's messages carry the id of the tool call that started it.
  if (typeof line.parent_tool_use_id === "string" || !isRecord(line.message)) return []
  const { content, usage } = line.message
  const events: HeadlessEvent[] = []
  const text = Array.isArray(content)
    ? content.flatMap((block) => (isRecord(block) && block.type === "text" && typeof block.text === "string" ? [block.text] : [])).join("\n")
    : ""
  if (text.trim()) events.push({ kind: "text", text })
  const todos = todoCounts(content) ?? taskCounts(line.session_id, content)
  if (todos !== null) events.push({ kind: "todos", ...todos })
  if (isRecord(usage)) {
    const inputTokens = count(usage.input_tokens) + count(usage.cache_creation_input_tokens) + count(usage.cache_read_input_tokens)
    events.push({ kind: "context", inputTokens, outputTokens: count(usage.output_tokens) })
  }
  return events
}

const MAX_TOOL_NAME = 200
const MAX_ID = 200

function boundedId(value: unknown): string | null {
  return typeof value === "string" && value !== "" && value.length <= MAX_ID ? value : null
}

// Tool results in the main conversation: a helper started in the foreground is done when its call has a result.
function userEvents(line: Record<string, unknown>): HeadlessEvent[] {
  if (line.parent_tool_use_id !== null && line.parent_tool_use_id !== undefined) return []
  if (!isRecord(line.message) || !Array.isArray(line.message.content)) return []
  const ids = line.message.content.flatMap((block) => (isRecord(block) && block.type === "tool_result" && boundedId(block.tool_use_id) !== null ? [String(block.tool_use_id)] : []))
  return ids.length > 0 ? [{ kind: "toolResults", toolUseIds: ids }] : []
}

// Agent calls by tool use id, so a helper can be named by its call's input (AgentInput: description, subagent_type).
// Ids are unique, so one bounded map serves every run.
const MAX_AGENT_CALLS = 200
const agentCalls = new Map<string, { description: unknown; type: unknown; model: unknown }>()

function rememberAgentCalls(line: Record<string, unknown>): void {
  if (line.type !== "assistant") return
  for (const block of contentBlocks(line)) {
    if (!isRecord(block) || block.type !== "tool_use" || (block.name !== "Agent" && block.name !== "Task") || !isRecord(block.input)) continue
    const id = boundedId(block.id)
    if (id === null) continue
    agentCalls.set(id, { description: block.input.description, type: block.input.subagent_type, model: block.input.model })
    for (const oldest of agentCalls.keys()) {
      if (agentCalls.size <= MAX_AGENT_CALLS) break
      agentCalls.delete(oldest)
    }
  }
}

// File-writing calls by tool use id, helpers' too, so a call that succeeds reports its file.
const writeCalls = new Map<string, string>()

function rememberWriteCalls(line: Record<string, unknown>): void {
  if (line.type !== "assistant") return
  for (const block of contentBlocks(line)) {
    if (!isRecord(block) || block.type !== "tool_use" || typeof block.name !== "string" || !CLAUDE_WRITE_TOOLS.has(block.name) || !isRecord(block.input)) continue
    const id = boundedId(block.id)
    const file = block.input.file_path
    if (id === null || typeof file !== "string" || file === "") continue
    writeCalls.set(id, file)
    for (const oldest of writeCalls.keys()) {
      if (writeCalls.size <= MAX_AGENT_CALLS) break
      writeCalls.delete(oldest)
    }
  }
}

// The files of write calls that came back without an error.
function wroteEvents(line: Record<string, unknown>): HeadlessEvent[] {
  if (line.type !== "user") return []
  const paths = contentBlocks(line).flatMap((block) => {
    if (!isRecord(block) || block.type !== "tool_result" || block.is_error === true) return []
    const id = boundedId(block.tool_use_id)
    const file = id === null ? undefined : writeCalls.get(id)
    if (id !== null) writeCalls.delete(id)
    return file === undefined ? [] : [file]
  })
  return paths.length > 0 ? [{ kind: "wrote", paths }] : []
}

// The call's short description and chosen model; never the prompt.
const MAX_TASK = 80
const MAX_TYPE = 30
function helperExtras(line: Record<string, unknown>, toolUseId: string | null): { task?: string; model?: string; type?: string } {
  const call = toolUseId === null ? undefined : agentCalls.get(toolUseId)
  const raw = typeof call?.description === "string" ? call.description : typeof line.description === "string" ? line.description : ""
  const task = plainLine(raw, MAX_TASK)
  const model = typeof call?.model === "string" && call.model.trim() !== "" && call.model.length <= 100 ? call.model.trim() : ""
  const type = typeof call?.type === "string" ? plainLine(call.type, MAX_TYPE) : ""
  return { ...(task ? { task } : {}), ...(model ? { model } : {}), ...(type ? { type } : {}) }
}

function startedHelperName(line: Record<string, unknown>, toolUseId: string | null): string {
  const call = toolUseId === null ? undefined : agentCalls.get(toolUseId)
  const type = typeof call?.type === "string" ? call.type : ""
  return helperName(call?.description, helperName(line.description, type)) || "sub-agent"
}

// Task events, documented as SDKTaskStartedMessage, SDKTaskUpdatedMessage and SDKTaskNotificationMessage. Only subagents count.
function taskEvents(line: Record<string, unknown>): HeadlessEvent[] {
  const helperId = boundedId(line.task_id)
  if (helperId === null) return []
  if (line.subtype === "task_started") {
    if (line.task_type === "local_bash" && line.is_backgrounded === true && line.ambient !== true) return [{ kind: "helperStart", helperId, toolUseId: null, name: "background job", background: true, type: SHELL_HELPER_TYPE }]
    if (line.task_type !== "local_agent" || line.ambient === true) return []
    const toolUseId = boundedId(line.tool_use_id)
    return [{ kind: "helperStart", helperId, toolUseId, name: startedHelperName(line, toolUseId), background: line.is_backgrounded === true, ...helperExtras(line, toolUseId) }]
  }
  if (line.subtype === "task_updated" && isRecord(line.patch)) {
    const { status, is_backgrounded: background } = line.patch
    const ended = status === "completed" || status === "failed" || status === "killed"
    return [{ kind: "helperUpdate", helperId, background: typeof background === "boolean" ? background : null, ended }]
  }
  if (line.subtype === "task_notification") return [{ kind: "helperUpdate", helperId, background: null, ended: true }]
  return []
}

const LIMIT_WINDOWS: Readonly<Record<string, LimitWindow>> = { five_hour: "fiveHour", seven_day: "sevenDay" }

// SDKRateLimitEvent: the status, and on a refusal the reset. Its unit is not documented: seconds, as seen, or ms.
// Extra usage paying for it means the agent goes on, so that is only a warning.
function rateLimitEvents(line: Record<string, unknown>): HeadlessEvent[] {
  if (!isRecord(line.rate_limit_info)) return []
  const status = line.rate_limit_info.status
  if (status === "allowed") return [{ kind: "rateLimit", status: "allowed" }]
  if (status === "allowed_warning") return [{ kind: "rateLimit", status: "warning" }]
  if (status === "rejected") {
    const { resetsAt, rateLimitType, isUsingOverage } = line.rate_limit_info
    if (isUsingOverage === true) return [{ kind: "rateLimit", status: "warning" }]
    const at = typeof resetsAt === "number" && Number.isFinite(resetsAt) && resetsAt > 0 ? Math.round(resetsAt > 1e12 ? resetsAt : resetsAt * 1000) : null
    const type = typeof rateLimitType === "string" ? rateLimitType : ""
    const window = LIMIT_WINDOWS[type] ?? (type.startsWith("seven_day") ? "sevenDay" : undefined)
    return [{ kind: "rateLimit", status: "rejected", ...(at === null ? {} : { resetsAt: at }), ...(window === undefined ? {} : { window }) }]
  }
  return []
}

// Partial messages (--include-partial-messages): the API's stream events, main conversation only. A new message starts
// a fresh draft; text deltas add to it; a later text block in the same message starts on a new line, as the whole
// assistant message joins them. Everything else (tool input, thinking, stops) gives none.
function draftEvents(line: Record<string, unknown>): HeadlessEvent[] {
  if ((line.parent_tool_use_id !== null && line.parent_tool_use_id !== undefined) || !isRecord(line.event)) return []
  const event = line.event
  if (event.type === "message_start") return [{ kind: "draft", text: "", fresh: true }]
  if (event.type === "content_block_start" && isRecord(event.content_block) && event.content_block.type === "text" && typeof event.index === "number" && event.index > 0) return [{ kind: "draft", text: "\n", fresh: false }]
  if (event.type !== "content_block_delta" || !isRecord(event.delta) || event.delta.type !== "text_delta" || typeof event.delta.text !== "string") return []
  return event.delta.text === "" ? [] : [{ kind: "draft", text: event.delta.text, fresh: false }]
}

// One stdout line to events; anything unknown or malformed gives none.
export function parseClaudeLine(raw: string): HeadlessEvent[] {
  return readClaudeLine(raw).events
}

const CLAUDE_AI_CONNECTOR = /^claude\.ai\b/i

function connectorEvents(servers: readonly unknown[]): HeadlessEvent[] {
  return [{ kind: "connectors", all: sourcesFromServers(servers), own: sourcesFromServers(servers, { exclude: CLAUDE_AI_CONNECTOR }) }]
}

// A fresh connector report once they have settled: Claude Code's mcp_status control request, as the Agent SDK's
// mcpServerStatus() sends it (@anthropic-ai/claude-agent-sdk 0.3.346; the answer is a control_response whose
// response.mcpServers has the same name and status as the init line's mcp_servers). Status values:
// https://code.claude.com/docs/en/agent-sdk/typescript#mcpserverstatus. Only answers to Got6's own ids are read.
const MCP_STATUS_ID = "got6-mcp-status-"

export function claudeConnectorCheckLine(count: number): string {
  return `${JSON.stringify({ type: "control_request", request_id: `${MCP_STATUS_ID}${count}`, request: { subtype: "mcp_status" } })}\n`
}

function mcpStatusServers(line: Record<string, unknown>): unknown[] | null {
  const response = line.response
  if (line.type !== "control_response" || !isRecord(response) || response.subtype !== "success") return null
  if (typeof response.request_id !== "string" || !response.request_id.startsWith(MCP_STATUS_ID) || !isRecord(response.response)) return null
  const servers = response.response.mcpServers
  return Array.isArray(servers) ? servers : null
}

// Got6 itself was started with claude.ai connectors turned off (https://code.claude.com/docs/en/mcp), so every
// Claude Code agent it starts goes without them; null when it wasn't.
export function claudeConnectorsOffNote(env: Readonly<Record<string, string | undefined>>): string | null {
  const value = env.ENABLE_CLAUDEAI_MCP_SERVERS?.trim().toLowerCase()
  return value === "false" || value === "0" ? "Got6 was started with ENABLE_CLAUDEAI_MCP_SERVERS turned off, so its Claude Code agents get no claude.ai connectors. Start Got6 without it." : null
}

// A live permission mode change: the set_permission_mode control request (Agent SDK setPermissionMode(), "only available
// in streaming input mode", https://code.claude.com/docs/en/agent-sdk/permissions: "takes effect immediately for all
// subsequent tool requests"). Claude Code reads its input in order, so a message written after it runs in the new mode.
// claude -p answers with the mode now in effect, which can differ from the one asked for (its own schema text, 2.1.35x);
// the field is read as response.mode when it is there. An error, or another mode named, means it did not take it.
const MODE_ID = "got6-mode-"

const askedModes = new Map<string, string>()
const MAX_ASKED_MODES = 100

// count: unique across runs (the engine's own count), so an answer is matched to the mode it asked for.
export function claudeModeLine(mode: PermissionMode, count: number): string {
  const id = `${MODE_ID}${count}`
  askedModes.set(id, CLAUDE_PERMISSION_MODES[mode])
  for (const oldest of askedModes.keys()) {
    if (askedModes.size <= MAX_ASKED_MODES) break
    askedModes.delete(oldest)
  }
  return `${JSON.stringify({ type: "control_request", request_id: id, request: { subtype: "set_permission_mode", mode: CLAUDE_PERMISSION_MODES[mode] } })}\n`
}

function modeAnswer(line: Record<string, unknown>): HeadlessEvent | null {
  const response = line.response
  if (line.type !== "control_response" || !isRecord(response) || typeof response.request_id !== "string" || !response.request_id.startsWith(MODE_ID)) return null
  const asked = askedModes.get(response.request_id)
  askedModes.delete(response.request_id)
  if (response.subtype !== "success") return { kind: "modeAnswer", took: false }
  const named = isRecord(response.response) ? response.response.mode : undefined
  return { kind: "modeAnswer", took: named === undefined || (asked !== undefined && named === asked) }
}

function lineEvents(line: Record<string, unknown>): HeadlessEvent[] {
  const fresh = mcpStatusServers(line)
  if (fresh !== null) return connectorEvents(fresh)
  const mode = modeAnswer(line)
  if (mode !== null) return [mode]
  if (line.type === "system" && line.subtype === "init" && typeof line.session_id === "string" && SESSION_ID.test(line.session_id)) {
    const model = stringOrNull(line.model)
    const session: HeadlessEvent = { kind: "session", sessionId: line.session_id, model }
    const commands: HeadlessEvent[] = Array.isArray(line.slash_commands) ? [{ kind: "commands", model, names: line.slash_commands.filter((name): name is string => typeof name === "string") }] : []
    // The agent's own start-up report of its MCP servers, cut down to sources here so no server name travels on.
    // Through an API provider the claude.ai connectors do not work (assumed), so `own` leaves them out.
    const connectors: HeadlessEvent[] = Array.isArray(line.mcp_servers) ? [...connectorEvents(line.mcp_servers), artifactsServerEvent(line.mcp_servers)] : []
    return [session, ...commands, ...connectors]
  }
  if (line.type === "system" && line.subtype === "permission_denied" && typeof line.tool_use_id === "string" && typeof line.tool_name === "string") {
    return [{ kind: "denied", toolUseId: line.tool_use_id, toolName: line.tool_name }]
  }
  if (line.type === "system") return taskEvents(line)
  if (line.type === "command_lifecycle") return takenEvents(line)
  if (line.type === "rate_limit_event") return rateLimitEvents(line)
  if (line.type === "user") return [...userEvents(line), ...refusalEvents(line)]
  if (line.type === "assistant") return [...answeringEvents(line), ...assistantEvents(line)]
  if (line.type === "stream_event") return [...answeringEvents(line), ...draftEvents(line)]
  if (line.type === "result") {
    const sessionId = typeof line.session_id === "string" && SESSION_ID.test(line.session_id) ? line.session_id : null
    const answered = answeredIds(line)
    return [
      {
        kind: "turnEnd",
        replyId: stringOrNull(line.uuid),
        sessionId,
        ok: resultOk(line),
        text: typeof line.result === "string" ? line.result : null,
        denied: deniedCalls(line.permission_denials),
        costUsd: costOf(line.total_cost_usd),
        spentTokens: spentTokens(line.usage),
        contextWindows: contextWindows(line.modelUsage),
        ...(answered === null ? {} : { answered }),
      },
    ]
  }
  return []
}

function resultOk(line: Record<string, unknown>): boolean {
  return line.subtype === "success" && line.is_error !== true
}

function costOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null
}

function countOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null
}

// Tool names as Claude Code calls them: https://code.claude.com/docs/en/settings#tools-available-to-claude
const CATEGORIES = new Map<string, ToolCategory>(Object.entries({
  Bash: "command",
  PowerShell: "command",
  BashOutput: "command",
  KillShell: "command",
  Read: "read",
  NotebookRead: "read",
  Edit: "edit",
  MultiEdit: "edit",
  Write: "edit",
  NotebookEdit: "edit",
  Grep: "search",
  Glob: "search",
  LS: "search",
  WebFetch: "web",
  WebSearch: "web",
  Agent: "helper",
  Task: "helper",
} satisfies Record<string, ToolCategory>))

export function claudeToolCategory(name: string): ToolCategory {
  return CATEGORIES.get(name) ?? "other"
}

function helperOf(line: Record<string, unknown>): string | null {
  return boundedId(line.parent_tool_use_id)
}

function contentBlocks(line: Record<string, unknown>): unknown[] {
  return isRecord(line.message) && Array.isArray(line.message.content) ? line.message.content : []
}

function toolSteps(line: Record<string, unknown>): ActivityStep[] {
  const helper = helperOf(line)
  return contentBlocks(line).flatMap((block): ActivityStep[] => {
    if (!isRecord(block) || block.type !== "tool_use" || typeof block.name !== "string" || block.name === "") return []
    const name = block.name.slice(0, MAX_TOOL_NAME)
    const input = block.input === undefined ? "" : boundedText(JSON.stringify(block.input, null, 2) ?? "")
    return [{ kind: "tool", toolUseId: boundedId(block.id), name, category: claudeToolCategory(name), input, helper }]
  })
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .flatMap((part) => {
      if (!isRecord(part)) return []
      if (part.type === "text" && typeof part.text === "string") return [part.text]
      return typeof part.type === "string" ? [`[${part.type}]`] : []
    })
    .join("\n")
}

function resultSteps(line: Record<string, unknown>): ActivityStep[] {
  const helper = helperOf(line)
  return contentBlocks(line).flatMap((block): ActivityStep[] => {
    if (!isRecord(block) || block.type !== "tool_result") return []
    const toolUseId = boundedId(block.tool_use_id)
    if (toolUseId === null) return []
    return [{ kind: "result", toolUseId, output: boundedText(resultText(block.content)), error: block.is_error === true, helper }]
  })
}

function taskSteps(line: Record<string, unknown>): ActivityStep[] {
  return taskEvents(line).flatMap((event): ActivityStep[] => {
    if (event.kind === "helperStart" && event.type === SHELL_HELPER_TYPE) return []
    if (event.kind === "helperStart") return [{ kind: "helper", helperId: event.helperId, name: event.name, running: true, summary: "" }]
    if (event.kind !== "helperUpdate" || !event.ended) return []
    const summary = typeof line.summary === "string" ? line.summary : isRecord(line.patch) && typeof line.patch.status === "string" ? line.patch.status : ""
    return [{ kind: "helper", helperId: event.helperId, name: "", running: false, summary: boundedText(summary) }]
  })
}

// Cache figures ride on the usage step only when the engine gave them.
function cacheFields(read: number | null, write: number | null): { cacheReadTokens?: number; cacheWriteTokens?: number } {
  return { ...(read === null ? {} : { cacheReadTokens: read }), ...(write === null ? {} : { cacheWriteTokens: write }) }
}

function resultLineSteps(line: Record<string, unknown>): ActivityStep[] {
  const ok = resultOk(line)
  const errors = !ok && Array.isArray(line.errors) ? line.errors.filter((error): error is string => typeof error === "string" && error.trim() !== "") : []
  const usage = isRecord(line.usage) ? line.usage : {}
  return [
    ...errors.map((text): ActivityStep => ({ kind: "error", text: boundedText(text) })),
    { kind: "usage", ok, costUsd: costOf(line.total_cost_usd), inputTokens: countOrNull(usage.input_tokens), outputTokens: countOrNull(usage.output_tokens), durationMs: countOrNull(line.duration_ms), ...cacheFields(countOrNull(usage.cache_read_input_tokens), countOrNull(usage.cache_creation_input_tokens)) },
  ]
}

function lineSteps(line: Record<string, unknown>): ActivityStep[] {
  if (line.type === "assistant") return toolSteps(line)
  if (line.type === "user") return resultSteps(line)
  if (line.type === "result") return resultLineSteps(line)
  if (line.type !== "system") return []
  if (line.subtype === "permission_denied") return typeof line.tool_name === "string" ? [{ kind: "error", text: `Not allowed: ${line.tool_name.slice(0, MAX_TOOL_NAME)}` }] : []
  return taskSteps(line)
}

// One stdout line, parsed once: what Got6 acts on, and the steps for the "What it did" log.
export function readClaudeLine(raw: string): HeadlessLine {
  let line: unknown
  try {
    line = JSON.parse(raw)
  } catch {
    return { events: [], steps: [] }
  }
  if (!isRecord(line)) return { events: [], steps: [] }
  rememberAgentCalls(line)
  rememberWriteCalls(line)
  rememberPublishCalls(line)
  return { events: [...withAutoAnswers(lineEvents(line)), ...wroteEvents(line), ...artifactEvents(line)], steps: lineSteps(line) }
}

// Permission prompts go to an MCP tool on Got6's local endpoint: https://code.claude.com/docs/en/cli-reference (--permission-prompt-tool)
// and the answer format in https://code.claude.com/docs/en/errors#permission-prompt-tool-returned-an-invalid-result
const PROMPT_TOOL_NAME = `mcp__${PERMISSION_MCP_SERVER}__${PERMISSION_MCP_TOOL}`
// The owner decides on what they see, so the call is shown whole; only a very long one is cut, and says so.
const MAX_DESCRIPTION = 8000

function wholeText(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > MAX_DESCRIPTION ? `${trimmed.slice(0, MAX_DESCRIPTION)}\n[cut: ${trimmed.length} characters in all; Deny if unsure]` : trimmed
}
// The input field that best says what a call does, by how common tools name it.
const DESCRIBING_FIELDS = ["command", "file_path", "notebook_path", "path", "url", "pattern", "query", "description", "prompt", "artifact_title"]

export function claudePermissionConfig(url: string, token: string, timeoutMs: number): string {
  return JSON.stringify({ mcpServers: { [PERMISSION_MCP_SERVER]: { type: "http", url, headers: { Authorization: `Bearer ${token}` }, timeout: timeoutMs } } })
}

// ask_owner and record_decision are pre-allowed, so Ask and Edits modes run them without an Allow / Deny first.
const PRE_ALLOWED_TOOLS = PRE_ALLOWED_AGENT_TOOLS.map(mcpToolName)

export function claudePermissionArgs(configFile: string): string[] {
  return ["--mcp-config", configFile, "--permission-prompt-tool", PROMPT_TOOL_NAME, "--allowedTools", PRE_ALLOWED_TOOLS.join(",")]
}

// The prompt tool's arguments are read defensively: tool_name and input are what Claude sends, the rest is ignored.
export function parseClaudePermission(args: unknown): PermissionAsk | null {
  if (!isRecord(args) || typeof args.tool_name !== "string") return null
  const toolName = args.tool_name.trim()
  if (toolName === "" || toolName.length > MAX_TOOL_NAME) return null
  const input = isRecord(args.input) ? args.input : {}
  if (Object.keys(input).length === 0) return { toolName, description: "" }
  const described = describedAsk(toolName, input)
  const rule = claudeAllowRule(toolName, input.command)
  const ask = rule === null ? described : { ...described, rule }
  return CLAUDE_WRITE_TOOLS.has(toolName) && typeof input.file_path === "string" ? { ...ask, writes: [input.file_path] } : ask
}

// Claude's file-writing tools: their file_path is the one file the call writes.
const CLAUDE_WRITE_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit"])

function describedAsk(toolName: string, input: Record<string, unknown>): PermissionAsk {
  // The field that names the call first, then the whole input: Allow runs all of it, so all of it is shown.
  const field = DESCRIBING_FIELDS.map((key) => input[key]).find((value): value is string => typeof value === "string" && value.trim() !== "")
  const whole = JSON.stringify(input, null, 2)
  if (field === undefined) return { toolName, description: wholeText(whole) }
  // A call that is only its naming field needs nothing more.
  const onlyField = Object.keys(input).length === 1
  return { toolName, description: wholeText(onlyField ? field : `${field.trim()}\n\n${whole}`) }
}

// A deny's text is remembered: Claude repeats it in the call's result, which tells whose deny it was.
export function claudePermissionAnswer(allow: boolean, reason: string, by?: DeniedBy): string {
  if (!allow) rememberRefusal(reason, by)
  return JSON.stringify(allow ? { behavior: "allow" } : { behavior: "deny", message: reason })
}

// The login folder an added account uses (CLAUDE_CONFIG_DIR, see https://code.claude.com/docs/en/env-vars).
export function claudeAccountEnv(folder: string): Record<string, string> {
  return { CLAUDE_CONFIG_DIR: folder }
}

// Line-based: userLine and readLine, and permission prompts through Got6's MCP prompt tool.
export const CLAUDE_HEADLESS = {
  command: "claude",
  productName: "Claude Code",
  launch: () => claudeLaunch(),
  installHint: claudeInstallHint,
  resumes: true,
  args: claudeHeadlessArgs,
  modeArgs: claudePermissionModeArgs,
  allowRuleArgs: claudeAllowRuleArgs,
  readOnlyArgs: claudeReadOnlyArgs,
  untrustedArgs: claudeUntrustedArgs,
  dirArgs: claudeAddDirArgs,
  worktreeHookArgs: () => claudeWorktreeHookArgs(),
  folderSpaceArgs: claudeFolderSpaceArgs,
  folderSpaceEnv: CLAUDE_FOLDER_SPACE_ENV,
  leadArgs: claudeLeadArgs,
  prepareLeadFolder: (folder: string) => prepareClaudeLeadFolder(folder),
  draftArgs: claudeDraftArgs,
  answersById: true,
  reportsPickup: true,
  compactHookArgs: () => [...claudeCompactHookArgs(), ...claudeDeniedHookArgs()],
  queueHookArgs: claudeQueueHookArgs,
  compactionPoint: claudeCompactionPoint,
  tokenArgs: claudeTokenArgs,
  takesGuidance: true,
  tokenEnv: claudeTokenEnv,
  trimsLead: true,
  artifacts: { args: claudeArtifactArgs, env: CLAUDE_ARTIFACT_ENV, offReason: claudeArtifactsOffReason, missingNote: CLAUDE_ARTIFACTS_MISSING_NOTE },
  accountEnv: claudeAccountEnv,
  defaultAccountFolder: claudeConfigDir,
  login: CLAUDE_LOGIN,
  authStatus: CLAUDE_AUTH_STATUS,
  accountFolderLabel: claudeAccountFolderLabel,
  apiProviders: true,
  readFolderArgs: claudeReadFolderArgs,
  mergeArgs: claudeMergeArgs,
  userLine: claudeUserLine,
  connectorCheckLine: claudeConnectorCheckLine,
  modeLine: claudeModeLine,
  parseLine: parseClaudeLine,
  readLine: readClaudeLine,
  permissions: { config: claudePermissionConfig, args: claudePermissionArgs, parse: parseClaudePermission, answer: claudePermissionAnswer },
} satisfies HeadlessAgent
