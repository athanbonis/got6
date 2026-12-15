import type { FastifyInstance } from "fastify"
import { checkStartInMainBody, type StartInMainView } from "../../shared/startInMain.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { WithFreshSnapshot } from "../engine/freshGuard.js"
import { stringParam } from "../core/requestParams.js"
import type { SpaceHomes } from "./spaceHomes.js"

export interface StartInMainRouteDeps {
  poller: { current(): EngineSnapshot | null }
  withFreshSnapshot: WithFreshSnapshot
  spaceHomes: SpaceHomes
  // Whether the guard and enter hooks are in place; read on each view.
  ready: () => Promise<boolean>
}

const BODY_LIMIT = 1024

// A space's "Start in main checkout" switch, edited from its Settings tab. Read when an agent starts.
export function registerStartInMainRoutes(app: FastifyInstance, deps: StartInMainRouteDeps): void {
  const { poller, withFreshSnapshot, spaceHomes } = deps

  app.get("/api/spaces/:workspaceId/start-in-main", async (request, reply) => {
    const space = poller.current()?.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
    if (!space) return reply.code(404).send({ error: "not_found" })
    const view: StartInMainView = { on: spaceHomes.startInMain(space), ready: await deps.ready().catch(() => false) }
    return reply.send(view)
  })

  app.put("/api/spaces/:workspaceId/start-in-main", { bodyLimit: BODY_LIMIT }, async (request, reply) =>
    withFreshSnapshot(reply, async (fresh) => {
      const space = fresh.spaces.find((candidate) => candidate.id === stringParam(request, "workspaceId"))
      if (!space) return reply.code(404).send({ error: "not_found" })
      const on = checkStartInMainBody(request.body)
      if (on === null) return reply.code(400).send({ error: "bad_value" })
      try {
        await spaceHomes.setStartInMain(space, on)
      } catch {
        return reply.code(500).send({ error: "save_failed" })
      }
      return reply.code(204).send()
    }),
  )
}
