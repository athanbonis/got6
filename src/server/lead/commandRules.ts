import { realpath } from "node:fs/promises"
import path from "node:path"
import { DEFAULT_PERMISSION_MODE, isPermissionMode, stricterMode, type PermissionMode } from "../../shared/permissionMode.js"
import { isBelow } from "../previews/htmlPreview.js"
import { ghChecks, gitChecks, type AutoCtx } from "./autoChecks.js"
import { ghIntent, type GhIntent } from "./autoGh.js"
import { gitIntent, type GitIntent } from "./autoGit.js"
import { readsOnly } from "./commandReads.js"
import { resolveProgram, type ProgramEnv, type Resolved } from "./commandProgram.js"
import type { CommandRunner } from "./commandRunner.js"
import { readOnlyEnv } from "./readEnv.js"
import type { Standing } from "./repoStanding.js"
import { hasSubmodule, repoConfigVerdict } from "./repoConfig.js"

// When does run_command skip the owner's card? Here, and only here. Two rules, both ending in the same checks: the real git
// (and for gh, the git it would find) is not one an agent could have put in a folder it works in, and the repo's own config
// can't start a program.
//  - Ask and every mode: the command surely only reads (commandReads.ts).
//  - Auto only: also a short list that changes the repo or GitHub (autoGit.ts, autoGh.ts), and only in a trusted repo whose
//    remote is the one Got6 knows, with what it will really do worked out first (autoChecks.ts).
// Everything else is a card.

// The lead's mode as run_command sees it; anything unknown or unreadable is Ask.
export function commandMode(value: unknown): PermissionMode {
  return isPermissionMode(value) ? value : "ask"
}

export type Decision = "read" | "auto" | "card"

// reads: the command surely only reads. listed: it is on the Auto list (a form, not yet checked against the repo).
export function decide(mode: PermissionMode, what: { reads: boolean; listed: boolean }): Decision {
  if (what.reads) return "read"
  return mode === "auto" && what.listed ? "auto" : "card"
}

export interface RulesDeps {
  // The approved folders, spaces, agent folders and the managed root: a program inside one is not "the real one".
  roots: () => readonly string[]
  program: () => ProgramEnv
  runner: CommandRunner
  // The command environment before the git settings (commandEnv's).
  env: () => Record<string, string>
  mode: () => unknown
  // Where the repo (its main checkout's top folder, real path) stands in Got6's records: trusted or not, the mode of its
  // spaces, and its "org/repo". null for no record or any error. Without it Auto has nothing to run.
  standing?: (top: string) => Promise<Standing | null>
}

const inside = async (file: string, roots: readonly string[]): Promise<boolean> => {
  const files = [file, await realpath(file).catch(() => file)]
  for (const root of roots) {
    if (!path.isAbsolute(root)) continue
    // relative is "" for the folder itself, also in another case or with a trailing separator on Windows.
    const same = (candidate: string, dir: string): boolean => path.relative(dir, candidate) === "" || isBelow(dir, candidate)
    const dirs = [root, await realpath(root).catch(() => root)]
    if (files.some((candidate) => dirs.some((dir) => same(candidate, dir)))) return true
  }
  return false
}

// A program found by a bare name whose real file, and the name it was found by, are not inside any approved folder.
async function outsideFolders(found: Extract<Resolved, { ok: true }>, roots: readonly string[]): Promise<boolean> {
  return !(await inside(found.file, roots)) && !(await inside(found.calledAs, roots)) && !(await Promise.all(found.prefix.map((entry) => inside(entry, roots)))).some(Boolean)
}

async function gitOutput(git: Extract<Resolved, { ok: true }>, args: string[], cwd: string, env: Record<string, string>, runner: CommandRunner): Promise<{ code: number | null; text: string } | null> {
  const result = await runner.run({ file: git.launch.file, argv0: git.calledAs, args: [...git.launch.prefix, ...args], cwd, env, timeoutMs: 10_000, maxChars: 1_000_000, signal: new AbortController().signal })
  return result.end === "exit" && result.cut === 0 ? { code: result.code, text: result.output } : null
}

// What to run with no card: its environment and its arguments (a body file is already read into them). null means a card.
export interface FreePlan {
  env: Record<string, string>
  args: string[]
  // The same arguments as shown to the owner: a file read in keeps its name, not its text.
  shown: string[]
  // Files whose text was read into the arguments.
  readIn: string[]
}

