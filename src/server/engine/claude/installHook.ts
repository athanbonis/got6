import { randomBytes } from "node:crypto"
import { constants } from "node:fs"
import { copyFile, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Got6 no longer adds anything to the user's Claude Code settings: the guard and enter hooks come with each run
// (worktreeHookSettings). What is left here finds and removes the entries older versions added, and only on request.

type Settings = Record<string, unknown>
type Hooks = Record<string, unknown>

const HOOK_TIMEOUT_S = 5
const BACKUP_SUFFIX = ".got6.bak"
const BOM = "﻿"
const HOOK_MARKER = "--got6-hook"
const STATUS_MARKER = "--got6-statusline-prev"
// Written inside double quotes in commands that bash or PowerShell run.
const UNSAFE_PATH = /["$`]/

export type HookEvent = "Stop" | "SubagentStart" | "SubagentStop" | "UserPromptSubmit" | "PreToolUse" | "PostToolUse"
export type SetupItem = HookEvent | "statusLine"
export interface HookScripts {
  // Old entries only: these scripts are now harmless stubs, kept until the entries are removed.
  stop: string
  subagent: string
  prompt: string
  // Denies writes before an agent that starts in the main checkout enters its worktree.
  guard: string
  // Sets up that worktree once the agent enters it.
  worktree: string
}
export interface SetupScripts extends HookScripts {
  // Old entries only, like stop, subagent and prompt.
  statusline: string
}
export interface UndoResult {
  removed: SetupItem[]
  notes: string[]
}

const SCRIPT_FOR: Record<HookEvent, keyof HookScripts> = {
  Stop: "stop",
  SubagentStart: "subagent",
  SubagentStop: "subagent",
  UserPromptSubmit: "prompt",
  PreToolUse: "guard",
  PostToolUse: "worktree",
}
// Tool names: https://code.claude.com/docs/en/tools-reference. A list of names matches each one exactly.
const MATCHER_FOR: Partial<Record<HookEvent, string>> = {
  PreToolUse: "Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell",
  PostToolUse: "EnterWorktree",
}
// In seconds. The enter hook waits for the space's setup command, which may take ten minutes.
const TIMEOUT_FOR: Partial<Record<HookEvent, number>> = { PreToolUse: 10, PostToolUse: 720 }
const EVENTS: readonly HookEvent[] = ["Stop", "SubagentStart", "SubagentStop", "UserPromptSubmit", "PreToolUse", "PostToolUse"]
export const SETUP_ITEMS: readonly SetupItem[] = [...EVENTS, "statusLine"]

export function setupItemLabel(item: SetupItem): string {
  return item === "statusLine" ? "status line" : `${item} hook`
}

function hookScript(name: string): string {
  return fileURLToPath(new URL(`../../../../src/hook/${name}`, import.meta.url))
}

export const DEFAULT_HOOK_SCRIPTS: SetupScripts = {
  stop: hookScript("stop-hook.mjs"),
  subagent: hookScript("subagent-hook.mjs"),
  prompt: hookScript("prompt-hook.mjs"),
  guard: hookScript("guard-hook.mjs"),
  worktree: hookScript("worktree-hook.mjs"),
  statusline: hookScript("statusline.mjs"),
}
// The settings file in a Claude folder (see claudeFolder.ts for which folder).
export const claudeSettingsPath = (folder: string): string => path.join(folder, "settings.json")

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// The absolute Node path, so a hook runs without Node on PATH.
function hookCommand(nodePath: string, hookScriptPath: string): string {
  return `"${nodePath}" "${hookScriptPath}" ${HOOK_MARKER}`
}

export function decodePrevious(command: string): { ok: true; original: unknown } | { ok: false } {
  const match = /--got6-statusline-prev\s+([A-Za-z0-9_-]+)\s*$/.exec(command)
  if (!match) return { ok: false }
  try {
    const original: unknown = JSON.parse(Buffer.from(match[1], "base64url").toString("utf8"))
    return original === null || isRecord(original) ? { ok: true, original } : { ok: false }
  } catch {
    return { ok: false }
  }
}

function sameCommand(a: string, b: string): boolean {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function markedScriptPath(command: string, scriptPath: string): string | null {
  const name = escapeRegExp(path.basename(scriptPath))
  const pattern = new RegExp(`^node "([^"]*[\\\\/]src[\\\\/]hook[\\\\/]${name})" ${HOOK_MARKER}$`, process.platform === "win32" ? "i" : "")
  return pattern.exec(command.trim())?.[1] ?? null
}

// Ours: the marker at any checkout; without it, only this checkout's exact command from before the marker.
function isOurHook(hook: unknown, scriptPath: string): boolean {
  if (!isRecord(hook) || typeof hook.command !== "string") return false
  return markedScriptPath(hook.command, scriptPath) !== null || sameCommand(hook.command.trim(), `node "${scriptPath}"`)
}

function isOurStatusLine(value: unknown): value is Record<string, unknown> & { command: string } {
  return isRecord(value) && typeof value.command === "string" && value.command.includes(STATUS_MARKER)
}

async function backupOnce(settingsPath: string): Promise<void> {
  try {
    await copyFile(settingsPath, settingsPath + BACKUP_SUFFIX, constants.COPYFILE_EXCL)
  } catch (error) {
    // The first backup holds the settings from before Got6; keep it.
    if (!(isRecord(error) && error.code === "EEXIST")) throw error
  }
}

function hooksOf(group: unknown): unknown[] {
  return isRecord(group) && Array.isArray(group.hooks) ? group.hooks : []
}

async function readSettings(settingsPath: string): Promise<{ raw: string | null; settings: Settings }> {
  let raw: string
  try {
    raw = await readFile(settingsPath, "utf8")
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return { raw: null, settings: {} }
    throw error
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.startsWith(BOM) ? raw.slice(BOM.length) : raw)
  } catch {
    throw new Error(`${settingsPath} is not valid JSON; nothing was changed.`)
  }
  if (!isRecord(parsed)) throw new Error(`${settingsPath} does not hold a JSON object; nothing was changed.`)
  return { raw, settings: parsed }
}

function hooksSection(settings: Settings, settingsPath: string): Hooks {
  const hooks = settings.hooks ?? {}
  if (!isRecord(hooks)) throw new Error(`hooks in ${settingsPath} is not an object; nothing was changed.`)
  return hooks
}

function groupsOf(hooks: Hooks, event: HookEvent): unknown[] {
  const groups = hooks[event]
  return Array.isArray(groups) ? groups : []
}

// Windows can refuse a rename for a moment while a scanner or editor holds the file; try a few times.
const RENAME_TRIES = 6
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const code = isRecord(error) ? error.code : undefined
      if (attempt >= RENAME_TRIES || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw error
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt))
    }
  }
}

