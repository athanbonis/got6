import type { FastifyInstance } from "fastify"
import type { ChangesReader } from "./changesReader.js"
import type { EngineSnapshot } from "../engine/engine.js"
import { queryText, stringParam } from "../core/requestParams.js"
import type { WorktreeRecords } from "./worktreeRecords.js"

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface ChangesRouteDeps {
  findAgent: (paneId: string) => SnapshotAgent | undefined
  worktrees: WorktreeRecords
  reader: ChangesReader
}

const MAX_PATH_LENGTH = 4096

// Read-only: what an agent changed in its checkout. The folder comes from Got6's own records, never the request.
export function registerChangesRoutes(app: FastifyInstance, deps: ChangesRouteDeps): void {
  const { findAgent, worktrees, reader } = deps

  const checkout = async (paneId: string): Promise<{ folder: string; base: string | null } | "not_found" | "no_checkout"> => {
    const agent = findAgent(paneId)
    if (!agent) return "not_found"
    const record = worktrees.find(agent)
    const folder = await reader.locate(record, agent.cwd).catch(() => null)
    return folder === null ? "no_checkout" : { folder, base: record?.base ?? null }
  }

  app.get("/api/agents/:paneId/changes", async (request, reply) => {
    const found = await checkout(stringParam(request, "paneId"))
    if (typeof found === "string") return reply.code(404).send({ error: found })
    const changes = await reader.list(found.folder, found.base).catch(() => null)
    if (changes === null) return reply.code(404).send({ error: "no_checkout" })
    return changes
  })

  app.get("/api/agents/:paneId/changes/file", async (request, reply) => {
    const filePath = queryText(request, "path", MAX_PATH_LENGTH)
    if (typeof filePath !== "string") return reply.code(400).send({ error: "invalid_path" })
    const found = await checkout(stringParam(request, "paneId"))
    if (typeof found === "string") return reply.code(404).send({ error: found })
    const diff = await reader.diff(found.folder, filePath, found.base).catch(() => null)
    if (diff === "not_found") return reply.code(404).send({ error: "not_changed" })
    if (diff === null) return reply.code(502).send({ error: "git_failed" })
    return diff
  })
}
