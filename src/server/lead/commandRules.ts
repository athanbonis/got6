import { realpath } from "node:fs/promises"
import path from "node:path"
import { DEFAULT_PERMISSION_MODE, isPermissionMode, type PermissionMode } from "../../shared/permissionMode.js"
import { isBelow } from "../previews/htmlPreview.js"
import { readsOnly } from "./commandReads.js"
import { resolveProgram, type ProgramEnv, type Resolved } from "./commandProgram.js"
import type { CommandRunner } from "./commandRunner.js"
import { readOnlyEnv } from "./readEnv.js"
import { hasSubmodule, repoConfigVerdict } from "./repoConfig.js"

// When does run_command skip the owner's card? Here, and only here. The first rule: the command surely only reads, the
// real git (and for gh, the git it would find) is not one an agent could have put in a folder it works in, and the repo's
// own config can't start a program. Everything else is a card. Auto mode will get its own rule later: it goes in `decide`.

// The lead's mode as run_command sees it; anything unknown or unreadable is Ask.
export function commandMode(value: unknown): PermissionMode {
  return isPermissionMode(value) ? value : "ask"
}

export type Decision = "run" | "card"

// reads: the command surely only reads and every check around it passed. Auto asks like Ask for now.
export function decide(mode: PermissionMode, reads: boolean): Decision {
  void mode
  return reads ? "run" : "card"
}

export interface RulesDeps {
  // The approved folders, spaces, agent folders and the managed root: a program inside one is not "the real one".
  roots: () => readonly string[]
  program: () => ProgramEnv
  runner: CommandRunner
  // The command environment before the git settings (commandEnv's).
  env: () => Record<string, string>
  mode: () => unknown
}

const inside = async (file: string, roots: readonly string[]): Promise<boolean> => {
  const files = [file, await realpath(file).catch(() => file)]
  for (const root of roots) {
    if (!path.isAbsolute(root)) continue
    const same = (candidate: string, dir: string): boolean => candidate === dir || isBelow(dir, candidate)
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

// The environment to run with and nothing else, when the command may run with no card; null means a card.
export async function readPlan(input: { program: string; args: readonly string[]; folder: string; found: Resolved }, deps: RulesDeps): Promise<{ env: Record<string, string> } | null> {
  const { program, args, folder, found } = input
  const reads = found.ok && readsOnly(program, args)
  if (decide(commandMode(deps.mode()), reads) !== "run" || !found.ok) return null
  const roots = deps.roots()
  if (!(await outsideFolders(found, roots))) return null
  const io = deps.program()
  // gh starts the git it finds, so that one must be a real one too.
  const git = program === "git" ? found : await resolveProgram("git", io)
  if (!git.ok || !(await outsideFolders(git, roots))) return null
  const env = readOnlyEnv(deps.env(), io.platform)
  // Plain English messages, so "not a git repository" can be told from any other failure.
  const probe = { ...env, LC_ALL: "C", LANGUAGE: "C" }
  const config = await gitOutput(git, ["config", "--list", "--show-scope", "-z"], folder, probe, deps.runner)
  if (config === null) return null
  if (config.code === 0) {
    if (!repoConfigVerdict(config.text).ok) return null
    if (program === "git") {
      const files = await gitOutput(git, ["ls-files", "--stage", "-z"], folder, probe, deps.runner)
      if (files === null || files.code !== 0 || hasSubmodule(files.text)) return null
    }
    return { env }
  }
  // Outside any repo there is no repo config; for git that is not a place to read in.
  const noRepo = config.code === 128 && /not a git repository/i.test(config.text)
  return noRepo && program === "gh" ? { env } : null
}
