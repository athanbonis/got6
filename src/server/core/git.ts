import { execFile, spawn } from "node:child_process"
import os from "node:os"
import path from "node:path"

export type GitResult = { code: number; stdout: string; stderr: string }
// Runs git in a folder with an argument array; never through a shell.
export type GitRunner = (cwd: string, args: string[]) => Promise<GitResult>

const GIT_TIMEOUT_MS = 15_000
// A clone of a large repo can take minutes.
const CLONE_TIMEOUT_MS = 10 * 60_000
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024

// Agents can write a repo's own config, so no setting there may make Got6's git start a program.
// Command-line config wins over repo config and reaches git's own child processes.
// Not set: pager and editor (git has no terminal here), credential helpers and ssh (only a fresh clone,
// which has no repo config yet, and `got6 update`'s pull reach the network; the pull gets networkPins).
export const SAFE_GIT_CONFIG: ReadonlyArray<readonly [string, string]> = [
  ["core.fsmonitor", "false"],
  // No hook runs: a path nothing can live under.
  ["core.hooksPath", os.devNull],
  ["log.showSignature", "false"],
  ["submodule.recurse", "false"],
  ["protocol.file.allow", "user"],
]

export function safeGitArgs(): string[] {
  return SAFE_GIT_CONFIG.flatMap(([key, value]) => ["-c", `${key}=${value}`])
}

// Git that Got6 runs on its own never asks for a sign-in: no terminal prompt, and no Git Credential Manager window
// (on Windows it opens "Sign in with your browser"). A fetch that needs one just fails.
export const SAFE_GIT_ENV: Readonly<Record<string, string>> = { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" }

// parent with SAFE_GIT_ENV on top. Windows names are not case-sensitive, so a twin in another case is dropped first.
export function backgroundGitEnv(parent: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(parent)) {
    if (value === undefined || Object.hasOwn(SAFE_GIT_ENV, name.toUpperCase())) continue
    out[name] = value
  }
  return { ...out, ...SAFE_GIT_ENV }
}

// The subcommand and the words after it, skipping global options such as -c key=value.
function subcommand(args: readonly string[]): string[] {
  let i = 0
  while (i < args.length && args[i].startsWith("-")) i += args[i] === "-c" || args[i] === "-C" ? 2 : 1
  return args.slice(i)
}

// The folder whose config git reads besides cwd: the target of `worktree remove`, which runs status there.
export function otherConfigFolder(args: readonly string[]): string | null {
  const [name, next, ...rest] = subcommand(args)
  if (name !== "worktree" || next !== "remove") return null
  const target = rest.filter((arg) => !arg.startsWith("-")).at(-1)
  return target ?? null
}

// Filter drivers set anywhere but system or user config, from `git config -z --show-scope --get-regexp`.
export function repoFilterNames(configOutput: string): string[] {
  const tokens = configOutput.split("\0")
  const names = new Set<string>()
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    if (tokens[i] === "system" || tokens[i] === "global") continue
    const key = tokens[i + 1].split("\n")[0]
    const match = /^filter\.(.+)\.(clean|smudge|process|required)$/s.exec(key)
    if (match) names.add(match[1])
  }
  return [...names]
}

// -c pairs that switch the named filters off, or null when a name can't be passed safely.
export function filterOffArgs(names: readonly string[]): string[] | null {
  if (names.some((name) => name.includes("=") || name.includes("\n"))) return null
  return names.flatMap((name) => ["-c", `filter.${name}.clean=`, "-c", `filter.${name}.smudge=`, "-c", `filter.${name}.process=`, "-c", `filter.${name}.required=false`])
}

export type RawGitRunner = (args: string[]) => Promise<GitResult>

function rawRunner(timeout: number): RawGitRunner {
  return (args) =>
    new Promise((resolve) => {
      execFile("git", args, { windowsHide: true, timeout, maxBuffer: MAX_OUTPUT_BYTES, env: backgroundGitEnv() }, (error, stdout, stderr) => {
        const code = error ? (typeof error.code === "number" ? error.code : 1) : 0
        resolve({ code, stdout, stderr: stderr || (error ? error.message : "") })
      })
    })
}

// -c pairs that switch off every filter driver the repo's own config names (status and diff run
// clean filters, checkouts run smudge filters), or null when one can't be switched off.
async function repoFiltersOff(raw: RawGitRunner, cwd: string, args: readonly string[]): Promise<string[] | null> {
  const other = otherConfigFolder(args)
  const folders = other === null ? [cwd] : [cwd, path.resolve(cwd, other)]
  const names = new Set<string>()
  for (const folder of folders) {
    const listed = await raw(["-C", folder, ...safeGitArgs(), "config", "-z", "--show-scope", "--get-regexp", "^filter\\."])
    if (listed.code === 0) for (const name of repoFilterNames(listed.stdout)) names.add(name)
  }
  return filterOffArgs([...names])
}

const REFUSED = "Refused: the repo config names a filter Got6 can't switch off."

