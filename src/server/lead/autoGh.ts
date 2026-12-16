import { anyText, matches, parseOptions, type OptionSpec, type ValueCheck } from "./readsParse.js"

// The gh commands Auto may run with no card, parsed strictly. Pull requests and issues: create, edit, comment, ready.
// Never: --web, --fill, --template, --recover, a project, a milestone, a reviewer, --edit-last, --delete-last, merge, close,
// reopen, review. A text may come in as --body or as a file (--body-file); the file is read by Got6 (autoChecks.ts). Deny by default.

export interface GhIntent {
  what: "pr create" | "pr edit" | "pr ready" | "pr comment" | "issue create" | "issue edit" | "issue comment"
  repo: string | null
  head: string | null
  number: string | null
  // Every text that will be published: title, body, comment.
  texts: string[]
  bodyFile: string | null
  hasBody: boolean
}

const REPO: ValueCheck = matches(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/)
const WORD: ValueCheck = matches(/^[A-Za-z0-9@_./:+-][A-Za-z0-9@_./:+ ,-]{0,199}$/)
const BRANCH: ValueCheck = matches(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/)
const TEXT: ValueCheck = (value) => value.length <= 20_000 && anyText(value)
const REPO_OPT = { "--repo": REPO, "-R": REPO }
const BODY = { "--body": TEXT, "-b": TEXT, "--body-file": anyText, "-F": anyText }
const TITLE = { "--title": TEXT, "-t": TEXT }
const MARKS = { "--label": WORD, "-l": WORD, "--assignee": WORD, "-a": WORD }
const EDIT_MARKS = { "--add-label": WORD, "--remove-label": WORD, "--add-assignee": WORD, "--remove-assignee": WORD }

const spec = (flags: string[], values: Record<string, ValueCheck>): OptionSpec => ({ flags, values: { ...REPO_OPT, ...values }, separate: "all" })

const SPECS: Record<GhIntent["what"], { spec: OptionSpec; number: boolean; need: "create" | "edit" | "comment" | "ready" }> = {
  "pr create": { spec: spec(["--draft", "-d"], { ...TITLE, ...BODY, ...MARKS, "--base": WORD, "-B": WORD, "--head": BRANCH, "-H": BRANCH }), number: false, need: "create" },
  "pr edit": { spec: spec([], { ...TITLE, ...BODY, ...EDIT_MARKS, "--base": WORD, "-B": WORD }), number: true, need: "edit" },
  "pr ready": { spec: spec([], {}), number: true, need: "ready" },
  "pr comment": { spec: spec([], BODY), number: true, need: "comment" },
  "issue create": { spec: spec([], { ...TITLE, ...BODY, ...MARKS }), number: false, need: "create" },
  "issue edit": { spec: spec([], { ...TITLE, ...BODY, ...EDIT_MARKS }), number: true, need: "edit" },
  "issue comment": { spec: spec([], BODY), number: true, need: "comment" },
}

const first = (values: ReadonlyMap<string, readonly string[]>, ...names: string[]): string[] => names.flatMap((name) => values.get(name) ?? [])

export function ghIntent(args: readonly string[]): GhIntent | null {
  const [group, verb, ...rest] = args
  const key = `${group} ${verb}`
  const entry = Object.hasOwn(SPECS, key) ? SPECS[key as GhIntent["what"]] : undefined
  if (entry === undefined) return null
  const p = parseOptions(entry.spec, rest)
  if (p === null || p.dashes || p.afterDashes.length > 0) return null
  const number = p.positionals[0] ?? null
  if (p.positionals.length !== (entry.number ? 1 : 0) || (number !== null && !/^\d{1,9}$/.test(number))) return null
  const repos = first(p.values, "--repo", "-R")
  const heads = first(p.values, "--head", "-H")
  const bodies = first(p.values, "--body", "-b")
  const files = first(p.values, "--body-file", "-F")
  const titles = first(p.values, "--title", "-t")
  if (repos.length > 1 || heads.length > 1 || bodies.length + files.length > 1 || titles.length > 1) return null
  // Without a head, gh create may push by itself; without a title or body it would ask.
  if (key === "pr create" && heads.length !== 1) return null
  if (entry.need === "create" && (titles.length !== 1 || bodies.length + files.length !== 1)) return null
  if (entry.need === "comment" && bodies.length + files.length !== 1) return null
  const texts = [...titles, ...bodies, ...first(p.values, "--label", "-l", "--add-label", "--remove-label", "--assignee", "-a", "--add-assignee", "--remove-assignee")]
  return { what: key as GhIntent["what"], repo: repos[0] ?? null, head: heads[0] ?? null, number, texts, bodyFile: files[0] ?? null, hasBody: bodies.length + files.length === 1 }
}
