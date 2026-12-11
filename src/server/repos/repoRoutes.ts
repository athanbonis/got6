import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { parseRepoSpec } from "../../shared/repoSpec.js"
import type { CloneError, Cloner } from "./managedRepo.js"

export const CLONE_STATUS: Record<CloneError | "cloning", number> = { other_remote: 409, auth: 502, clone_failed: 502, cloning: 409 }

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
