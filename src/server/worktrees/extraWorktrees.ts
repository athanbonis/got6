import { statSync } from "node:fs"
import { realpath } from "node:fs/promises"
import type { Agent } from "../../shared/types.js"
import { isDirectory } from "../core/folders.js"
import type { GitRunner } from "../core/git.js"
import { isInside } from "./worktreeCleanup.js"
import type { CleanupChoice } from "./worktreeDecision.js"
import { addWorktree, copyIntoWorktree, includedFiles, mainCheckout } from "./worktreeFiles.js"
import type { ExtraWorktree, WorktreeRecord } from "./worktreeRecords.js"

// A space's extra repos: checked when saved, a worktree in each for a new agent, cleaned up with the agent's own.

export type ExtraRepoProblem = "missing" | "not_a_repo" | "same_repo" | "duplicate"

// The repo's shared git folder, so two worktrees of one repo count as the same repo.
async function commonDir(folder: string, git: GitRunner): Promise<string | null> {
  if (!(await isDirectory(folder))) return null
  const result = await git(folder, ["-c", "core.fsmonitor=false", "--no-optional-locks", "rev-parse", "--path-format=absolute", "--git-common-dir"])
  if (result.code !== 0) return null
  return realpath(result.stdout.trim()).catch(() => null)
}

const same = (a: string, b: string): boolean => isInside(a, b) && isInside(b, a)

// Null when every folder exists, is in a git repo, is not the space's own repo and is listed once.
export async function extraRepoProblem(repos: readonly string[], home: string | null, git: GitRunner): Promise<{ error: ExtraRepoProblem; index: number } | null> {
  const own = home === null ? null : await commonDir(home, git)
  const seen: string[] = []
  for (const [index, repo] of repos.entries()) {
    if (!(await isDirectory(repo))) return { error: "missing", index }
    const dir = await commonDir(repo, git)
    if (dir === null) return { error: "not_a_repo", index }
    if (own !== null && same(dir, own)) return { error: "same_repo", index }
    if (seen.some((other) => same(other, dir))) return { error: "duplicate", index }
    seen.push(dir)
  }
  return null
}

export interface MakeExtrasDeps {
  git: GitRunner
  // A base only when the branch does not exist yet in that repo, so the worktree is the agent's own.
  prepare: (repo: string, branch: string) => Promise<{ base: string | null } | null>
  // Where the agent's worktree goes in a repo's main checkout.
  folderFor: (repoTop: string, name: string) => string
  // The repo's own list of ignored files to copy into a new worktree; none when null.
  includeFile: string | null
}

export interface ExtraFailure {
  repo: string
  reason: string
}

export interface MadeExtras {
  made: ExtraWorktree[]
  failed: ExtraFailure[]
}

// One at a time, in the listed order; a repo that fails is skipped, the rest still made.
export async function makeExtraWorktrees(repos: readonly string[], name: string, branch: string, deps: MakeExtrasDeps): Promise<MadeExtras> {
  const made: ExtraWorktree[] = []
  const failed: ExtraFailure[] = []
  for (const repo of repos) {
    const top = await mainCheckout(repo, deps.git).catch(() => null)
    if (top === null) {
      failed.push({ repo, reason: "it is not a git repo" })
      continue
    }
    const folder = deps.folderFor(top, name)
    const fresh = await deps.prepare(repo, branch).catch(() => null)
    let extra: ExtraWorktree | null = null
    if (fresh !== null) {
      if (await addWorktree(repo, folder, branch, deps.git).catch(() => false)) extra = { repo, folder, base: fresh.base }
    } else {
      const reuse = await reusable(repo, branch, deps.git)
      if (reuse !== null) {
        failed.push({ repo, reason: reuse })
        continue
      }
      const added = await deps.git(repo, ["worktree", "add", "--", folder, branch]).catch(() => null)
      if (added?.code === 0) extra = { repo, folder, base: null, reused: true }
    }
    if (extra === null) {
      failed.push({ repo, reason: "git could not make the worktree" })
      continue
    }
    if (deps.includeFile !== null) {
      const files = await includedFiles(top, deps.includeFile, deps.git).catch(() => [])
      await copyIntoWorktree(top, folder, files).catch(() => undefined)
    }
    made.push(extra)
  }
  return { made, failed }
}

