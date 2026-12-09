// Quality gate: a warn-only check of a diff for AI slop. Looks at added lines only. Pure and agent-neutral.
// Not the PR description check (prSlopCheck).

export type SlopKind = "debug" | "commented" | "todo" | "placeholder" | "redundant" | "reformat"

export interface SlopFinding {
  kind: SlopKind
  path: string
  count: number
}

export interface DiffText {
  path: string
  text: string
}

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs|java|kt|cs|php|swift|c|cc|cpp|h|hpp|sh|vue|svelte)$/i
const TEST_FILE = /(\.(test|spec)\.|(^|\/)(tests?|__tests__|spec)\/)/i
const DOC = /\.(md|mdx|txt|rst)$/i
const LOCK = /(lock\.json|\.lock|lock\.yaml)$/i

const DEBUG = /\bconsole\.(log|debug|dir|trace)\(|\bdebugger\b|^\s*print\(|\bpprint\(|\bSystem\.out\.print|\bdbg!\(|\bvar_dump\(|\bprintln!\(|\bbinding\.pry|\bbreakpoint\(\)/
const TODO = /\b(TODO|FIXME|XXX|HACK)\b/
const PLACEHOLDER = /\blorem\b|your[-_ ]api[-_ ]key|<your[-_ ][a-z-]+>|replace[-_ ]?me\b|\bchangeme\b|insert [a-z ]{1,20} here/i
const COMMENT = /^\s*(\/\/|#(?![!\[])|--\s|\/\*|\*\s)/
const CODE_LIKE = /[;{}]\s*$|^(const|let|var|function|import|export|return|def|class|await)\s|^\w[\w.]*\s*=[^=]|\w\([^)]*\)\s*;?\s*$/

const MAX_BLOCK_GAP = 3
const REFORMAT_MIN = 30
const REFORMAT_SHARE = 0.8
const MAX_COMMENT_WORDS = 6

const STOP = new Set(["the", "a", "an", "to", "of", "this", "is", "for", "and", "in", "it", "we", "our", "that", "then", "now"])
const VERBS = new Set(["increment", "decrement", "initialize", "initialise", "init", "define", "declare", "create", "assign", "call", "get", "set", "return", "import", "loop", "iterate", "check", "add", "update", "log", "print"])

interface Line {
  text: string
  added: boolean
}

// Added and removed lines of a unified diff, in order.
function changedLines(text: string): Line[] {
  const lines: Line[] = []
  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith("+++") || raw.startsWith("---")) continue
    if (raw.startsWith("+")) lines.push({ text: raw.slice(1), added: true })
    else if (raw.startsWith("-")) lines.push({ text: raw.slice(1), added: false })
    else lines.push({ text: "", added: false })
  }
  return lines
}

const words = (text: string): string[] =>
  text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "")
const stem = (word: string): string => word.replace(/(ing|ed|es|s)$/, "")

// A short comment whose words are all in the code line under it, apart from a generic verb ("Get the user" above getUser()).
function restates(comment: string, code: string): boolean {
  const body = words(comment.replace(/^\s*(\/\/|#|\/\*|\*)+\s*/, "").replace(/\*\/\s*$/, "")).filter((word) => !STOP.has(word))
  if (body.length < 1 || body.length > MAX_COMMENT_WORDS) return false
  const rest = VERBS.has(body[0] ?? "") ? body.slice(1) : body
  if (rest.length < 1 || (rest.length === body.length && body.length < 2)) return false
  const seen = new Set(words(code).map(stem))
  return rest.every((word) => seen.has(stem(word)))
}

const collapse = (text: string): string => text.replace(/\s+/g, "")

function fileFindings(file: DiffText): SlopFinding[] {
  if (LOCK.test(file.path)) return []
  const lines = changedLines(file.text)
  const code = CODE.test(file.path)
  const doc = DOC.test(file.path)
  const counts: Record<SlopKind, number> = { debug: 0, commented: 0, todo: 0, placeholder: 0, redundant: 0, reformat: 0 }
  let run: string[] = []
  const endRun = (): void => {
    if (run.length >= MAX_BLOCK_GAP && run.filter((line) => CODE_LIKE.test(line.replace(COMMENT, "").trim())).length >= 2) counts.commented += 1
    run = []
  }
  lines.forEach((line, index) => {
    if (!line.added) return endRun()
    const comment = COMMENT.test(line.text)
    if (code && !comment && !TEST_FILE.test(file.path) && DEBUG.test(line.text)) counts.debug += 1
    if (TODO.test(line.text)) counts.todo += 1
    if (!doc && PLACEHOLDER.test(line.text)) counts.placeholder += 1
    if (code && comment) run.push(line.text)
    else endRun()
    const next = lines[index + 1]
    if (code && comment && !/^\s*(\/\*|\*)/.test(line.text) && next?.added === true && !COMMENT.test(next.text) && next.text.trim() !== "" && restates(line.text, next.text)) counts.redundant += 1
  })
  endRun()
  if (code) {
    const removed = new Map<string, number>()
    for (const line of lines) if (!line.added && line.text.trim() !== "") removed.set(collapse(line.text), (removed.get(collapse(line.text)) ?? 0) + 1)
    const added = lines.filter((line) => line.added && line.text.trim() !== "")
    const same = added.filter((line) => {
      const key = collapse(line.text)
      const left = removed.get(key) ?? 0
      if (left > 0) removed.set(key, left - 1)
      return left > 0
    }).length
    if (added.length >= REFORMAT_MIN && same >= REFORMAT_SHARE * added.length) counts.reformat += 1
  }
  const kinds: SlopKind[] = ["debug", "commented", "todo", "placeholder", "redundant", "reformat"]
  return kinds.flatMap((kind) => (counts[kind] > 0 ? [{ kind, path: file.path, count: counts[kind] }] : []))
}

export function slopFindings(files: readonly DiffText[]): SlopFinding[] {
  return files.flatMap(fileFindings)
}

const LABEL: Record<SlopKind, [string, string]> = {
  debug: ["debug print", "debug prints"],
  commented: ["commented-out block", "commented-out blocks"],
  todo: ["TODO", "TODOs"],
  placeholder: ["placeholder", "placeholders"],
  redundant: ["redundant comment", "redundant comments"],
  reformat: ["file only reformatted", "files only reformatted"],
}
const ORDER: SlopKind[] = ["debug", "commented", "todo", "placeholder", "redundant", "reformat"]
const MAX_SUMMARY = 80

// Never a fail: slop only warns.
export function slopResult(findings: readonly SlopFinding[]): { state: "pass" | "warn"; summary: string } {
  if (findings.length === 0) return { state: "pass", summary: "No slop found" }
  const parts = ORDER.flatMap((kind) => {
    const count = findings.filter((finding) => finding.kind === kind).reduce((sum, finding) => sum + finding.count, 0)
    return count === 0 ? [] : [`${count} ${LABEL[kind][count === 1 ? 0 : 1]}`]
  })
  const text = parts.join(", ")
  return { state: "warn", summary: text.length > MAX_SUMMARY ? `${text.slice(0, MAX_SUMMARY - 1)}…` : text }
}
