import type { FastifyInstance } from "fastify"
import { listDesignPages } from "./designPages.js"
import type { EngineSnapshot } from "../engine/engine.js"
import { stringParam } from "../core/requestParams.js"

export interface DesignPageRouteDeps {
  poller: { current(): EngineSnapshot | null }
  // The folders of a space that may hold a .superpowers/design folder: its home and attached repos.
  foldersOf: (space: EngineSnapshot["spaces"][number]) => string[]
}

// The Lead chat's /artifacts: the space's design pages, newest first. Read only; unknown space is 404.
export function registerDesignPageRoute(app: FastifyInstance, deps: DesignPageRouteDeps): void {
  app.get("/api/spaces/:workspaceId/design-pages", async (request, reply) => {
    const id = stringParam(request, "workspaceId")
    const space = deps.poller.current()?.spaces.find((candidate) => candidate.id === id)
    if (!space) return reply.code(404).send({ error: "not_found" })
    return { pages: await listDesignPages(deps.foldersOf(space)) }
  })
}
