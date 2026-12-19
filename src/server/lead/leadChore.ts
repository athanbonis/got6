import { heavySegment, programName, splitParts, withoutWrappers, words } from "../gates/heavyCommand.js"

// Which shell commands the lead must not run in the foreground, from the command text and the background flag alone.
// Chores: what heavySegment finds, gh writes, loops around gh or git push, sleep over a few seconds. Reads, local git
// (fetch, merge, log, diff, status) and anything with run_in_background pass. Agent-neutral and pure.

export const LEAD_CHORE_REFUSAL = "Got6: the lead keeps its shell free. Run this with run_in_background, or hand it to a helper with start_agent."

const MAX_LABEL = 80
const MAX_DEPTH = 2
const MAX_FOREGROUND_SLEEP_SEC = 5
const LOOPS = new Set(["for", "while", "until", "xargs", "parallel"])
const SHELLS = new Set(["bash", "sh", "zsh"])
const KEYWORDS = new Set(["do", "then", "else", "elif", "if", "!", "{", "time"])
const GH_WRITES: Readonly<Record<string, readonly string[]>> = {
  pr: ["create", "edit", "merge", "close", "comment", "review", "reopen", "ready", "update-branch", "lock", "unlock"],
  issue: ["create", "edit", "close", "comment", "reopen", "delete", "transfer", "lock", "unlock", "pin", "unpin"],
  label: ["create", "edit", "delete", "clone"],
  release: ["create", "edit", "delete", "upload", "delete-asset"],
  workflow: ["run", "enable", "disable"],
  run: ["watch", "rerun", "cancel", "delete"],
}

function leading(list: string[]): string[] {
  let at = 0
  while (at < list.length && KEYWORDS.has((list[at] ?? "").toLowerCase())) at++
  return list.slice(at)
}

function partWords(part: string): string[] {
  return withoutWrappers(leading(words(part.replace(/^[\s(]+/, ""))))
}

// "$(gh" and "`gh" count as gh: the substitution runs inside the loop header.
function stripSubstitution(word: string): string {
  return word.replace(/^(\$\(|`)+/, "")
}

function isGh(word: string): boolean {
  return programName(stripSubstitution(word)) === "gh"
}

function hasPush(list: string[]): boolean {
  const at = list.findIndex((word) => programName(stripSubstitution(word)) === "git")
  return at !== -1 && list.slice(at + 1).find((word) => !word.startsWith("-")) === "push"
}

function runsGhOrPush(list: string[]): boolean {
  return list.some(isGh) || hasPush(list)
}

function ghWrite(rest: string[]): boolean {
  const operands = rest.filter((word, at) => !word.startsWith("-") && !/^(-R|--repo)$/.test(rest[at - 1] ?? ""))
  const group = (operands[0] ?? "").toLowerCase()
  const verb = (operands[1] ?? "").toLowerCase()
  if (rest.includes("--watch")) return group === "pr" || group === "run" || group === "workflow"
  if (group === "api") {
    const at = rest.findIndex((word) => /^(-X|--method)$/i.test(word))
    const joined = rest.find((word) => /^(--method=|-X.)/i.test(word))
    const method = at !== -1 ? (rest[at + 1] ?? "") : (joined ?? "").replace(/^(--method=|-X)/i, "")
    return method !== "" && method.replace(/["']/g, "").toUpperCase() !== "GET"
  }
  return GH_WRITES[group]?.includes(verb) === true
}

// Seconds of a sleep command's arguments (s, m, h, d suffixes, summed); 0 when unclear.
function sleepSeconds(args: string[]): number {
  const unit: Record<string, number> = { "": 1, s: 1, m: 60, h: 3600, d: 86400 }
  let total = 0
  for (const arg of args) {
    const match = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(arg.replace(/["']/g, ""))
    if (match === null) return 0
    total += Number(match[1]) * (unit[match[2] ?? ""] ?? 1)
  }
  return total
}

function partChore(list: string[]): boolean {
  const first = list[0]
  if (first === undefined) return false
  const program = programName(first)
  const rest = list.slice(1)
  if (program === "gh") return ghWrite(rest)
  if (program === "sleep") return sleepSeconds(rest) > MAX_FOREGROUND_SLEEP_SEC
  return false
}

function chorePart(command: string, depth: number): string | null {
  const parts = splitParts(command)
  const lists = parts.map(partWords)
  // A loop around gh or git push: the loop header, its body or the xargs/parallel arguments run one.
  const looping = lists.some((list) => LOOPS.has(programName(list[0] ?? "")))
  if (looping) {
    const at = lists.findIndex(runsGhOrPush)
    if (at !== -1) return parts[at] ?? command
  }
  for (const [at, part] of parts.entries()) {
    const list = lists[at] ?? []
    const heavy = heavySegment(part)
    if (heavy !== null) return heavy
    if (partChore(list)) return part
    if (SHELLS.has(programName(list[0] ?? "")) && depth < MAX_DEPTH) {
      const flag = list.indexOf("-c")
      const inner = flag === -1 ? null : list.slice(flag + 1).join(" ").replace(/^["']|["']$/g, "")
      const found = inner === null ? null : chorePart(inner, depth + 1)
      if (found !== null) return found
    }
  }
  return null
}

// The part that makes the command a chore, trimmed for display; null when it may run in the foreground.
export function leadChoreLabel(command: string, background: boolean): string | null {
  if (background) return null
  const part = chorePart(command, 0)
  return part === null ? null : part.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL)
}

// The refusal line the lead reads, or null when the command may run.
export function leadChoreRefusal(command: string, background: boolean): string | null {
  return leadChoreLabel(command, background) === null ? null : LEAD_CHORE_REFUSAL
}
