import { realpath } from "node:fs/promises"
import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { appendExtraRepo, checkExtraRepos, MAX_EXTRA_REPOS, isRepoSpecEntry, type ExtraReposView } from "../../shared/extraRepos.js"
import { parseRepoSpec } from "../../shared/repoSpec.js"
import type { EngineSnapshot } from "../engine/engine.js"
import { extraRepoProblem } from "../worktrees/extraWorktrees.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { GitRunner } from "../core/git.js"
import type { NewRepoTrust } from "./repoTrustPolicy.js"
import { CLONE_STATUS } from "./repoRoutes.js"
import type { CloneResult, Cloner } from "./managedRepo.js"
import { stringParam } from "../core/requestParams.js"
import type { HomeResolver, SpaceHomes } from "../spaces/spaceHomes.js"
import { createLocalRepo, gitOnPath, newRepoFailure } from "./newLocalRepo.js"

export interface ExtraReposRouteDeps {
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  spaceHomes: SpaceHomes
  homes: HomeResolver
  git: GitRunner
  // Clones a GitHub repo into the managed folder; without it, org/repo is refused.
  clone?: Cloner
  // Whether a cloned extra repo's owner is trusted; without it every clone makes the space untrusted.
  repoTrust?: NewRepoTrust
  // The "org/repo" Got6 cloned a folder from; a folder without one (say a reused clone) counts as untrusted.
  cloneSourceOf?: (folder: string) => string | null
  // Got6's folder, for a new repo; without it New repo is refused.
  managedRoot?: string
  // Whether git is on PATH, for a new repo; without it PATH is searched.
  gitFound?: () => Promise<boolean>
}

const BODY_LIMIT = 8 * 1024

type Resolved = { ok: true; repos: string[] } | { ok: false; status: number; error: string; index: number }

// Each GitHub entry becomes its folder in the managed folder, cloned when missing; paths stay as written.
export async function resolveExtraRepos(entries: readonly string[], clone: Cloner | undefined): Promise<Resolved> {
  const repos: string[] = []
  for (const [index, entry] of entries.entries()) {
    const spec = isRepoSpecEntry(entry) ? parseRepoSpec(entry) : null
    if (spec === null) {
      repos.push(entry)
      continue
    }
    if (clone === undefined) return { ok: false, status: 400, error: "no_managed", index }
    const result: CloneResult = await clone(spec).catch(() => ({ ok: false, error: "clone_failed" }) as const)
    if (!result.ok) return { ok: false, status: CLONE_STATUS[result.error], error: result.error, index }
    repos.push(result.path)
  }
  return { ok: true, repos }
}

async function allTrusted(folders: readonly string[], repoTrust: NewRepoTrust | undefined, sourceOf: ((folder: string) => string | null) | undefined): Promise<boolean> {
  if (repoTrust === undefined) return false
  for (const folder of folders) if (!(await repoTrust.trusted(sourceOf?.(folder) ?? null))) return false
  return true
}

// A space's extra repos, edited only from its Settings tab. Read when an agent next starts in its own worktree.
export function registerExtraReposRoutes(app: FastifyInstance, deps: ExtraReposRouteDeps): void {
  const { poller, withFreshSnapshot, spaceHomes, homes, git, clone, repoTrust, cloneSourceOf } = deps

  app.get("/api/spaces/:workspaceId/extra-repos", async (request, reply) => {
    const space = poller.current()?.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!space) return reply.code(404).send({ error: "not_found" })
    const view: ExtraReposView = { repos: spaceHomes.extraRepos(space) }
    return reply.send(view)
  })

  app.put("/api/spaces/:workspaceId/extra-repos", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const workspaceId = stringParam(request, "workspaceId")
    if (!poller.current()?.spaces.some((candidate) => candidate.id === workspaceId)) return reply.code(404).send({ error: "not_found" })
    const checked = checkExtraRepos(request.body)
    if (!checked.ok) return reply.code(400).send({ error: checked.error, ...(checked.index === undefined ? {} : { index: checked.index }) })
    // A clone can take minutes, so it runs before the shared guard is taken; the cloner refuses a second one for the same repo.
    const resolved = await resolveExtraRepos(checked.repos, clone)
    if (!resolved.ok) return reply.code(resolved.status).send({ error: resolved.error, index: resolved.index })
    return withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === workspaceId)
      if (!space) return reply.code(404).send({ error: "not_found" })
      const home = await homes.currentHomeFolder(space, fresh.agents)
      const problem = await extraRepoProblem(resolved.repos, home, git)
      if (problem !== null) return reply.code(400).send(problem)
      try {
        // A GitHub entry is a clone: unless its owner is trusted, the space stops trusting repo agent settings first, so a failed save adds nothing.
        const cloned = checked.repos.flatMap((entry, index) => (isRepoSpecEntry(entry) ? [resolved.repos[index] ?? ""] : []))
        if (cloned.length > 0 && spaceHomes.trusted(space) && !(await allTrusted(cloned, repoTrust, cloneSourceOf))) await spaceHomes.setTrusted(space, false)
        await spaceHomes.setExtraRepos(space, resolved.repos)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    })
  })

  // A new local repo in Got6's folder (git init and an empty first commit), added to the list. Same rules as for a
  // plain space: without git it answers no_git and nothing changes; an existing repo comes back as exists_repo.
  app.post("/api/spaces/:workspaceId/extra-repos/new", { bodyLimit: 1024 }, async (request, reply) => {
    const workspaceId = stringParam(request, "workspaceId")
    const known = poller.current()?.spaces.find((candidate) => candidate.id === workspaceId)
    if (!known) return reply.code(404).send({ error: "not_found" })
    if (deps.managedRoot === undefined) return reply.code(400).send({ error: "no_managed" })
    // Refused before anything is made when there is no room.
    if (spaceHomes.extraRepos(known).length >= MAX_EXTRA_REPOS) return reply.code(400).send({ error: "too_many" })
    const made = await createLocalRepo({ root: deps.managedRoot, git, gitFound: deps.gitFound ?? gitOnPath }, isRecord(request.body) ? request.body.name : undefined)
    if (!made.ok) return reply.code(newRepoFailure(made).status).send(newRepoFailure(made).body)
    const real = await realpath(made.path).catch(() => null)
    if (real === null) return reply.code(500).send({ error: "failed" })
    return withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === workspaceId)
      if (!space) return reply.code(404).send({ error: "not_found" })
      const next = appendExtraRepo(spaceHomes.extraRepos(space), real)
      if (!next.ok) return reply.code(400).send({ error: next.error })
      const problem = await extraRepoProblem(next.repos, await homes.currentHomeFolder(space, fresh.agents), git)
      if (problem !== null) return reply.code(400).send(problem)
      try {
        await spaceHomes.setExtraRepos(space, next.repos)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(201).send({ path: real })
    })
  })
}
