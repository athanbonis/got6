import type { ApplyResult } from "../../shared/cardActions.js"
import { appendExtraRepo, MAX_EXTRA_REPOS } from "../../shared/extraRepos.js"
import { parseRepoSpec } from "../../shared/repoSpec.js"
import type { EngineSnapshot } from "../engine/engine.js"
import { extraRepoProblem, type ExtraRepoProblem } from "../worktrees/extraWorktrees.js"
import type { RunFresh } from "../engine/freshGuard.js"
import type { GitRunner } from "../core/git.js"
import type { CloneResult, Cloner } from "./managedRepo.js"
import type { HomeResolver, SpaceHomes } from "../spaces/spaceHomes.js"

// Adds one GitHub org/repo to a repo space's Extra repos, after the owner said yes on a card. The same steps as the
// Extra repos route: clone first (before the guard), then on a fresh snapshot check, untrust the space unless the repo's
// owner is trusted, and save. Any
// failure leaves the space as it was. Agent-neutral.

export interface AttachDeps {
  current: () => EngineSnapshot | null
  runFresh: RunFresh
  spaceHomes: Pick<SpaceHomes, "extraRepos" | "setExtraRepos" | "trusted" | "setTrusted">
  homes: Pick<HomeResolver, "currentHomeFolder">
  git: GitRunner
  // Clones into the managed folder; without it org/repo is refused.
  clone?: Cloner
  // Whether a cloned folder's owner (own login or a trusted org) is trusted; without it every clone untrusts the space.
  ownerTrusted?: (folder: string) => Promise<boolean>
}

export type AttachError = "not_found" | "bad_repo" | "no_managed" | "too_many" | "busy" | "engine_failed" | "save_failed" | Exclude<CloneResult, { ok: true }>["error"] | ExtraRepoProblem
export type AttachOutcome = { ok: true; path: string; already: boolean; untrusted: boolean } | { ok: false; error: AttachError }

export async function attachExtraRepo(deps: AttachDeps, workspaceId: string, repo: string): Promise<AttachOutcome> {
  const spec = parseRepoSpec(repo)
  if (spec === null) return { ok: false, error: "bad_repo" }
  const space = deps.current()?.spaces.find((candidate) => candidate.id === workspaceId)
  if (!space) return { ok: false, error: "not_found" }
  if (deps.clone === undefined) return { ok: false, error: "no_managed" }
  // Refused before cloning anything when there is no room.
  if (deps.spaceHomes.extraRepos(space).length >= MAX_EXTRA_REPOS) return { ok: false, error: "too_many" }
  const cloned = await deps.clone(spec).catch(() => ({ ok: false, error: "clone_failed" }) as const)
  if (!cloned.ok) return { ok: false, error: cloned.error }
  // Asked before the guard: it can call gh.
  const ownerTrusted = deps.ownerTrusted === undefined ? false : await deps.ownerTrusted(cloned.path).catch(() => false)
  const guarded = await deps.runFresh(async (fresh): Promise<AttachOutcome> => {
    const now = fresh.spaces.find((candidate) => candidate.id === workspaceId)
    if (!now) return { ok: false, error: "not_found" }
    const next = appendExtraRepo(deps.spaceHomes.extraRepos(now), cloned.path)
    if (!next.ok) return { ok: false, error: next.error }
    if (!next.added) return { ok: true, path: cloned.path, already: true, untrusted: false }
    const home = await deps.homes.currentHomeFolder(now, fresh.agents)
    const problem = await extraRepoProblem(next.repos, home, deps.git)
    if (problem !== null) return { ok: false, error: problem.error }
    const untrusted = !ownerTrusted && deps.spaceHomes.trusted(now)
    try {
      // Unless its owner is trusted, the space stops trusting repo agent settings first, so a failed save adds nothing.
      if (untrusted) await deps.spaceHomes.setTrusted(now, false)
      await deps.spaceHomes.setExtraRepos(now, next.repos)
    } catch {
      return { ok: false, error: "save_failed" }
    }
    return { ok: true, path: cloned.path, already: false, untrusted }
  })
  return guarded.ok ? guarded.value : { ok: false, error: guarded.error }
}

const ERROR_TEXT: Record<AttachError, string> = {
  not_found: "the space is gone",
  bad_repo: "that is not a GitHub org/repo",
  no_managed: "Got6 has no folder to clone into",
  too_many: "a space can have 5 repos in Extra repos already",
  busy: "Got6 was busy, try again",
  engine_failed: "Got6 could not read the agents, try again",
  save_failed: "the change could not be saved",
  cloning: "the repo is being cloned elsewhere right now",
  auth: "the clone needs a GitHub sign-in (gh auth login)",
  clone_failed: "the clone failed",
  other_remote: "the folder it would go in holds another repo",
  missing: "its folder is missing",
  not_a_repo: "its folder is not a git repo",
  same_repo: "it is the space's own repo",
  duplicate: "it is already in the list",
}

export function attachNoticeText(outcome: AttachOutcome, repo: string, space: string): string {
  if (outcome.ok) return outcome.already ? `${repo} is already in ${space}'s Extra repos.` : `Added ${repo} to ${space}'s Extra repos.${outcome.untrusted ? " The space no longer trusts repo agent settings." : ""} New agents there get a worktree in it.`
  return `Could not add ${repo} to ${space}'s Extra repos: ${ERROR_TEXT[outcome.error]}; nothing changed.`
}

export interface ExtraAttacherDeps {
  extraCount: (workspaceId: string) => number
  attach: (workspaceId: string, repo: string) => Promise<AttachOutcome>
  // A line in the space once the attempt ends.
  notice: (workspaceId: string, text: string) => void
}

// What a picked attach_repo card does: checks there is room, then clones and saves in the background (a clone can take
// minutes, so the card's guard is not held) and says how it went in the space.
export function createExtraAttacher(deps: ExtraAttacherDeps): { start: (action: { workspaceId: string; repo: string }, fresh: EngineSnapshot) => ApplyResult } {
  return {
    start(action, fresh) {
      const space = fresh.spaces.find((candidate) => candidate.id === action.workspaceId)
      if (!space) return "gone"
      if (deps.extraCount(space.id) >= MAX_EXTRA_REPOS) return "failed"
      void deps
        .attach(space.id, action.repo)
        .catch((): AttachOutcome => ({ ok: false, error: "clone_failed" }))
        .then((outcome) => deps.notice(space.id, attachNoticeText(outcome, action.repo, space.label)))
      return "done"
    },
  }
}
