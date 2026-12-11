import type { FastifyInstance } from "fastify"
import type { EngineSnapshot } from "../engine/engine.js"
import type { GitRunner } from "../core/git.js"
import { repoLabel, type RepoRecords } from "./repoRecords.js"
import { createNamesCache, listNames, NAME_LIMITS, namesKey, type NameLimits } from "./repoNames.js"
import { stringParam } from "../core/requestParams.js"

// Names of files in a space's attached repos (main checkouts only, never worktrees), for autocomplete. Read-only, like
// the repos list next to it: unknown space is 404.

export interface RepoNamesRouteDeps {
  poller: { current(): EngineSnapshot | null }
  repos: Pick<RepoRecords, "attached">
  git: GitRunner
  limits?: NameLimits
  // How long a partial list waits before one background retry (once per HEAD).
  retryMs?: number
}

export const PARTIAL_RETRY_MS = 10 * 60_000

export function registerRepoNamesRoutes(app: FastifyInstance, deps: RepoNamesRouteDeps): void {
  const { poller, repos, git } = deps
  const limits = deps.limits ?? { ...NAME_LIMITS, now: () => Date.now() }
  const cache = createNamesCache()
  const retryMs = deps.retryMs ?? PARTIAL_RETRY_MS
  // A partial list per space: when it was made and whether its one retry has started.
  const partial = new Map<string, { key: string; at: number; retried: boolean }>()

  app.get("/api/spaces/:workspaceId/repo-names", async (request, reply) => {
    const id = stringParam(request, "workspaceId")
    const space = poller.current()?.spaces.find((candidate) => candidate.id === id)
    if (!space) return reply.code(404).send({ error: "not_found" })
    const attached = repos.attached(space.id).map((repo) => ({ label: repoLabel(repo), path: repo.path }))
    const key = await namesKey(attached, git)
    const hit = cache.get(space.id, key)
    if (hit !== null) {
      const mark = partial.get(space.id)
      if (hit.truncated && mark?.key === key && !mark.retried && limits.now() - mark.at >= retryMs) {
        mark.retried = true
        void listNames(attached, key, git, limits)
          .then((again) => cache.set(space.id, again))
          .catch(() => undefined)
      }
      return reply.send(hit)
    }
    const fresh = await listNames(attached, key, git, limits)
    cache.set(space.id, fresh)
    if (fresh.truncated) partial.set(space.id, { key, at: limits.now(), retried: false })
    else partial.delete(space.id)
    return reply.send(fresh)
  })
}
