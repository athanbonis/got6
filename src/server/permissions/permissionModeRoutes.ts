import type { FastifyInstance } from "fastify"
import { checkPermissionModeBody, type PermissionModeView } from "../../shared/permissionMode.js"
import type { Engine, EngineSnapshot } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { stringParam } from "../core/requestParams.js"
import { isAllowRuleText, type SpaceHomes } from "../spaces/spaceHomes.js"
import { isRecord } from "../../shared/guards.js"
import type { AllowRulesView } from "../../shared/types.js"

export interface PermissionModeRouteDeps {
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  spaceHomes: SpaceHomes
  engine?: Pick<Engine, "applyModes">
}

const BODY_LIMIT = 1024

// A space's permission mode, edited only from its Settings tab. Running agents take it from their next turn (see applyModes).
export function registerPermissionModeRoutes(app: FastifyInstance, deps: PermissionModeRouteDeps): void {
  const { poller, withFreshSnapshot, spaceHomes } = deps

  app.get("/api/spaces/:workspaceId/permission-mode", async (request, reply) => {
    const space = poller.current()?.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!space) return reply.code(404).send({ error: "not_found" })
    const view: PermissionModeView = { mode: spaceHomes.permissionMode(space) }
    return reply.send(view)
  })

  app.put("/api/spaces/:workspaceId/permission-mode", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const mode = checkPermissionModeBody(request.body)
      if (mode === null) return reply.code(400).send({ error: "bad_mode" })
      try {
        await spaceHomes.setPermissionMode(space, mode)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      deps.engine?.applyModes?.(space.id)
      return reply.code(204).send()
    }),
  )

  // The space's "Don't ask again" rules, listed in its Settings with Remove. Its agents restart on their session once
  // idle to drop a removed one (see the engine's prompt).
  app.get("/api/spaces/:workspaceId/allow-rules", async (request, reply) => {
    const space = poller.current()?.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!space) return reply.code(404).send({ error: "not_found" })
    const view: AllowRulesView = { rules: spaceHomes.allowRules(space) }
    return reply.send(view)
  })

  app.delete("/api/spaces/:workspaceId/allow-rules", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const body: unknown = request.body
      const rule = isRecord(body) && isAllowRuleText(body.rule) ? body.rule : null
      if (rule === null) return reply.code(400).send({ error: "bad_rule" })
      try {
        await spaceHomes.removeAllowRule(space, rule)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )
}
