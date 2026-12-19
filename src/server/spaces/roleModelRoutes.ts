import type { FastifyInstance } from "fastify"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import type { EngineSnapshot } from "../engine/engine.js"
import { stringParam } from "../core/requestParams.js"
import { checkRoleBody, ROLES, ROLE_LABELS } from "../../shared/roleModels.js"
import { declaredId, roleKindOptions } from "../engine/roleModels.js"
import type { SpaceHomes } from "./spaceHomes.js"

const BODY_LIMIT = 1024

// The space's model and effort per role (Settings). The lists are the kinds' own; a value no kind declares is refused.
export function registerRoleModelRoutes(app: FastifyInstance, deps: { poller: { current(): EngineSnapshot | null }; withFreshSnapshot: WithFreshSnapshot; spaceHomes: Pick<SpaceHomes, "roleModels" | "setRoleChoice"> }): void {
  const { poller, withFreshSnapshot, spaceHomes } = deps

  app.get("/api/spaces/:workspaceId/role-models", async (request, reply) => {
    const space = poller.current()?.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!space) return reply.code(404).send({ error: "not_found" })
    return reply.send({ roles: ROLES.map((role) => ({ role, label: ROLE_LABELS[role], model: spaceHomes.roleModels(space)[role]?.model ?? null, effort: spaceHomes.roleModels(space)[role]?.effort ?? null })), kinds: roleKindOptions() })
  })

  // Under the shared guard; agents already running keep what they started with.
  app.put("/api/spaces/:workspaceId/role-models", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const body = checkRoleBody(request.body)
      if (!body.ok) return reply.code(400).send({ error: "bad_value" })
      const model = body.model === null ? null : declaredId("model", body.model)
      if (body.model !== null && model === null) return reply.code(400).send({ error: "bad_model" })
      const effort = body.effort === null ? null : declaredId("effort", body.effort)
      if (body.effort !== null && effort === null) return reply.code(400).send({ error: "bad_effort" })
      try {
        await spaceHomes.setRoleChoice(space, body.role, { model, effort })
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )
}
