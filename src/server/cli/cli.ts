import { readFile } from "node:fs/promises"
import { request as httpRequest } from "node:http"
import type { HooksView } from "../../shared/firstRun.js"
import { oldEntries, setupItemLabel, undoSetup, type SetupItem, type SetupScripts } from "../engine/claude/installHook.js"
import { parseServerInfo } from "../core/instance.js"

export type Command =
  | { kind: "start"; open: boolean; setup: boolean; exitWithStdin: boolean }
  | { kind: "setup"; settingsPath: string | null; yes: boolean }
  | { kind: "uninstall"; settingsPath: string | null }
  | { kind: "status"; settingsPath: string | null; json?: true }
  | { kind: "open" }
  | { kind: "update" }
  | { kind: "restart"; force: boolean }
  | { kind: "service"; action: "on" | "off" | "status"; force: boolean }
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "usage" }

export const USAGE =
  "Usage: got6 [start] [--no-open] [--no-setup] [--exit-with-stdin] | open | update | restart [--force] | service on|off|status [--force] | setup [--yes] [settingsPath] | uninstall [settingsPath] | status [--json] [settingsPath] | --version | --help"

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
  if (name === "service") {
    const [action, ...flags] = rest
    if (action !== "on" && action !== "off" && action !== "status") return { kind: "usage" }
    if (flags.some((arg) => arg !== "--force") || flags.length > 1 || (flags.length === 1 && action !== "on")) return { kind: "usage" }
    return { kind: "service", action, force: flags.length === 1 }
  }
  if (name === "update") return rest.length === 0 ? { kind: "update" } : { kind: "usage" }
  if (name === "restart") {
    if (rest.length > 1 || rest.some((arg) => arg !== "--force")) return { kind: "usage" }
    return { kind: "restart", force: rest.length === 1 }
  }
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
  if (kind === "status") {
    const paths = rest.filter((arg) => arg !== "--json")
    const flags = rest.length - paths.length
    if (paths.length > 1 || flags > 1 || paths.some((arg) => arg.startsWith("-"))) return { kind: "usage" }
    return { kind, settingsPath: paths[0] ?? null, ...(flags === 1 ? { json: true as const } : {}) }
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

// `got6 restart`: what the running server answered, or null when it could not be asked.
export type RestartAnswer = { status: number; body: unknown } | null
export type PostJson = (port: number, path: string, headers: Record<string, string>, body: string) => Promise<RestartAnswer>

// No time limit: the server answers once the others are free, up to ten minutes.
export const postJson: PostJson = (port, path, headers, body) =>
  new Promise((resolve) => {
    const asked = httpRequest({ host: "127.0.0.1", port, path, method: "POST", headers: { ...headers, "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) } }, (response) => {
      let text = ""
      response.setEncoding("utf8")
      response.on("data", (chunk: string) => (text += chunk))
      response.on("end", () => {
        try {
          resolve({ status: response.statusCode ?? 0, body: JSON.parse(text) as unknown })
        } catch {
          resolve({ status: response.statusCode ?? 0, body: null })
        }
      })
      response.on("error", () => resolve(null))
    })
    asked.on("error", () => resolve(null))
    asked.end(body)
  })

// Asks the running server to restart once every other agent and helper is free. except: the agent running this
// command (its own turn is not waited for), from the GOT6_PANE_ID the agent's runs get.
export async function requestRestart(serverFile: string, force: boolean, except: string | null, post: PostJson = postJson): Promise<RestartAnswer> {
  try {
    const info = parseServerInfo(await readFile(serverFile, "utf8"))
    if (info === null) return null
    return await post(info.port, "/api/restart-request", { "x-hook-token": info.hookToken }, JSON.stringify({ force, ...(except === null ? {} : { except }) }))
  } catch {
    return null
  }
}

// What `got6 restart` prints, and its exit code.
export function restartLines(answer: RestartAnswer): { code: number; lines: string[] } {
  if (answer === null) return { code: 1, lines: ["The running Got6 did not answer. Try got6 status."] }
  const body = typeof answer.body === "object" && answer.body !== null ? (answer.body as Record<string, unknown>) : {}
  if (answer.status === 200 && body.ok === true) return { code: 0, lines: [body.forced === true ? "Got6 is restarting now; busy agents are told to continue once it is back." : "Everyone else is idle: Got6 is restarting now."] }
  if (body.error === "busy") {
    const busy = Array.isArray(body.busy) ? body.busy.filter((name): name is string => typeof name === "string") : []
    return { code: 1, lines: [`Not restarted: still busy after 10 minutes: ${busy.length > 0 ? busy.join(", ") : "unknown"}.`, "Run got6 restart --force to restart anyway; they are told to continue after."] }
  }
  if (body.error === "updating") return { code: 1, lines: ["Got6 is already updating and will restart by itself."] }
  if (body.error === "not_supported") return { code: 1, lines: ["This Got6 has no supervisor to start it again. Stop it and run got6."] }
  if (answer.status === 403) return { code: 1, lines: ["The running Got6 refused the request. Try got6 status."] }
  return { code: 1, lines: ["The running Got6 did not restart. Try got6 status."] }
}

// What `got6 status` reports. `got6 status --json` prints it as is, so an agent can check Got6 without looking at its
// process, port or files.
export interface StatusReport {
  version: string | null
  running: boolean
  port: number | null
  dataDir: string
  settingsPath: string
  // null when the settings file could not be read; settingsError says why.
  oldEntries: string[] | null
  settingsError?: string
}

export async function statusReport(settingsPath: string, dataDir: string, scripts: SetupScripts, runningPort: () => Promise<number | null>, version?: string): Promise<StatusReport> {
  const port = await runningPort()
  const base = { version: version ?? null, running: port !== null, port, dataDir, settingsPath }
  try {
    return { ...base, oldEntries: (await oldEntries(settingsPath, scripts)).map(setupItemLabel) }
  } catch (error) {
    return { ...base, oldEntries: null, settingsError: errorText(error) }
  }
}

export function statusJson(report: StatusReport): string {
  return JSON.stringify(report, null, 2)
}

export async function statusLines(settingsPath: string, dataDir: string, scripts: SetupScripts, runningPort: () => Promise<number | null>, version?: string): Promise<string[]> {
  const report = await statusReport(settingsPath, dataDir, scripts, runningPort, version)
  const lines = [...(report.version === null ? [] : [`Version: ${report.version}`]), report.port === null ? "Server: not running" : `Server: running on port ${report.port}`]
  if (report.oldEntries === null) lines.push(`Settings: ${report.settingsError ?? "unreadable"}`)
  else if (report.oldEntries.length === 0) lines.push(`Old Got6 entries in ${settingsPath}: none`)
  else lines.push(`Old Got6 entries in ${settingsPath} (got6 setup removes them):`, ...report.oldEntries.map((label) => `  ${label}`))
  lines.push(`Data directory: ${dataDir}`)
  return lines
}
