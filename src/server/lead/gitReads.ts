import { anyText, isNumber, matches, oneOf, parseOptions, type OptionSpec, type Parsed, type ValueCheck } from "./readsParse.js"

// The git commands that surely only read, each with exactly the options it may have. Anything else is not here.
// Nothing here can write a file (--output), start a program (--ext-diff, -O, --upload-pack, gpg through %G), reach the
// network, or read outside the repo (--no-index, absolute and ".." paths). Pure.

// A revision or a path word: nothing absolute, no ".." step, no drive or share. (A range such as a..b has no ".." step.)
export function plainPathWord(word: string): boolean {
  if (/^[\\/]/.test(word) || /^[A-Za-z]:/.test(word) || word.startsWith("~")) return false
  return !word.split(/[\\/]/).includes("..")
}

// A format text that could run gpg (%G..., %(signature...)).
const formatText: ValueCheck = (value) => !value.includes("%G") && !/signature/i.test(value)
const dateText = matches(/^[A-Za-z0-9:._+\-/,% ]{1,100}$/)
const diffFilter = matches(/^[A-Za-z]{1,26}$/)
const refName = matches(/^[A-Za-z0-9][A-Za-z0-9._/@{}^~:+-]{0,200}$/)

const PATHS = (p: Parsed): boolean => [...p.positionals, ...p.afterDashes].every(plainPathWord)
const NONE = (p: Parsed): boolean => p.positionals.length === 0 && p.afterDashes.length === 0
const atMost = (count: number) => (p: Parsed): boolean => p.positionals.length <= count && p.afterDashes.length === 0 && p.positionals.every(plainPathWord)

const DIFF_SHAPE = ["--stat", "--shortstat", "--numstat", "--name-only", "--name-status", "--summary", "--patch", "-p", "--no-patch", "-s", "--no-color", "--no-renames", "-w", "--ignore-all-space", "--ignore-space-change", "-b", "--minimal", "--patience", "--histogram", "-M", "--relative", "--binary", "--full-index", "--abbrev-commit", "--no-abbrev-commit"]
const DIFF_VALUES: Record<string, ValueCheck> = {
  "--unified": isNumber,
  "--abbrev": isNumber,
  "--diff-algorithm": oneOf("myers", "minimal", "patience", "histogram"),
  "--diff-filter": diffFilter,
  "--word-diff": oneOf("plain", "color", "porcelain", "none"),
  "--color": oneOf("never", "always", "auto"),
}

const LOG: OptionSpec = {
  flags: [...DIFF_SHAPE, "--oneline", "--graph", "--decorate", "--no-decorate", "--all", "--branches", "--tags", "--remotes", "--merges", "--no-merges", "--first-parent", "--reverse", "--follow", "--topo-order", "--date-order", "--author-date-order", "--ancestry-path", "--simplify-by-decoration", "--left-right", "--cherry-pick", "--boundary", "--full-history", "--use-mailmap", "--no-use-mailmap", "--regexp-ignore-case", "-i", "--extended-regexp", "-E", "--fixed-strings", "-F", "--all-match", "--relative-date", "--full-diff", "--source", "-z"],
  values: { ...DIFF_VALUES, "--decorate": oneOf("short", "full", "auto", "no"), "--date": dateText, "--pretty": formatText, "--format": formatText, "--max-count": isNumber, "--skip": isNumber, "--since": dateText, "--until": dateText, "--after": dateText, "--before": dateText, "--author": anyText, "--committer": anyText, "--grep": anyText, "-n": isNumber, "-S": anyText, "-G": anyText },
  count: true,
}

const DIFF: OptionSpec = {
  flags: [...DIFF_SHAPE, "--cached", "--staged", "--check", "--exit-code", "--merge-base", "--no-ext-diff", "--no-textconv"],
  values: DIFF_VALUES,
}