// A unique temp name, so two runs at once cannot trip over each other's file.
export async function writeAtomically(file: string, text: string, mode?: number): Promise<void> {
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`
  try {
    await writeFile(tmp, text, mode === undefined ? undefined : { mode })
    await renameWithRetry(tmp, file)
  } catch (error) {
    await rm(tmp, { force: true })
    throw error
  }
}

// Local time as YYYYMMDD-HHMMSS, for the dated copy's name.
function stamp(now: Date): string {
  const two = (value: number): string => String(value).padStart(2, "0")
  return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
}

// The first backup may be months old, so each write also keeps a dated copy of the file exactly as it was.
async function save(settingsPath: string, settings: Settings): Promise<void> {
  await backupOnce(settingsPath)
  await copyFile(settingsPath, `${settingsPath}.got6-${stamp(new Date())}.bak`)
  // Keep the file's own mode (it may be private) rather than the default for a new file.
  const mode = (await stat(settingsPath)).mode & 0o777
  await writeAtomically(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, mode)
}

function hasOurHook(hooks: Hooks, event: HookEvent, scripts: HookScripts): boolean {
  const script = scripts[SCRIPT_FOR[event]]
  return groupsOf(hooks, event).flatMap(hooksOf).some((hook) => isOurHook(hook, script))
}

function ourGroup(event: HookEvent, nodePath: string, script: string): Record<string, unknown> {
  const matcher = MATCHER_FOR[event]
  return { ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: "command", command: hookCommand(nodePath, script), timeout: TIMEOUT_FOR[event] ?? HOOK_TIMEOUT_S }] }
}

// The two worktree hooks as settings for one run, passed with --settings; nothing is written to the user's settings.
// Throws for a checkout or Node path that cannot be quoted safely in a command.
export function worktreeHookSettings(scripts: Pick<HookScripts, "guard" | "worktree">, nodePath: string = process.execPath): string {
  const unsafe = [nodePath, scripts.guard, scripts.worktree].find((file) => UNSAFE_PATH.test(file))
  if (unsafe !== undefined) throw new Error(`Got6's hooks cannot run from a folder whose path contains ", $ or a backtick (${path.dirname(unsafe)}).`)
  return JSON.stringify({ hooks: { PreToolUse: [ourGroup("PreToolUse", nodePath, scripts.guard)], PostToolUse: [ourGroup("PostToolUse", nodePath, scripts.worktree)] } })
}

// The compaction hook for one run: PreCompact and PostCompact (auto and manual) and SessionStart after a compaction. Short
// timeout: a slow hook must never hold up a compaction. Nothing is written to the user's settings.
export const COMPACT_HOOK_SCRIPT = hookScript("compact-hook.mjs")
const COMPACT_TIMEOUT_S = 30

export function compactHookSettings(script: string = COMPACT_HOOK_SCRIPT, nodePath: string = process.execPath): string {
  const unsafe = [nodePath, script].find((file) => UNSAFE_PATH.test(file))
  if (unsafe !== undefined) throw new Error(`Got6's hooks cannot run from a folder whose path contains ", $ or a backtick (${path.dirname(unsafe)}).`)
  const entry = (matcher?: string) => ({ ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: "command", command: hookCommand(nodePath, script), timeout: COMPACT_TIMEOUT_S }] })
  return JSON.stringify({ hooks: { PreCompact: [entry()], PostCompact: [entry()], SessionStart: [entry("compact")] } })
}

