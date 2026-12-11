import { remoteRepoSpec, sameRepo, type RepoSpec } from "../../shared/repoSpec.js"
import type { GitRunner } from "../core/git.js"
import { isRepoTop } from "../worktrees/worktreeFiles.js"

// Shared clones: one clone per GitHub repo in Got6's folder. Pure decisions and one small git check. Agent-neutral.

// What adding org/repo to a space will do, for the card: no clone card unless it is the first time the repo enters Got6.
export type AddPreview = { kind: "shared"; path: string; others: number } | { kind: "first_time" } | { kind: "other_remote" }

export interface PreviewFacts {
  // The record Got6 already has for this repo, when its folder is still a healthy clone of it.
  recordPath: string | null
  // How many other spaces (not the one asked) use that record.
  others: number
  // What ensureRepo would do at ~/Got6/<org>/<repo>.
  target: "clone" | "reuse" | "refuse"
  targetPath: string
}

export function decidePreview(facts: PreviewFacts): AddPreview {
  if (facts.recordPath !== null) return { kind: "shared", path: facts.recordPath, others: facts.others }
  if (facts.target === "reuse") return { kind: "shared", path: facts.targetPath, others: 0 }
  return facts.target === "refuse" ? { kind: "other_remote" } : { kind: "first_time" }
}

// The folder is the top of a git repo whose origin is this GitHub repo.
export async function usableClone(folder: string, spec: RepoSpec, git: GitRunner): Promise<boolean> {
  if (!(await isRepoTop(folder, git).catch(() => false))) return false
  const remote = await git(folder, ["remote", "get-url", "origin"]).catch(() => null)
  const found = remote !== null && remote.code === 0 ? remoteRepoSpec(remote.stdout) : null
  return found !== null && sameRepo(found, spec)
}

// Plain words for a repo row: how many other spaces share its clone. Never names them.
export function sharedWithText(others: number): string {
  if (others <= 0) return "only this space"
  return others === 1 ? "shared with 1 other space" : `shared with ${others} other spaces`
}
