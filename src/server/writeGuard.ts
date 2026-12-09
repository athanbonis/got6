import path from "node:path"

// Decides whether an agent that starts in the main checkout may write yet. Agent-neutral: each agent's hook maps its tools to these actions.

export type Shell = "bash" | "powershell"
// oversized: a call too long to check; it counts as a write, and an edit's path cannot be checked at all.
export type GuardAction =
  | { kind: "edit"; path: string }
  | { kind: "command"; shell: Shell; command: string }
  | { kind: "oversized"; tool: "edit" | "command" }
  | { kind: "other" }

export interface Checkout {
  // A repo's main checkout, and this agent's own worktree in it.
  top: string
  own: string
}

export interface GuardPlace {
  // Where the agent is now, as its hook reports it.
  cwd: string
  // The agent's own repo first, then the space's extra repos.
  checkouts: readonly Checkout[]
  windows: boolean
}

export type GuardDecision = { allow: true } | { allow: false; why: "enter_first" | "main_checkout" | "too_long" }

function pathsFor(windows: boolean): typeof path.win32 {
  return windows ? path.win32 : path.posix
}

function comparable(folder: string, windows: boolean): string {
  const resolved = pathsFor(windows).resolve(folder).replace(/\\/g, "/").replace(/\/+$/, "")
  return windows ? resolved.toLowerCase() : resolved
}

export function isInsideFolder(folder: string, root: string, windows: boolean): boolean {
  const a = comparable(folder, windows)
  const b = comparable(root, windows)
  return a === b || a.startsWith(`${b}/`)
}

const ALLOW: GuardDecision = { allow: true }

// Anywhere in a repo's main checkout but this agent's own worktree there: other agents' worktrees included.
function inMainCheckout(file: string, place: GuardPlace): boolean {
  return place.checkouts.some((checkout) => isInsideFolder(file, checkout.top, place.windows) && !isInsideFolder(file, checkout.own, place.windows))
}

export function guardDecision(action: GuardAction, place: GuardPlace): GuardDecision {
  if (action.kind === "other") return ALLOW
  const own = place.checkouts[0]
  // Entered: inside this agent's own worktree, not just any worktree.
  const entered = own !== undefined && isInsideFolder(place.cwd, own.own, place.windows)
  if (action.kind === "oversized") return entered && action.tool === "command" ? ALLOW : { allow: false, why: entered ? "too_long" : "enter_first" }
  if (action.kind === "command") return entered || isReadOnlyCommand(action.command, action.shell) ? ALLOW : { allow: false, why: "enter_first" }
  if (!entered) return { allow: false, why: "enter_first" }
  const file = pathsFor(place.windows).resolve(place.cwd, action.path)
  return inMainCheckout(file, place) ? { allow: false, why: "main_checkout" } : ALLOW
}

// Commands that only read. Anything not listed, or used in a way that may write or run something, counts as a write.
const BASH_READERS = new Set(["ls", "cat", "head", "tail", "wc", "rg", "grep", "egrep", "fgrep", "find", "pwd", "echo", "which", "type", "stat", "cd", "dir", "true"])
const POWERSHELL_READERS = new Set([
  "get-childitem", "gci", "ls", "dir", "get-content", "gc", "cat", "type", "select-string", "sls", "get-location", "gl", "pwd",
  "test-path", "get-item", "gi", "resolve-path", "measure-object", "measure", "select-object", "select", "where-object", "where",
  "sort-object", "sort", "format-list", "fl", "format-table", "ft", "out-string", "write-output", "echo", "get-command", "gcm",
  "set-location", "cd", "sl", "rg", "grep",
])
const GIT_READERS = new Set(["status", "log", "diff", "show", "rev-parse", "ls-files", "ls-tree", "blame", "describe", "shortlog", "cat-file", "grep", "merge-base"])
const GIT_BRANCH_FLAGS = new Set(["--list", "-l", "-a", "--all", "-r", "--remotes", "-v", "-vv", "--verbose", "--show-current", "--no-color", "--color", "--contains", "--merged", "--no-merged"])
const FIND_WRITERS = /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/
// rg can run another program on each file (--pre, --hostname-bin) or a decompressor (-z, --search-zip).
const RG_RUNNERS = /^(--pre|--hostname-bin|--search-zip$|-[A-Za-z]*z)/
// git grep -O opens the files in a program.
const GIT_GREP_RUNNERS = /^(-O|--open-files-in-pager)/
// Harmless output redirects, taken out before the check.
const QUIET_REDIRECTS = /\s(?:[12]?>\s*\/dev\/null|2>&1|[12]?>\s*\$null|\*>\s*\$null)(?=\s|$)/gi