// The PermissionDenied hook for one run: when Auto mode blocks a call, Got6 asks the owner on a card and the hook waits
// for the answer (Got6's 10 minute wait, and a little more). Nothing is written to the user's settings.
export const DENIED_HOOK_SCRIPT = hookScript("denied-hook.mjs")
const DENIED_TIMEOUT_S = 11 * 60

export function deniedHookSettings(script: string = DENIED_HOOK_SCRIPT, nodePath: string = process.execPath): string {
  const unsafe = [nodePath, script].find((file) => UNSAFE_PATH.test(file))
  if (unsafe !== undefined) throw new Error(`Got6's hooks cannot run from a folder whose path contains ", $ or a backtick (${path.dirname(unsafe)}).`)
  return JSON.stringify({ hooks: { PermissionDenied: [{ hooks: [{ type: "command", command: hookCommand(nodePath, script), timeout: DENIED_TIMEOUT_S }] }] } })
}

// The heavy-command queue hook for one run, only when the Settings switch is on at its start: PreToolUse waits for a slot (the
// timeout covers Got6's 20 minute wait), PostToolUse and PostToolUseFailure give it back. Nothing is written to the user's settings.
export const QUEUE_HOOK_SCRIPT = hookScript("queue-hook.mjs")
const QUEUE_MATCHER = "Bash|PowerShell"
const QUEUE_WAIT_TIMEOUT_S = 21 * 60 + 40
const QUEUE_RELEASE_TIMEOUT_S = 5

export function queueHookSettings(script: string = QUEUE_HOOK_SCRIPT, nodePath: string = process.execPath): string {
  const unsafe = [nodePath, script].find((file) => UNSAFE_PATH.test(file))
  if (unsafe !== undefined) throw new Error(`Got6's hooks cannot run from a folder whose path contains ", $ or a backtick (${path.dirname(unsafe)}).`)
  const entry = (timeout: number) => ({ matcher: QUEUE_MATCHER, hooks: [{ type: "command", command: hookCommand(nodePath, script), timeout }] })
  return JSON.stringify({ hooks: { PreToolUse: [entry(QUEUE_WAIT_TIMEOUT_S)], PostToolUse: [entry(QUEUE_RELEASE_TIMEOUT_S)], PostToolUseFailure: [entry(QUEUE_RELEASE_TIMEOUT_S)] } })
}

function removeOurHooks(groups: unknown[], script: string): unknown[] {
  const kept: unknown[] = []
  for (const group of groups) {
    const groupHooks = hooksOf(group)
    const others = groupHooks.filter((hook) => !isOurHook(hook, script))
    if (others.length === groupHooks.length) kept.push(group)
    else if (others.length > 0 && isRecord(group)) kept.push({ ...group, hooks: others })
  }
  return kept
}

// Read-only: the entries an older version added (from any checkout), in a fixed order.
export async function oldEntries(settingsPath: string, scripts: SetupScripts): Promise<SetupItem[]> {
  const { settings } = await readSettings(settingsPath)
  const hooks = hooksSection(settings, settingsPath)
  const found: SetupItem[] = EVENTS.filter((event) => hasOurHook(hooks, event, scripts))
  return isOurStatusLine(settings.statusLine) ? [...found, "statusLine"] : found
}

// Removes exactly those entries and puts the user's own status line back; a backup is made first, once.
export async function undoSetup(settingsPath: string, scripts: SetupScripts): Promise<UndoResult> {
  const { raw, settings } = await readSettings(settingsPath)
  const result: UndoResult = { removed: [], notes: [] }
  if (raw === null) return result
  const hooks = hooksSection(settings, settingsPath)
  const nextHooks: Hooks = { ...hooks }
  for (const event of EVENTS) {
    if (!hasOurHook(hooks, event, scripts)) continue
    const kept = removeOurHooks(groupsOf(hooks, event), scripts[SCRIPT_FOR[event]])
    if (kept.length > 0) nextHooks[event] = kept
    else delete nextHooks[event]
    result.removed.push(event)
  }
  const next: Settings = { ...settings, hooks: nextHooks }
  // A hooks section emptied by the removal was created by setup.
  if (result.removed.length > 0 ? Object.keys(nextHooks).length === 0 : settings.hooks === undefined) delete next.hooks
  const current = settings.statusLine
  if (isOurStatusLine(current)) {
    const decoded = decodePrevious(current.command)
    if (!decoded.ok) result.notes.push("The status line was left in place: its saved original cannot be read.")
    else {
      if (decoded.original === null) delete next.statusLine
      else next.statusLine = decoded.original
      result.removed.push("statusLine")
    }
  }
  if (result.removed.length > 0) await save(settingsPath, next)
  return result
}
