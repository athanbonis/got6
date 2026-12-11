import { existsSync } from "node:fs"
import path from "node:path"
import type { GitResult, GitRunner } from "../core/git.js"

// Repos an agent cloned by hand inside its worktree: git shows each as one untracked folder.
export interface StatusEntry {
  code: string
  path: string
}

export type NestedState = "safe" | "uncommitted" | "unpushed" | "stashed" | "unknown"

export interface NestedRepo {
  name: string
  state: NestedState
}

export interface NestedChecks {
  status: GitResult
  unpushed: GitResult
  stash: GitResult
}

// Parses `git status --porcelain=v1 -z`; a rename or copy carries its old path as one more field.
export function parseStatus(stdout: string): StatusEntry[] {
  const fields = stdout.split("\0")
  const entries: StatusEntry[] = []
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index] ?? ""
    if (field.length < 4) continue
    const code = field.slice(0, 2)
    entries.push({ code, path: field.slice(3) })
    if (code.includes("R") || code.includes("C")) index++
  }
  return entries
}

export function untrackedFolders(entries: readonly StatusEntry[]): string[] {
  return entries.filter((entry) => entry.code === "??" && entry.path.endsWith("/")).map((entry) => entry.path.slice(0, -1))
}

// Safe only when nothing would be lost: clean, every commit on a remote, no stashes.
export function nestedState(checks: NestedChecks): NestedState {
  if (checks.status.code !== 0 || checks.unpushed.code !== 0 || checks.stash.code !== 0) return "unknown"
  if (checks.status.stdout.trim() !== "") return "uncommitted"
  const unpushed = Number.parseInt(checks.unpushed.stdout.trim(), 10)
  if (!Number.isInteger(unpushed)) return "unknown"
  if (unpushed > 0) return "unpushed"
  if (checks.stash.stdout.trim() !== "") return "stashed"
  return "safe"
}

export function nestedPhrase(repo: NestedRepo): string {
  const where = `in ${repo.name} (a separate clone)`
  if (repo.state === "uncommitted") return `uncommitted changes ${where}`
  if (repo.state === "unpushed") return `commits not pushed ${where}`
  if (repo.state === "stashed") return `stashed changes ${where}`
  return `a separate clone in ${repo.name} that could not be checked`
}

const hasOwnGit = (folder: string): boolean => existsSync(path.join(folder, ".git"))

// Only folders with their own .git: anywhere else git would answer for the worktree itself.
export async function inspectNested(git: GitRunner, worktree: string, folders: readonly string[], isRepo: (folder: string) => boolean = hasOwnGit): Promise<NestedRepo[]> {
  const repos = folders.filter((name) => isRepo(path.join(worktree, name)))
  return Promise.all(
    repos.map(async (name) => {
      const folder = path.join(worktree, name)
      const [status, unpushed, stash] = await Promise.all([
        git(folder, ["status", "--porcelain=v1", "--untracked-files=all"]),
        // Local branches and a detached HEAD alike: commits on no remote.
        git(folder, ["rev-list", "--count", "HEAD", "--branches", "--not", "--remotes"]),
        git(folder, ["stash", "list"]),
      ])
      return { name, state: nestedState({ status, unpushed, stash }) }
    }),
  )
}
