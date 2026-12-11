import path from "node:path"
import type { GitRunner } from "../core/git.js"
import { isAtOrUnder, type Move } from "../core/pathRewrite.js"
import { remoteRepoSpec, sameRepo } from "../../shared/repoSpec.js"

// A repo in the old projects folder that is cloned in the new one already: when the old copy holds nothing that is
// not on GitHub, the data moves to the kept clone and each old worktree is made again there. The old copy stays.

export interface Worktree {
  path: string
  bare: boolean
  // The branch checked out, without refs/heads/; null when detached.
  branch: string | null
  head: string | null
}

// `git worktree list --porcelain`: the main checkout first, then each linked one.
export function parseWorktreeList(output: string): Worktree[] {
  return output
    .split(/\r?\n\r?\n/)
    .map((block) => block.split(/\r?\n/))
    .flatMap((lines) => {
      const line = lines.find((entry) => entry.startsWith("worktree "))
      if (line === undefined) return []
      const branch = lines.find((entry) => entry.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length) ?? null
      const head = lines.find((entry) => entry.startsWith("HEAD "))?.slice("HEAD ".length) ?? null
      return [{ path: path.resolve(line.slice("worktree ".length)), bare: lines.includes("bare"), branch, head }]
    })
}

// A main checkout's untracked agent worktrees are not changes.
const AGENT_WORKTREES = ".claude/worktrees/"

// `git status --porcelain -z`: whether anything but untracked agent worktrees is listed.
export function hasChanges(output: string): boolean {
  return output
    .split("\0")
    .filter((entry) => entry !== "")
    .some((entry) => !(entry.startsWith("?? ") && entry.slice(3).startsWith(AGENT_WORKTREES)))
}

export interface MergeWorktree {
  from: string
  to: string
  branch: string | null
  head: string
  // Made in the kept clone already (an earlier start).
  exists: boolean
}

export type Dedupe = { ok: true; keep: string; worktrees: MergeWorktree[] } | { ok: false; why: string }

export interface DedupeDeps {
  oldRoot: string
  git: GitRunner
  exists: (folder: string) => boolean
  // Where a folder of the old copy goes in the new projects folder.
  targetOf: (folder: string) => string
  win: boolean
}

const failed = (why: string): Dedupe => ({ ok: false, why })

async function originOf(folder: string, git: GitRunner): Promise<ReturnType<typeof remoteRepoSpec>> {
  const remote = await git(folder, ["remote", "get-url", "origin"])
  return remote.code === 0 ? remoteRepoSpec(remote.stdout) : null
}

// Output that is not empty, or a failed call: either way not proven clean.
async function anything(folder: string, args: string[], git: GitRunner): Promise<boolean> {
  const result = await git(folder, args)
  return result.code !== 0 || result.stdout.trim() !== ""
}

// Changes nothing: whether the old copy at main (with its worktrees) can give way to the clone already in the new folder.
// worktrees: git's list, main checkout first.
export async function checkDedupe(main: string, worktrees: readonly Worktree[], deps: DedupeDeps): Promise<Dedupe> {
  const { git, win } = deps
  const keep = deps.targetOf(main)
  if (!deps.exists(keep)) return failed("only part of it is there")
  const [mine, kept] = await Promise.all([originOf(main, git), originOf(keep, git)])
  if (mine === null || kept === null) return failed("no GitHub remote to compare")
  if (!sameRepo(mine, kept)) return failed("a different repo")
  // The list starts with the main checkout.
  const linked = worktrees.slice(1).filter((worktree) => !worktree.bare && deps.exists(worktree.path))
  const outside = linked.find((worktree) => !isAtOrUnder(deps.oldRoot, worktree.path, win))
  if (outside !== undefined) return failed(`a worktree outside the old folder: ${outside.path}`)
  if (await anything(main, ["stash", "list"], git)) return failed("it has a stash")
  if (await anything(main, ["rev-list", "-n", "1", "--branches", "--not", "--remotes"], git)) return failed("a branch has unpushed commits")
  for (const folder of [main, ...linked.map((worktree) => worktree.path)]) {
    const status = await git(folder, ["status", "--porcelain", "-z", "--untracked-files=all"])
    if (status.code !== 0 || hasChanges(status.stdout)) return failed(`uncommitted changes in ${path.basename(folder)}`)
    if (await anything(folder, ["rev-list", "-n", "1", "HEAD", "--not", "--remotes"], git)) return failed(`unpushed commits in ${path.basename(folder)}`)
  }
  const keptList = await git(keep, ["worktree", "list", "--porcelain"])
  const keptTrees = new Set(parseWorktreeList(keptList.code === 0 ? keptList.stdout : "").map((worktree) => (win ? worktree.path.toLowerCase() : worktree.path)))
  const out: MergeWorktree[] = []
  for (const worktree of linked) {
    const to = deps.targetOf(worktree.path)
    const exists = deps.exists(to)
    if (exists && !keptTrees.has(win ? to.toLowerCase() : to)) return failed(`${path.basename(to)} is taken there`)
    if (worktree.head === null) return failed(`no commit in ${path.basename(worktree.path)}`)
    out.push({ from: worktree.path, to, branch: worktree.branch, head: worktree.head, exists })
  }
  return { ok: true, keep, worktrees: out }
}

export interface MergeDeps {
  git: GitRunner
  // For `worktree add`: a big checkout outlasts the normal git timeout. Defaults to git.
  slowGit?: GitRunner
  // `git fetch origin` in the kept clone, network-pinned; false when it failed.
  fetch: (folder: string) => Promise<boolean>
  // Copies the old worktree's include-file files into the new one, as for any new worktree.
  copyIncluded: (from: string, to: string) => Promise<void>
  log: (line: string) => void
}

async function addArgs(keep: string, worktree: MergeWorktree, git: GitRunner): Promise<string[] | string> {
  if (worktree.branch === null) return ["worktree", "add", "--detach", "--", worktree.to, worktree.head]
  const local = await git(keep, ["rev-parse", "--verify", "--quiet", `refs/heads/${worktree.branch}`])
  if (local.code !== 0) return ["worktree", "add", "--track", "-b", worktree.branch, "--", worktree.to, `origin/${worktree.branch}`]
  if (local.stdout.trim() !== worktree.head) return `branch ${worktree.branch} differs in the kept clone`
  return ["worktree", "add", "--", worktree.to, worktree.branch]
}

// Makes each old worktree again in the kept clone. A worktree that could not be made keeps its old path (identity move),
// so nothing stored points at a folder that is not there.
export async function mergeInto(keep: string, worktrees: readonly MergeWorktree[], deps: MergeDeps): Promise<{ moves: Move[]; failed: string[] }> {
  const moves: Move[] = []
  const notMade: string[] = []
  if (worktrees.some((worktree) => !worktree.exists) && !(await deps.fetch(keep))) deps.log(`git fetch in ${keep} failed`)
  for (const worktree of worktrees) {
    if (worktree.exists) continue
    const args = await addArgs(keep, worktree, deps.git)
    const result = typeof args === "string" ? { code: 1, stdout: "", stderr: args } : await (deps.slowGit ?? deps.git)(keep, args)
    if (result.code !== 0) {
      deps.log(`Could not make ${worktree.to}: ${result.stderr.trim()}`)
      notMade.push(path.basename(worktree.to))
      moves.push({ from: worktree.from, to: worktree.from })
      continue
    }
    await deps.copyIncluded(worktree.from, worktree.to).catch((error: unknown) => deps.log(`Could not copy files into ${worktree.to}: ${String(error)}`))
  }
  return { moves, failed: notMade }
}