// Null when the existing branch can get a worktree: it exists and no worktree, the main checkout included, has it out.
async function reusable(repo: string, branch: string, git: GitRunner): Promise<string | null> {
  const exists = await git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).catch(() => null)
  if (exists?.code !== 0) return `git could not tell whether branch ${branch} exists`
  const listed = await git(repo, ["worktree", "list", "--porcelain"]).catch(() => null)
  if (listed?.code !== 0) return `git could not list its worktrees`
  const out = listed.stdout.replace(/\r\n/g, "\n").split("\n").includes(`branch refs/heads/${branch}`)
  return out ? `branch ${branch} is already checked out in another worktree` : null
}

// For an agent that never started: nothing is in them yet but copied files.
export async function removeExtraWorktrees(made: readonly ExtraWorktree[], branch: string, git: GitRunner): Promise<void> {
  for (const extra of made) {
    const removed = await git(extra.repo, ["worktree", "remove", "--force", extra.folder]).catch(() => null)
    // A reused branch existed before and keeps whatever is on it.
    if (removed?.code === 0 && extra.reused !== true) await git(extra.repo, ["branch", "-D", branch]).catch(() => undefined)
  }
}

export function extraFailureNote(failed: readonly ExtraFailure[]): string | null {
  if (failed.length === 0) return null
  return failed.map((failure) => `Could not make a worktree in ${failure.repo}: ${failure.reason}. The agent started without it.`).join("\n")
}

// For the agent's first message, so it knows where the other repos are.
export function extraWorktreesText(record: WorktreeRecord | null): string | null {
  const extras = record?.extras ?? []
  if (extras.length === 0) return null
  return [`Other repos for this task, each in its own worktree on branch ${record?.branch}:`, ...extras.map((extra) => `- ${extra.folder} (from ${extra.repo})`)].join("\n")
}

// The folders still there, for an agent that resumes; one removed by hand would stop it from starting.
// An agent that started in the main checkout also keeps the extra repos' main checkouts it was given, where its worktrees go.
export function extraFolders(record: WorktreeRecord | null): string[] {
  const folders = [...(record?.deferred?.addDirs ?? []), ...(record?.extras ?? []).map((extra) => extra.folder)]
  return folders.filter((folder) => {
    try {
      return statSync(folder).isDirectory()
    } catch {
      return false
    }
  })
}

// What the state shows for an agent: read-only, each list left out when empty.
export function agentRepos(record: WorktreeRecord | null): Pick<Agent, "extraWorktrees" | "skippedRepos"> {
  const extras = record?.extras ?? []
  const skipped = record?.skipped ?? []
  return {
    ...(extras.length === 0 || record === null ? {} : { extraWorktrees: extras.map((extra) => ({ repo: extra.repo, folder: extra.folder, branch: record.branch, reused: extra.reused === true })) }),
    ...(skipped.length === 0 ? {} : { skippedRepos: skipped.map((entry) => ({ repo: entry.repo, reason: entry.reason })) }),
  }
}

// Each extra worktree as its own record, cleaned up by the same rules as the agent's own.
export function extraRecords(record: WorktreeRecord): WorktreeRecord[] {
  return (record.extras ?? []).map((extra) => ({
    paneId: record.paneId,
    name: record.name,
    repo: extra.repo,
    branch: record.branch,
    base: extra.base,
    ...(extra.reused === true ? { keepBranch: true } : {}),
  }))
}

// The owner's dialog shows only the agent's own worktree, so "remove anyway" never covers an extra one.
export function extraChoice(choice: CleanupChoice): CleanupChoice {
  return { remove: choice.remove, anyway: false }
}
