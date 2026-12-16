import { anyText, isNumber, matches, oneOf, parseOptions, type OptionSpec, type Parsed, type ValueCheck } from "./readsParse.js"

// The gh commands that surely only read. gh's options may all have their value in the next word. Nothing here opens a
// browser (--web, -w), shows a token, sends a body or a header, uses another host, downloads or checks out, or runs an
// extension or alias. Pure.

const REPO: ValueCheck = matches(/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/)
const WORD: ValueCheck = matches(/^[A-Za-z0-9@_./:+-][A-Za-z0-9@_./:+ -]{0,199}$/)
const FIELDS: ValueCheck = matches(/^[A-Za-z0-9,]{1,300}$/)
const STATE: ValueCheck = matches(/^[a-z]{1,20}$/)

// gh's --jq runs inside gh (gojq). It can read gh's environment (env, $ENV, which holds tokens), read input, load modules, and write to stderr.
const JQ_UNSAFE = /\b(env|ENV|input|inputs|input_filename|input_line_number|debug|stderr|halt|halt_error|import|include|modulemeta|get_search_list)\b|\$__|\$ENV/
export const jqSafe: ValueCheck = (value) => value.length > 0 && value.length <= 2000 && !JQ_UNSAFE.test(value) && /^[\x20-\x7e]+$/.test(value)

// A pull request, issue, run or release word: a number, a #number, a branch or a tag; never a URL (it could name another host).
const SELECTOR: ValueCheck = (value) => /^[A-Za-z0-9#][A-Za-z0-9._/:@+#-]{0,199}$/.test(value) && !value.includes("//")

const JSON_OUT = { "--json": FIELDS, "--jq": jqSafe, "-q": jqSafe }
const COMMON = { "--repo": REPO, "-R": REPO, ...JSON_OUT }
const LIMIT = { "--limit": isNumber, "-L": isNumber }

const spec = (flags: string[], values: Record<string, ValueCheck>): OptionSpec => ({ flags, values: { ...COMMON, ...values }, separate: "all" })

const upTo = (count: number, check: ValueCheck = SELECTOR) => (p: Parsed): boolean => p.positionals.length <= count && p.afterDashes.length === 0 && p.positionals.every(check)
const noWords = upTo(0)

const LIST_FILTERS = { ...LIMIT, "--state": STATE, "-s": STATE, "--author": WORD, "-A": WORD, "--assignee": WORD, "-a": WORD, "--label": WORD, "-l": WORD, "--search": anyText, "-S": anyText }

const table: Record<string, [OptionSpec, (p: Parsed) => boolean]> = {
  "pr list": [spec(["--draft", "-d"], { ...LIST_FILTERS, "--base": WORD, "-B": WORD, "--head": WORD, "-H": WORD }), noWords],
  "pr view": [spec(["--comments", "-c"], {}), upTo(1)],
  "pr diff": [spec(["--name-only", "--patch"], { "--color": oneOf("never", "always", "auto") }), upTo(1)],
  "pr checks": [spec(["--required"], {}), upTo(1)],
  "pr status": [spec(["--conflict-status", "-c"], {}), noWords],
  "issue list": [spec([], LIST_FILTERS), noWords],
  "issue view": [spec(["--comments", "-c"], {}), upTo(1)],
  "issue status": [spec([], {}), noWords],
  "run list": [spec([], { ...LIMIT, "--branch": WORD, "-b": WORD, "--workflow": WORD, "--status": STATE, "-s": STATE, "--user": WORD, "-u": WORD, "--event": WORD, "-e": WORD, "--commit": WORD, "-c": WORD }), noWords],
  "run view": [spec(["--log", "--log-failed", "--verbose", "-v"], { "--job": isNumber, "-j": isNumber, "--attempt": isNumber, "-a": isNumber }), upTo(1, matches(/^\d{1,20}$/))],
  "repo view": [spec([], { "--branch": WORD, "-b": WORD }), upTo(1, REPO)],
  "repo list": [spec(["--fork", "--source", "--archived", "--no-archived"], { ...LIMIT, "--visibility": STATE, "--topic": WORD, "--language": WORD, "-l": WORD }), upTo(1, matches(/^[A-Za-z0-9_.-]{1,100}$/))],
  "release list": [spec(["--exclude-drafts", "--exclude-pre-releases"], { ...LIMIT, "--order": STATE }), noWords],
  "release view": [spec([], {}), upTo(1)],
  "workflow list": [spec(["--all", "-a"], LIMIT), noWords],
  "workflow view": [spec(["--yaml", "-y"], { "--ref": WORD, "-r": WORD }), (p) => p.positionals.length === 1 && p.afterDashes.length === 0 && SELECTOR(p.positionals[0] as string)],
  "label list": [spec([], { ...LIMIT, "--order": STATE, "--sort": STATE, "--search": anyText, "-S": anyText }), noWords],
}

const SEARCH_VALUES = { ...LIMIT, "--owner": WORD, "--state": STATE, "--author": WORD, "--label": WORD, "--language": WORD, "--sort": STATE, "--order": STATE, "--match": WORD, "--archived": STATE }
// A search's words are its query; after -- they are query words too.
const queryWords = (p: Parsed): boolean => [...p.positionals, ...p.afterDashes].every((word) => word.length <= 500)
for (const kind of ["prs", "issues", "repos", "commits"]) table[`search ${kind}`] = [spec([], SEARCH_VALUES), queryWords]

// gh api, as a GET of a path on the default host: no method but GET, no body, no header, no other host, no graphql, no cache file.
const ENDPOINT = /^\/?[A-Za-z0-9_][A-Za-z0-9_.{}/-]*(\?[A-Za-z0-9_.{}=&%,+/-]*)?$/
const API: OptionSpec = { flags: ["--paginate", "--slurp", "-i", "--include", "--silent"], values: { "--method": (v) => v === "GET", "-X": (v) => v === "GET", "--jq": jqSafe, "-q": jqSafe }, separate: "all" }
function apiReads(args: readonly string[]): boolean {
  const p = parseOptions(API, args)
  if (p === null || p.positionals.length !== 1 || p.afterDashes.length !== 0 || p.dashes) return false
  const endpoint = p.positionals[0] as string
  return ENDPOINT.test(endpoint) && endpoint.replace(/^\//, "").split(/[/?]/)[0]?.toLowerCase() !== "graphql"
}

export function ghReadsOnly(args: readonly string[]): boolean {
  const [group, verb, ...rest] = args
  if (group === "--version") return verb === undefined
  if (group === "api") return apiReads([verb, ...rest].filter((word): word is string => word !== undefined))
  if (group === "auth") return verb === "status" && rest.length === 0
  if (group === undefined || verb === undefined) return false
  const entry = Object.hasOwn(table, `${group} ${verb}`) ? table[`${group} ${verb}`] : undefined
  if (entry === undefined) return false
  const parsed = parseOptions(entry[0], rest)
  return parsed !== null && entry[1](parsed)
}