const STATUS: OptionSpec = {
  flags: ["-s", "--short", "-b", "--branch", "--porcelain", "-z", "--long", "--show-stash", "--ahead-behind", "--no-ahead-behind", "--renames", "--no-renames", "--ignored", "-u"],
  values: { "--porcelain": oneOf("v1", "v2"), "--untracked-files": oneOf("no", "normal", "all"), "--ignored": oneOf("traditional", "matching", "no") },
}

const REF_LIST = ["--contains", "--merged", "--no-merged", "--points-at"]
const BRANCH: OptionSpec = {
  flags: ["-a", "-r", "-v", "-vv", "--verbose", "--list", "-l", "--show-current", "--no-color"],
  values: { "--contains": refName, "--merged": refName, "--no-merged": refName, "--points-at": refName, "--sort": matches(/^-?[a-z:]{1,40}$/), "--format": formatText },
  separate: REF_LIST,
}
const TAG: OptionSpec = {
  flags: ["--list", "-l", "--no-color"],
  values: { "--contains": refName, "--no-contains": refName, "--merged": refName, "--no-merged": refName, "--points-at": refName, "--sort": matches(/^-?[a-z:]{1,40}$/), "--format": formatText },
  separate: ["--contains", "--no-contains", "--merged", "--no-merged", "--points-at"],
}
// Without --list a positional would make a branch or a tag, so it is only a pattern with --list.
const listedOnly = (p: Parsed): boolean => (p.positionals.length === 0 || p.flags.has("--list") || p.flags.has("-l")) && p.afterDashes.length === 0 && p.positionals.every((word) => /^[A-Za-z0-9._/*?[\]-]{1,200}$/.test(word))

const REF_ARGS: OptionSpec = { flags: ["--heads", "--tags", "--head", "-d", "--dereference", "--hash", "-q", "--quiet"], values: { "--verify": () => false } }

const specs: Record<string, [OptionSpec, (p: Parsed) => boolean]> = {
  status: [STATUS, PATHS],
  log: [LOG, PATHS],
  show: [LOG, PATHS],
  diff: [DIFF, PATHS],
  "rev-parse": [{ flags: ["--show-toplevel", "--git-dir", "--git-common-dir", "--absolute-git-dir", "--abbrev-ref", "--short", "--verify", "--is-inside-work-tree", "--is-bare-repository", "--show-prefix", "--show-cdup", "--symbolic-full-name", "-q", "--quiet"], values: { "--short": isNumber } }, (p) => p.afterDashes.length === 0 && p.positionals.every(plainPathWord)],
  branch: [BRANCH, listedOnly],
  tag: [TAG, listedOnly],
  "ls-files": [{ flags: ["-c", "--cached", "-s", "--stage", "-m", "--modified", "-o", "--others", "-d", "--deleted", "--exclude-standard", "-z", "--directory", "--full-name", "--no-empty-directory"] }, PATHS],
  "ls-tree": [{ flags: ["-r", "-t", "-d", "--name-only", "--long", "-l", "-z", "--full-name", "--full-tree"], values: { "--abbrev": isNumber } }, PATHS],
  "cat-file": [{ flags: ["-p", "-t", "-s", "-e"] }, (p) => p.positionals.length === 1 && p.afterDashes.length === 0 && p.positionals.every(plainPathWord) && p.flags.size === 1],
  blame: [{ flags: ["-w", "-s", "-e", "--porcelain", "--line-porcelain", "--first-parent"], values: { "-L": matches(/^[0-9A-Za-z,+\-/^$]{1,60}$/) } }, PATHS],
  grep: [{ flags: ["-n", "-i", "-w", "-I", "-l", "-L", "-c", "-v", "-F", "-E", "-P", "-q", "-a", "-h", "-H", "--count", "--name-only", "--files-with-matches", "--files-without-match", "--line-number", "--ignore-case", "--word-regexp", "--invert-match", "--fixed-strings", "--extended-regexp", "--untracked", "--no-color", "--full-name", "--and", "--or", "--not", "--all-match"], values: { "-e": anyText, "-A": isNumber, "-B": isNumber, "-C": isNumber, "--max-depth": isNumber } }, PATHS],
  shortlog: [{ flags: ["-s", "-n", "-e", "--summary", "--numbered", "--email"] }, PATHS],
  describe: [{ flags: ["--tags", "--always", "--long", "--all"], values: { "--abbrev": isNumber, "--match": anyText } }, atMost(1)],
  "merge-base": [{ flags: ["--is-ancestor", "--all"] }, (p) => p.positionals.length >= 2 && p.positionals.length <= 6 && p.afterDashes.length === 0 && p.positionals.every(plainPathWord)],
  "for-each-ref": [{ flags: ["--shell"].slice(1), values: { "--format": formatText, "--sort": matches(/^-?[a-z:]{1,40}$/), "--count": isNumber, "--points-at": refName, "--merged": refName, "--no-merged": refName, "--contains": refName }, separate: ["--points-at", "--merged", "--no-merged", "--contains"] }, PATHS],
  "show-ref": [REF_ARGS, (p) => p.afterDashes.length === 0 && p.positionals.every(plainPathWord)],
  "symbolic-ref": [{ flags: ["--short", "-q"] }, (p) => p.positionals.length === 1 && p.afterDashes.length === 0 && p.positionals.every(plainPathWord)],
}

// remote: only the list, -v and get-url. show, update and prune ask the remote.
function remoteReads(args: readonly string[]): boolean {
  if (args.length === 0 || (args.length === 1 && args[0] === "-v")) return true
  if (args[0] !== "get-url") return false
  const p = parseOptions({ flags: ["--push", "--all"] }, args.slice(1))
  return p !== null && p.positionals.length === 1 && p.afterDashes.length === 0 && /^[A-Za-z0-9._-]{1,100}$/.test(p.positionals[0] as string)
}

// stash: only the list, and show of one stash. Anything else changes the stash or the tree.
function stashReads(args: readonly string[]): boolean {
  if (args.length === 1 && args[0] === "list") return true
  if (args[0] !== "show") return false
  const p = parseOptions({ flags: ["--stat", "-p", "--patch", "--name-only", "--name-status", "--numstat", "--shortstat"] }, args.slice(1))
  return p !== null && p.afterDashes.length === 0 && p.positionals.length <= 1 && p.positionals.every((word) => /^stash@\{\d{1,4}\}$/.test(word))
}

function worktreeReads(args: readonly string[]): boolean {
  if (args[0] !== "list") return false
  const p = parseOptions({ flags: ["--porcelain", "-z", "-v", "--verbose"] }, args.slice(1))
  return p !== null && NONE(p)
}

// reflog: no subcommand or show. expire, delete and exists are never taken as a ref.
const REFLOG_WORDS = new Set(["expire", "delete", "exists", "drop"])
function reflogReads(args: readonly string[]): boolean {
  const rest = args[0] === "show" ? args.slice(1) : args
  const p = parseOptions({ flags: ["--oneline", "--date=iso", "--no-abbrev-commit", "--abbrev-commit", "--all"], values: { "-n": isNumber, "--date": dateText }, count: true }, rest)
  return p !== null && p.afterDashes.length === 0 && p.positionals.length <= 1 && p.positionals.every((word) => plainPathWord(word) && !REFLOG_WORDS.has(word))
}

function notesReads(args: readonly string[]): boolean {
  const [what, ...rest] = args
  return (what === "list" || what === "show") && rest.length <= 1 && rest.every((word) => refName(word))
}

export function gitReadsOnly(args: readonly string[]): boolean {
  const [name, ...rest] = args
  if (name === undefined) return false
  if (name === "--version" || name === "version") return rest.length === 0
  if (name === "remote") return remoteReads(rest)
  if (name === "stash") return stashReads(rest)
  if (name === "worktree") return worktreeReads(rest)
  if (name === "reflog") return reflogReads(rest)
  if (name === "notes") return notesReads(rest)
  const entry = Object.hasOwn(specs, name) ? specs[name] : undefined
  if (entry === undefined) return false
  const parsed = parseOptions(entry[0], rest)
  return parsed !== null && entry[1](parsed)
}
