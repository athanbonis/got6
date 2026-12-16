import { plainPathWord } from "./gitReads.js"
import { anyText, matches, parseOptions, type OptionSpec, type Parsed } from "./readsParse.js"

// The git commands Auto may run with no card, parsed strictly into what they will do. Nothing here is checked against the
// repo (that is autoChecks.ts); this only says "this is one of these forms, with these parts". Deny by default: null is a card.
// Never: -f, --force, --amend, --no-verify, -C / -c / --git-dir before the name, pathspec magic, a branch name that starts with a dash.

export type GitIntent =
  | { kind: "add"; all: boolean; update: boolean; specs: string[] }
  | { kind: "commit"; all: boolean; messages: string[]; file: string | null }
  | { kind: "fetch" }
  | { kind: "branch"; name: string; start: string | null }
  | { kind: "switch"; via: "switch" | "checkout"; name: string; create: boolean; start: string | null }
  // branch null: a bare push, the current branch.
  | { kind: "push"; branch: string | null; setUpstream: boolean; quiet: boolean }

// A new or existing branch name, in the plain form only.
export function plainBranch(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/.test(name) && !name.includes("..") && !name.includes("//") && !/[./]$/.test(name) && !/\.lock(\/|$)/.test(name)
}
const START = (word: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._/@{}^~-]{0,200}$/.test(word) && plainPathWord(word)
// A pathspec: no magic (":"), no .git, nothing absolute or outside, no control characters.
const specWord = (word: string): boolean => plainPathWord(word) && !word.startsWith(":") && !/[\x00-\x1f]/.test(word) && !word.split(/[\\/]/).some((part) => part.toLowerCase() === ".git")

const ADD: OptionSpec = { flags: ["-A", "--all", "-u", "--update", "-v", "--verbose"] }
const COMMIT: OptionSpec = { flags: ["-a", "--all", "-q", "--quiet", "--allow-empty"], values: { "-m": anyText, "--message": anyText, "-F": anyText, "--file": anyText }, separate: ["--message", "--file"] }
const PUSH: OptionSpec = { flags: ["-u", "--set-upstream", "-q", "--quiet"] }
const QUIET: OptionSpec = { flags: ["-q", "--quiet"] }
const NAME = matches(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/)
const SWITCH: OptionSpec = { flags: ["-q", "--quiet"], values: { "-c": NAME, "--create": NAME }, separate: ["--create"] }
const CHECKOUT: OptionSpec = { flags: ["-q", "--quiet"], values: { "-b": NAME } }

const none = (p: Parsed): boolean => p.afterDashes.length === 0 && !p.dashes

function addIntent(rest: readonly string[]): GitIntent | null {
  const p = parseOptions(ADD, rest)
  if (p === null) return null
  const specs = [...p.positionals, ...p.afterDashes]
  const all = p.flags.has("-A") || p.flags.has("--all")
  const update = p.flags.has("-u") || p.flags.has("--update")
  if (!specs.every(specWord) || (specs.length === 0 && !all && !update)) return null
  return { kind: "add", all, update, specs }
}

function commitIntent(rest: readonly string[]): GitIntent | null {
  const p = parseOptions(COMMIT, rest)
  if (p === null || p.positionals.length > 0 || !none(p)) return null
  const messages = [...(p.values.get("-m") ?? []), ...(p.values.get("--message") ?? [])]
  const files = [...(p.values.get("-F") ?? []), ...(p.values.get("--file") ?? [])]
  // Either messages or one file; without either git would open an editor.
  if ((messages.length > 0) === (files.length > 0) || files.length > 1 || messages.some((text) => text.trim() === "")) return null
  return { kind: "commit", all: p.flags.has("-a") || p.flags.has("--all"), messages, file: files[0] ?? null }
}

function branchIntent(rest: readonly string[]): GitIntent | null {
  const p = parseOptions({ flags: [] }, rest)
  if (p === null || !none(p) || p.positionals.length < 1 || p.positionals.length > 2) return null
  const [name, start] = p.positionals as [string, string | undefined]
  return plainBranch(name) && (start === undefined || START(start)) ? { kind: "branch", name, start: start ?? null } : null
}

function switchIntent(via: "switch" | "checkout", rest: readonly string[]): GitIntent | null {
  const p = parseOptions(via === "switch" ? SWITCH : CHECKOUT, rest)
  if (p === null || !none(p)) return null
  const made = via === "switch" ? [...(p.values.get("-c") ?? []), ...(p.values.get("--create") ?? [])] : (p.values.get("-b") ?? [])
  if (made.length > 1) return null
  if (made.length === 1) {
    const [start] = p.positionals
    return p.positionals.length <= 1 && plainBranch(made[0] as string) && (start === undefined || START(start)) ? { kind: "switch", via, name: made[0] as string, create: true, start: start ?? null } : null
  }
  const [name] = p.positionals
  return p.positionals.length === 1 && name !== undefined && plainBranch(name) ? { kind: "switch", via, name, create: false, start: null } : null
}

function pushIntent(rest: readonly string[]): GitIntent | null {
  const p = parseOptions(PUSH, rest)
  if (p === null || !none(p) || p.positionals.length > 2 || (p.positionals.length > 0 && p.positionals[0] !== "origin")) return null
  const branch = p.positionals[1] ?? null
  if (branch !== null && !plainBranch(branch)) return null
  return { kind: "push", branch, setUpstream: p.flags.has("-u") || p.flags.has("--set-upstream"), quiet: p.flags.has("-q") || p.flags.has("--quiet") }
}

export function gitIntent(args: readonly string[]): GitIntent | null {
  const [name, ...rest] = args
  switch (name) {
    case "add":
      return addIntent(rest)
    case "commit":
      return commitIntent(rest)
    case "fetch": {
      const p = parseOptions(QUIET, rest)
      return p !== null && none(p) && p.positionals.length <= 1 && p.positionals.every((word) => word === "origin") ? { kind: "fetch" } : null
    }
    case "branch":
      return branchIntent(rest)
    case "switch":
    case "checkout":
      return switchIntent(name, rest)
    case "push":
      return pushIntent(rest)
    default:
      return null
  }
}