// Every call carries the safe config and switches off the repo's own filters.
export function hardenedRunner(raw: RawGitRunner): GitRunner {
  return async (cwd, args) => {
    const off = await repoFiltersOff(raw, cwd, args)
    if (off === null) return { code: 1, stdout: "", stderr: REFUSED }
    return raw(["-C", cwd, ...safeGitArgs(), ...off, ...args])
  }
}

// For a fetch or pull in an existing checkout, whose config agents may have written: no ext transport, the
// stock upload-pack, and ssh and askpass as the owner set them (system or user config), else plain ssh and none.
// null when the repo's own config has a credential helper or an include, which could start a program.
export function networkPins(configOutput: string): string[] | null {
  const tokens = configOutput.split("\0")
  const owner = new Map<string, string>()
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const [key, ...value] = tokens[i + 1].split("\n")
    const ownerScope = tokens[i] === "system" || tokens[i] === "global"
    if (!ownerScope && /^(credential|include|includeif)\./.test(key)) return null
    if (ownerScope && (key === "core.sshcommand" || key === "core.askpass")) owner.set(key, value.join("\n"))
  }
  const pins: Array<[string, string]> = [
    ["protocol.ext.allow", "never"],
    ["remote.origin.uploadpack", "git-upload-pack"],
    ["core.sshCommand", owner.get("core.sshcommand") ?? "ssh"],
    ["core.askPass", owner.get("core.askpass") ?? ""],
  ]
  return pins.flatMap(([key, value]) => ["-c", `${key}=${value}`])
}

const NETWORK_KEYS = "^(credential|include|includeif)\\.|^core\\.(sshcommand|askpass)$"

// The full argument list for one hardened git call (see hardenedRunner), or null when it can't be made safe.
// network: also pin what a fetch or pull may start (networkPins).
export async function hardenedArgs(cwd: string, args: string[], network = false): Promise<string[] | null> {
  const raw = rawRunner(GIT_TIMEOUT_MS)
  const off = await repoFiltersOff(raw, cwd, args)
  if (off === null) return null
  let pins: string[] | null = []
  if (network) {
    const listed = await raw(["-C", cwd, ...safeGitArgs(), "config", "-z", "--show-scope", "--get-regexp", NETWORK_KEYS])
    pins = listed.code === 0 || listed.code === 1 ? networkPins(listed.stdout) : null
  }
  return pins === null ? null : ["-C", cwd, ...safeGitArgs(), ...off, ...pins, ...args]
}

export const runGit: GitRunner = hardenedRunner(rawRunner(GIT_TIMEOUT_MS))
export const runGitClone: GitRunner = hardenedRunner(rawRunner(CLONE_TIMEOUT_MS))

export type BoundedGitResult = { code: number; stdout: string; truncated: boolean }
// Keeps at most maxBytes of stdout and stops git once past it; never through a shell. Read-only commands only.
export type BoundedGitRunner = (cwd: string, args: string[], maxBytes: number) => Promise<BoundedGitResult>

const listConfig = rawRunner(GIT_TIMEOUT_MS)

export const runGitBounded: BoundedGitRunner = async (cwd, args, maxBytes) => {
  const off = await repoFiltersOff(listConfig, cwd, args)
  if (off === null) return { code: 1, stdout: "", truncated: false }
  return spawnBounded(["-C", cwd, ...safeGitArgs(), ...off, ...args], maxBytes)
}

const spawnBounded = (args: string[], maxBytes: number): Promise<BoundedGitResult> =>
  new Promise((resolve) => {
    const child = spawn("git", args, { windowsHide: true, stdio: ["ignore", "pipe", "ignore"], env: backgroundGitEnv() })
    const chunks: Buffer[] = []
    let size = 0
    let truncated = false
    const timer = setTimeout(() => child.kill(), GIT_TIMEOUT_MS)
    child.stdout.on("data", (chunk: Buffer) => {
      if (truncated) return
      const room = maxBytes - size
      if (chunk.length > room) {
        chunks.push(chunk.subarray(0, room))
        size = maxBytes
        truncated = true
        child.kill()
        return
      }
      chunks.push(chunk)
      size += chunk.length
    })
    child.on("error", () => {
      clearTimeout(timer)
      resolve({ code: 1, stdout: "", truncated: false })
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ code: truncated ? 0 : (code ?? 1), stdout: Buffer.concat(chunks).toString("utf8"), truncated })
    })
  })

// A bounded runner for one short read: the repo's filters are looked up once per folder and the
// same filters-off args go on every call, so a read of many git calls pays one probe, not one each.
export function scopedBoundedRunner(probe: RawGitRunner = listConfig, spawnGit: (args: string[], maxBytes: number) => Promise<BoundedGitResult> = spawnBounded): BoundedGitRunner {
  const offByFolder = new Map<string, Promise<string[] | null>>()
  return async (cwd, args, maxBytes) => {
    const other = otherConfigFolder(args)
    const key = JSON.stringify([cwd, other])
    let off = offByFolder.get(key)
    if (off === undefined) {
      off = repoFiltersOff(probe, cwd, args)
      offByFolder.set(key, off)
    }
    const filters = await off
    if (filters === null) return { code: 1, stdout: "", truncated: false }
    return spawnGit(["-C", cwd, ...safeGitArgs(), ...filters, ...args], maxBytes)
  }
}