// A word whose quotes or escapes could hide what it is (-ex''ec, -del\ete) is not read at all; a word wrapped whole in quotes is.
// PowerShell's escape is the backtick, refused before this, so its backslashes are plain path separators.
function plainWord(word: string, shell: Shell): string | null {
  const wrapped = /^(["'])(.*)\1$/.exec(word)
  const inner = wrapped ? wrapped[2] : word
  if (/["']/.test(inner)) return null
  if (shell === "bash" && inner.includes("\\")) return null
  return inner
}

function words(segment: string, shell: Shell): string[] | null {
  const raw = segment.trim().split(/\s+/).filter((word) => word !== "")
  const plain = raw.map((word) => plainWord(word, shell))
  return plain.every((word) => word !== null) ? (plain as string[]) : null
}

function isReadOnlyGit(args: readonly string[]): boolean {
  let rest = [...args]
  // Only options that cannot run anything: -C <folder> and --no-pager.
  while (rest[0] === "-C" || rest[0] === "--no-pager") rest = rest[0] === "-C" ? rest.slice(2) : rest.slice(1)
  const [sub, ...more] = rest
  if (sub === undefined || more.some((arg) => arg.startsWith("--output") || arg.startsWith("--ext-diff"))) return false
  if (sub === "branch") return more.every((arg) => GIT_BRANCH_FLAGS.has(arg))
  if (sub === "worktree") return more[0] === "list"
  if (sub === "remote") return more.length === 0 || (more.length === 1 && more[0] === "-v")
  if (sub === "stash") return more[0] === "list" || more[0] === "show"
  // reflog expire and delete write.
  if (sub === "reflog") return more.length === 0 || more[0] === "show"
  if (sub === "grep" && more.some((arg) => GIT_GREP_RUNNERS.test(arg))) return false
  return GIT_READERS.has(sub)
}

function isReadOnlySegment(segment: string, shell: Shell): boolean {
  const parts = words(segment, shell)
  if (parts === null) return false
  const [first, ...args] = parts
  if (first === undefined) return true
  const name = shell === "powershell" ? first.toLowerCase() : first
  if (name === "git") return isReadOnlyGit(args)
  if (name === "find") return !args.some((arg) => FIND_WRITERS.test(arg))
  if (name === "rg" && args.some((arg) => RG_RUNNERS.test(arg))) return false
  return (shell === "powershell" ? POWERSHELL_READERS : BASH_READERS).has(name)
}

export function isReadOnlyCommand(command: string, shell: Shell): boolean {
  const text = ` ${command} `.replace(QUIET_REDIRECTS, " ")
  // Redirects, substitutions, script blocks, call operators and background jobs can write or run anything.
  if (/[>`{}]|\$\(|<\(|(^|[^&])&(?!&)/.test(text)) return false
  // PowerShell runs a command given as an argument in ( ) or @( ), and dot-sources with ". ".
  if (shell === "powershell" && (/[()]/.test(text) || /(^|[\s;|])\.\s/.test(text))) return false
  const segments = text.split(/&&|\|\||[;|\r\n]/)
  return segments.every((segment) => isReadOnlySegment(segment, shell))
}
