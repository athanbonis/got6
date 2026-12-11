import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { parseRepoSpec, type RepoSpec } from "../../shared/repoSpec.js"
import type { GitRunner } from "../core/git.js"
import { ensureRepo, repoTarget, type CloneError, type EnsureResult } from "./managedRepo.js"
import type { CloneSources } from "./repoTrustPolicy.js"

export interface ManagedWorkspace {
  // The folder Got6 clones into; see resolveManagedRoot.
  root: string
  git: GitRunner
}

export type CloneResult = EnsureResult | { ok: false; error: "cloning" }
export type Cloner = (spec: RepoSpec) => Promise<CloneResult>

export const CLONE_STATUS: Record<CloneError | "cloning", number> = { other_remote: 409, auth: 502, clone_failed: 502, cloning: 409 }

// A second request for a repo already being cloned is refused, not queued. sources: where each fresh clone came from;
// a reused folder adds nothing, as Got6 did not make it this run.
export function createCloner(managed: ManagedWorkspace, sources?: CloneSources): Cloner {
  const cloning = new Set<string>()
  return async (spec) => {
    const key = repoTarget(managed.root, spec).toLowerCase()
    if (cloning.has(key)) return { ok: false, error: "cloning" }
    cloning.add(key)
    try {
      const result = await ensureRepo(managed.root, spec, managed.git)
      if (result.ok && result.cloned) sources?.record(result.path, spec)
      return result
    } catch {
      return { ok: false, error: "clone_failed" }
    } finally {
      cloning.delete(key)
    }
  }
}

// Clones a GitHub repo into the managed folder, or finds the earlier clone. Uses the owner's own git sign-in.
export function registerRepoRoutes(app: FastifyInstance, clone: Cloner): void {
  app.post("/api/repos/clone", async (request, reply) => {
    const spec = parseRepoSpec(isRecord(request.body) ? request.body.repo : undefined)
    if (spec === null) return reply.code(400).send({ error: "bad_repo" })
    const result = await clone(spec)
    if (!result.ok) return reply.code(CLONE_STATUS[result.error]).send({ error: result.error })
    return reply.code(result.cloned ? 201 : 200).send({ path: result.path, cloned: result.cloned })
  })
}