// Every PATH entry is outside the approved folders: no program git or gh starts (ssh, gpg, a credential helper) can be one an agent put there.
// On Windows a name in any case is PATH, so every one counts.
export async function pathOutside(env: Record<string, string>, platform: NodeJS.Platform, roots: readonly string[]): Promise<boolean> {
  const values = platform === "win32" ? Object.entries(env).filter(([name]) => name.toUpperCase() === "PATH").map(([, value]) => value) : [env.PATH ?? ""]
  const entries = values.flatMap((value) => value.split(platform === "win32" ? ";" : ":")).filter((entry) => entry !== "")
  for (const entry of entries) if (await inside(entry, roots)) return false
  return true
}

export async function freePlan(input: { program: string; args: readonly string[]; folder: string; found: Resolved }, deps: RulesDeps): Promise<FreePlan | null> {
  const { program, args, folder, found } = input
  if (!found.ok) return null
  const reads = readsOnly(program, args)
  const intent = reads ? null : autoIntent(program, args)
  const kind = decide(commandMode(deps.mode()), { reads, listed: intent !== null })
  if (kind === "card") return null
  const roots = deps.roots()
  if (!(await outsideFolders(found, roots))) return null
  const io = deps.program()
  // gh starts the git it finds, so that one must be a real one too.
  const git = program === "git" ? found : await resolveProgram("git", io)
  if (!git.ok || !(await outsideFolders(git, roots))) return null
  const auto = kind === "auto"
  // A change to the repo runs the repo's hooks: only with nothing planted on PATH, and (below) in a repo Got6 trusts.
  if (auto && !(await pathOutside(deps.env(), io.platform, roots))) return null
  const env = readOnlyEnv(deps.env(), io.platform, auto)
  // The checks themselves run nothing from the repo: no hooks, no locks.
  const quiet = { ...readOnlyEnv(deps.env(), io.platform), LC_ALL: "C", LANGUAGE: "C" }
  const config = await gitOutput(git, ["config", "--list", "--show-scope", "-z"], folder, quiet, deps.runner)
  if (config === null) return null
  if (config.code !== 0) {
    // Outside any repo there is no repo config; for a git or gh read that is only fine for gh.
    const noRepo = config.code === 128 && /not a git repository/i.test(config.text)
    return noRepo && program === "gh" && !auto ? { env, args: [...args], shown: [...args], readIn: [] } : null
  }
  // A read runs with hooks off, so a hooks folder of the repo's own (husky) is no matter; a change would run those hooks.
  if (!repoConfigVerdict(config.text, !auto).ok) return null
  if (program === "git" || auto) {
    const files = await gitOutput(git, ["ls-files", "--stage", "-z"], folder, quiet, deps.runner)
    if (files === null || files.code !== 0 || hasSubmodule(files.text)) return null
  }
  if (!auto) return { env, args: [...args], shown: [...args], readIn: [] }
  // The repo the command really runs in: its main checkout (a linked worktree is its main checkout's), with symlinks resolved.
  const top = await mainCheckout(git, folder, quiet, deps.runner)
  const standing = top === null ? null : await deps.standing?.(top).catch(() => null)
  if (top === null || !standing?.trusted || stricterMode(commandMode(deps.mode()), standing.mode) !== "auto") return null
  const ctx: AutoCtx = { git, folder, top, env: quiet, runner: deps.runner, roots, source: standing.source }
  const checked = intent === null ? null : "what" in intent ? await ghChecks(intent, args, ctx) : await gitChecks(intent, args, ctx)
  return checked === null ? null : { env, ...checked }
}

// The main checkout's top folder, real path: the parent of the common git dir. Null when it can't be told (bare, a separate git dir).
async function mainCheckout(git: Extract<Resolved, { ok: true }>, folder: string, env: Record<string, string>, runner: CommandRunner): Promise<string | null> {
  const out = await gitOutput(git, ["rev-parse", "--path-format=absolute", "--git-common-dir"], folder, env, runner)
  if (out === null || out.code !== 0) return null
  const common = await realpath(out.text.trim()).catch(() => null)
  return common !== null && path.basename(common) === ".git" ? path.dirname(common) : null
}

function autoIntent(program: string, args: readonly string[]): GitIntent | GhIntent | null {
  return program === "git" ? gitIntent(args) : program === "gh" ? ghIntent(args) : null
}
