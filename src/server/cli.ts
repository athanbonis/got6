import { readFile } from "node:fs/promises"
import type { HooksView } from "../shared/firstRun.js"
import { oldEntries, setupItemLabel, undoSetup, type SetupItem, type SetupScripts } from "./installHook.js"
import { parseServerInfo } from "./instance.js"

export type Command =
  | { kind: "start"; open: boolean; setup: boolean; exitWithStdin: boolean }
  | { kind: "setup"; settingsPath: string | null; yes: boolean }
  | { kind: "uninstall" | "status"; settingsPath: string | null }
  | { kind: "open" }
  | { kind: "update" }
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "usage" }

export const USAGE =
  "Usage: got6 [start] [--no-open] [--no-setup] [--exit-with-stdin] | open | update | setup [--yes] [settingsPath] | uninstall [settingsPath] | status [settingsPath] | --version | --help"

const START_FLAGS: readonly string[] = ["--no-open", "--no-setup", "--exit-with-stdin"]
const ALIASES: Record<string, "setup" | "uninstall" | "status"> = {
  setup: "setup",
  "install-hook": "setup",
  uninstall: "uninstall",
  "uninstall-hook": "uninstall",
  status: "status",
}
const RESTART = "Restart running agents to pick up the changes."

export function parseCommand(argv: readonly string[]): Command {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) return { kind: "help" }
  if (argv.length === 1 && (argv[0] === "--version" || argv[0] === "-v")) return { kind: "version" }
  const [name = "start", ...rest] = argv
  if (name === "open") {
    return rest.length === 0 ? { kind: "open" } : { kind: "usage" }
  }
  if (name === "update") return rest.length === 0 ? { kind: "update" } : { kind: "usage" }
  if (name === "start" || name.startsWith("-")) {
    const flags = name === "start" ? rest : argv
    if (flags.some((arg) => !START_FLAGS.includes(arg))) return { kind: "usage" }
    return { kind: "start", open: !flags.includes("--no-open"), setup: !flags.includes("--no-setup"), exitWithStdin: flags.includes("--exit-with-stdin") }
  }
  const kind = Object.hasOwn(ALIASES, name) ? ALIASES[name] : undefined
  if (kind === undefined) return { kind: "usage" }
  if (kind === "setup") {
    const yes = rest[0] === "--yes"
    const paths = yes ? rest.slice(1) : rest
    if (paths.length > 1 || paths.some((arg) => arg.startsWith("-"))) return { kind: "usage" }
    return { kind, settingsPath: paths[0] ?? null, yes }
  }
  if (rest.length > 1) return { kind: "usage" }
  return { kind, settingsPath: rest[0] ?? null }
}

function backupNote(settingsPath: string): string {
  return `a dated copy from just before is next to it; earliest backup: ${settingsPath}.got6.bak`
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function entryLines(items: readonly SetupItem[]): string[] {
  return items.map((item) => `  ${setupItemLabel(item)}`)
}

function removedLines(settingsPath: string, removed: readonly SetupItem[], notes: readonly string[]): string[] {
  if (removed.length === 0) return [`No old Got6 entries in ${settingsPath}; nothing changed.`, ...notes]
  return [
    `Removed old Got6 entries from ${settingsPath} (${backupNote(settingsPath)}).`,
    ...removed.map((item) => (item === "statusLine" ? "Removed: status line (your previous one is back)" : `Removed: ${setupItemLabel(item)}`)),
    ...notes,
    RESTART,
  ]
}

// `got6 setup`: lists what older versions added and removes it only once confirm says yes. Got6 adds nothing now.
export async function setupLines(settingsPath: string, scripts: SetupScripts, confirm: (items: readonly SetupItem[]) => Promise<boolean>): Promise<string[]> {
  const items = await oldEntries(settingsPath, scripts)
  if (items.length === 0) return [`No old Got6 entries in ${settingsPath}; nothing to do.`]
  const found = [`Old Got6 entries in ${settingsPath}:`, ...entryLines(items)]
  if (!(await confirm(items))) return [...found, "Nothing changed. Run got6 setup --yes to remove them."]
  const { removed, notes } = await undoSetup(settingsPath, scripts)
  return [...found, ...removedLines(settingsPath, removed, notes)]
}

// For the setup page: the same read-only check, with each entry in plain words.
export async function setupState(settingsPath: string, scripts: SetupScripts): Promise<HooksView> {
  try {
    const items = await oldEntries(settingsPath, scripts)
    return { state: items.length === 0 ? "clean" : "found", items: items.map(setupItemLabel) }
  } catch {
    return { state: "unknown", items: [] }
  }
}

export async function uninstallLines(settingsPath: string, scripts: SetupScripts): Promise<string[]> {
  const { removed, notes } = await undoSetup(settingsPath, scripts)
  if (removed.length === 0) return [`Got6 is not set up in ${settingsPath}; nothing changed.`, ...notes]
  return [
    `Removed Got6 from ${settingsPath} (${backupNote(settingsPath)}).`,
    ...removed.map((item) => (item === "statusLine" ? "Removed: status line (your previous one is back)" : `Removed: ${setupItemLabel(item)}`)),
    ...notes,
    RESTART,
  ]
}

// At start: read-only, and never stops the start. Only says when old entries are there.
export async function startLines(settingsPath: string, scripts: SetupScripts): Promise<string[]> {
  try {
    const items = await oldEntries(settingsPath, scripts)
    return items.length === 0 ? [] : [`Old Got6 entries found in ${settingsPath}; run got6 setup to remove them.`]
  } catch {
    return []
  }
}

const OPEN_REQUEST_TIMEOUT_MS = 2000

export type OpenResult = "done" | "too_soon" | "failed"

// Asks the running server to open a one-time sign-in link in the browser. The link never comes back
// here: anything this command can read, an agent running as the same user can read too.
export async function requestOpen(serverFile: string): Promise<OpenResult> {
  try {
    const info = parseServerInfo(await readFile(serverFile, "utf8"))
    if (info === null) return "failed"
    const response = await fetch(`http://127.0.0.1:${info.port}/api/open-request`, {
      method: "POST",
      headers: { "x-hook-token": info.hookToken },
      signal: AbortSignal.timeout(OPEN_REQUEST_TIMEOUT_MS),
    })
    if (response.status === 429) return "too_soon"
    return response.ok ? "done" : "failed"
  } catch {
    return "failed"
  }
}

export async function statusLines(settingsPath: string, dataDir: string, scripts: SetupScripts, runningPort: () => Promise<number | null>, version?: string): Promise<string[]> {
  const port = await runningPort()
  const lines = [...(version === undefined ? [] : [`Version: ${version}`]), port === null ? "Server: not running" : `Server: running on port ${port}`]
  try {
    const items = await oldEntries(settingsPath, scripts)
    if (items.length === 0) lines.push(`Old Got6 entries in ${settingsPath}: none`)
    else lines.push(`Old Got6 entries in ${settingsPath} (got6 setup removes them):`, ...entryLines(items))
  } catch (error) {
    lines.push(`Settings: ${errorText(error)}`)
  }
  lines.push(`Data directory: ${dataDir}`)
  return lines
}
