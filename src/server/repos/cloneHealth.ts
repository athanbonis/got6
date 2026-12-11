import { plural, workAtRisk, type CloneHealth } from "../../shared/cloneHealth.js"
import { parseRepoSpec, remoteRepoSpec, sameRepo } from "../../shared/repoSpec.js"
import type { GitRunner } from "../core/git.js"
import { parseWorktreeList } from "./projectsDedupe.js"
import type { RepoRecord } from "./repoRecords.js"
import { isRepoTop } from "../worktrees/worktreeFiles.js"

// Health of a shared clone and the rules for removing it. Reads local git only: no fetch, no network. Agent-neutral.

const lines = (text: string): number => text.split("\n").filter((line) => line.trim() !== "").length

// null when git failed: removal then fails closed.
async function countOf(git: GitRunner, folder: string, args: string[], count: (stdout: string) => number): Promise<number | null> {
  const done = await git(folder, args).catch(() => null)
  return done !== null && done.code === 0 ? count(done.stdout) : null
}

export async function checkCloneHealth(record: Pick<RepoRecord, "path" | "github" | "fetchedAt">, deps: { git: GitRunner; exists: (folder: string) => boolean }): Promise<CloneHealth> {
  const { git } = deps
  const base: CloneHealth = { folderExists: deps.exists(record.path), isRepo: false, origin: null, originMatches: null, fetchedAt: record.fetchedAt ?? null, uncommitted: 0, unpushed: 0, stashes: 0, worktrees: 0, readFailed: false }
  if (!base.folderExists || !(await isRepoTop(record.path, git).catch(() => false))) return base
  const remote = await git(record.path, ["remote", "get-url", "origin"]).catch(() => null)
  const found = remote !== null && remote.code === 0 ? remoteRepoSpec(remote.stdout) : null
  const wanted = record.github === undefined ? null : parseRepoSpec(record.github)
  const uncommitted = await countOf(git, record.path, ["status", "--porcelain"], lines)
  // Commits on a local branch that no remote branch has.
  const unpushed = await countOf(git, record.path, ["rev-list", "--count", "--branches", "--not", "--remotes"], (out) => Number.parseInt(out.trim(), 10) || 0)
  const stashes = await countOf(git, record.path, ["stash", "list"], lines)
  const worktrees = await countOf(git, record.path, ["worktree", "list", "--porcelain"], (out) => Math.max(0, parseWorktreeList(out).length - 1))
  return {
    ...base,
    isRepo: true,
    origin: found === null ? null : `${found.org}/${found.repo}`,
    originMatches: wanted === null ? null : found !== null && sameRepo(found, wanted),
    uncommitted: uncommitted ?? 0,
    unpushed: unpushed ?? 0,
    stashes: stashes ?? 0,
    worktrees: worktrees ?? 0,
    readFailed: [uncommitted, unpushed, stashes, worktrees].includes(null),
  }
}

export interface RemovalFacts {
  // The folder is inside the clones folder, by name and by real path.
  inRoot: boolean
  // The folder itself is a link or junction.
  isLink: boolean
  spaces: number
  agents: number
  health: CloneHealth
}

export type RemovalDecision = { ok: true; action: "delete" | "forget" } | { ok: false; error: "outside" | "in_use" | "has_work" | "not_a_repo"; why: string[] }

// A missing folder only needs its record dropped. Anything that could lose work or leave the clones folder is refused.
export function decideRemoval(facts: RemovalFacts): RemovalDecision {
  if (!facts.inRoot || facts.isLink) return { ok: false, error: "outside", why: [facts.isLink ? "the folder is a link" : "the folder is not inside the clones folder"] }
  const using: string[] = []
  if (facts.spaces > 0) using.push(plural(facts.spaces, "space uses it", "spaces use it"))
  if (facts.agents > 0) using.push(plural(facts.agents, "agent is running in it", "agents are running in it"))
  if (using.length > 0) return { ok: false, error: "in_use", why: using }
  if (!facts.health.folderExists) return { ok: true, action: "forget" }
  if (!facts.health.isRepo) return { ok: false, error: "not_a_repo", why: ["it is not a git repo, so Got6 cannot tell what is in it"] }
  const risk = workAtRisk(facts.health)
  return risk.length > 0 ? { ok: false, error: "has_work", why: risk } : { ok: true, action: "delete" }
}
