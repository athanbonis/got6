import { constants } from "node:fs"
import { copyFile, lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { checkSetupPath } from "../../shared/worktreeSetup.js"
import type { GitResult, GitRunner } from "../core/git.js"
import { isInside } from "./worktreeCleanup.js"
import { withExcludeLine, withGot6Block } from "./worktreeInclude.js"

// Files a new worktree gets from the space's main clone: only git-ignored regular files inside it.

export const MAX_SETUP_FILE_BYTES = 1024 * 1024
const MAX_CANDIDATES = 30
const MAX_COPIED = 100
// Folders where a monorepo keeps its apps; one level down, .env files only.
const NESTED_PARENTS = ["apps", "packages", "services"]
const ENV_FILE = /^\.env(\..+)?$/i
// Never offered: git's own files (and the include file, passed in).
const NEVER = new Set([".git", ".gitignore", ".gitattributes", ".gitmodules", ".DS_Store"])
// The same read-only flags as changesReader: no fsmonitor hooks, no lock files.
const SAFE = ["-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "--no-optional-locks"]

async function readOptionalText(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

function nulList(stdout: string): string[] {
  return stdout.split("\0").filter((entry) => entry !== "")
}

// The home is a repo's top folder, where .worktreeinclude lives.
export async function isRepoTop(home: string, git: GitRunner): Promise<boolean> {
  const top = await git(home, [...SAFE, "rev-parse", "--show-toplevel"])
  if (top.code !== 0) return false
  const [a, b] = await Promise.all([realpath(home).catch(() => null), realpath(top.stdout.trim()).catch(() => null)])
  return a !== null && b !== null && isInside(a, b) && isInside(b, a)
}

// Which of these paths git ignores in the home. An empty list when git can't tell.
export async function ignoredOf(home: string, files: readonly string[], git: GitRunner): Promise<Set<string>> {
  if (files.length === 0) return new Set()
  const result = await git(home, [...SAFE, "check-ignore", "--", ...files])
  // 1 means none is ignored. One path per line; a path with a line break never passes checkSetupPath.
  if (result.code !== 0) return new Set()
  return new Set(result.stdout.split(/\r?\n/).filter((file) => file !== "").map((file) => file.replace(/\\/g, "/")))
}

// A regular file inside the home, no link on the way, and small. Null when it is one.
export async function copyableProblem(home: string, file: string): Promise<string | null> {
  if (checkSetupPath(file) === null) return "not a plain path"
  const realHome = await realpath(home).catch(() => null)
  if (realHome === null) return "home missing"
  const full = path.join(realHome, ...file.split("/"))
  const info = await lstat(full).catch(() => null)
  if (info === null) return "missing"
  if (!info.isFile()) return "not a file"
  if (info.size > MAX_SETUP_FILE_BYTES) return "too large"
  // A link or junction in a parent folder shows as a different real path.
  const real = await realpath(full).catch(() => null)
  if (real === null || !isInside(real, full) || !isInside(full, real) || !isInside(real, realHome)) return "outside the home"
  return null
}

async function candidateNames(home: string, includeFile: string): Promise<string[]> {
  const found: string[] = []
  const root = await readdir(home, { withFileTypes: true }).catch(() => [])
  for (const entry of root) {
    if (entry.isFile() && entry.name.startsWith(".") && !NEVER.has(entry.name) && entry.name !== includeFile) found.push(entry.name)
  }
  for (const parent of NESTED_PARENTS) {
    const dirs = await readdir(path.join(home, parent), { withFileTypes: true }).catch(() => [])
    for (const dir of dirs) {
      if (!dir.isDirectory()) continue
      const inner = await readdir(path.join(home, parent, dir.name), { withFileTypes: true }).catch(() => [])
      for (const entry of inner) if (entry.isFile() && ENV_FILE.test(entry.name)) found.push(`${parent}/${dir.name}/${entry.name}`)
    }
  }
  return found.filter((file) => checkSetupPath(file) !== null).sort().slice(0, MAX_CANDIDATES * 2)
}

// Ignored dotfiles at the home's top, and .env files one level under apps/, packages/ and services/.
export async function suggestFiles(home: string, includeFile: string, git: GitRunner): Promise<string[]> {
  const names = await candidateNames(home, includeFile)
  const ignored = await ignoredOf(home, names, git)
  const out: string[] = []
  for (const name of names) {
    if (out.length >= MAX_CANDIDATES) break
    if (ignored.has(name) && (await copyableProblem(home, name)) === null) out.push(name)
  }
  return out
}

// Null when every file may be listed; otherwise the first one that may not.
export async function unlistableFile(home: string, files: readonly string[], git: GitRunner): Promise<string | null> {
  const ignored = await ignoredOf(home, files, git)
  for (const file of files) {
    if (!ignored.has(file)) return file
    if ((await copyableProblem(home, file)) !== null) return file
  }
  return null
}

export async function readIncludeFile(home: string, includeFile: string): Promise<string | null> {
  return readOptionalText(path.join(home, includeFile))
}

// Writes Got6's block. A file Got6 makes is kept out of git status through .git/info/exclude; one left empty and untracked is removed.
export async function saveIncludeFiles(home: string, includeFile: string, files: readonly string[], git: GitRunner): Promise<void> {
  const file = path.join(home, includeFile)
  const before = await readOptionalText(file)
  const next = withGot6Block(before, files)
  if (next === null) {
    if (before === null) return
    const tracked = (await git(home, [...SAFE, "ls-files", "--error-unmatch", "--", includeFile])).code === 0
    if (tracked) await writeFile(file, "", "utf8")
    else await rm(file, { force: true })
    return
  }
  if (before === null) {
    const common = await git(home, [...SAFE, "rev-parse", "--path-format=absolute", "--git-common-dir"])
    if (common.code !== 0) throw new Error("not a git checkout")
    const info = path.join(common.stdout.trim(), "info")
    await mkdir(info, { recursive: true })
    const exclude = path.join(info, "exclude")
    await writeFile(exclude, withExcludeLine(await readOptionalText(exclude), `/${includeFile}`), "utf8")
  }
  if (next !== before) await writeFile(file, next, "utf8")
}

// What the agent would copy: untracked files matching the include file that git also ignores.
export async function includedFiles(home: string, includeFile: string, git: GitRunner): Promise<string[]> {
  if ((await readIncludeFile(home, includeFile)) === null) return []
  const matched = await git(home, [...SAFE, "ls-files", "-z", "--others", "--ignored", `--exclude-from=${path.join(home, includeFile)}`])
  if (matched.code !== 0) return []
  const candidates = nulList(matched.stdout).map((file) => file.replace(/\\/g, "/")).filter((file) => checkSetupPath(file) !== null).slice(0, MAX_COPIED)
  const ignored = await ignoredOf(home, candidates, git)
  return candidates.filter((file) => ignored.has(file))
}

export interface CopyResult {
  copied: number
  skipped: string[]
}

// Copies into a worktree Got6 just made; never overwrites, never leaves it.
export async function copyIntoWorktree(home: string, worktree: string, files: readonly string[]): Promise<CopyResult> {
  const realTree = await realpath(worktree)
  let copied = 0
  const skipped: string[] = []
  for (const file of files) {
    if ((await copyableProblem(home, file)) !== null) {
      skipped.push(file)
      continue
    }
    const target = path.join(realTree, ...file.split("/"))
    try {
      await mkdir(path.dirname(target), { recursive: true })
      const parent = await realpath(path.dirname(target))
      if (!isInside(parent, realTree)) throw new Error("outside")
      await copyFile(path.join(home, ...file.split("/")), target, constants.COPYFILE_EXCL)
      copied++
    } catch {
      skipped.push(file)
    }
  }
  return { copied, skipped }
}

// The main checkout of the repo a folder is in: the first entry git lists.
export async function mainCheckout(folder: string, git: GitRunner): Promise<string | null> {
  const listed = await git(folder, ["worktree", "list", "--porcelain"])
  if (listed.code !== 0) return null
  const first = listed.stdout.replace(/\r\n/g, "\n").split("\n").find((line) => line.startsWith("worktree "))
  return first === undefined ? null : path.resolve(first.slice("worktree ".length))
}

// A new branch from the remote's default branch when known, else from HEAD; never tracking it, so a push never lands there.
// slowGit runs the add itself, which checks out every file and can take minutes in a large repo.
// startPoint: a kept ref (worktrees/keptRef.ts) to start from instead.
export async function addWorktreeResult(repo: string, folder: string, branch: string, git: GitRunner, slowGit: GitRunner = git, startPoint?: string): Promise<GitResult> {
  if (startPoint !== undefined) return slowGit(repo, ["worktree", "add", "--no-track", "-b", branch, "--", folder, startPoint])
  const remoteHead = await git(repo, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/HEAD"])
  const base = remoteHead.code === 0 ? "refs/remotes/origin/HEAD" : "HEAD"
  return slowGit(repo, ["worktree", "add", "--no-track", "-b", branch, "--", folder, base])
}

export async function addWorktree(repo: string, folder: string, branch: string, git: GitRunner, startPoint?: string): Promise<boolean> {
  return (await addWorktreeResult(repo, folder, branch, git, git, startPoint)).code === 0
}
