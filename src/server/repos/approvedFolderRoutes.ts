import type { FastifyInstance } from "fastify"
import { isRecord } from "../../shared/guards.js"
import { fromLead } from "../core/leadHeader.js"
import { approveFolder, type OutsideRules } from "./outsideFolders.js"
import type { ApprovedFolders } from "./approvedFolders.js"

export interface ApprovedFolderRouteDeps {
  store: ApprovedFolders
  rules: OutsideRules
}

const BODY_LIMIT = 2048

// "Use this folder": the owner's page approves a git folder outside the managed root. Only the owner's page: never the
// lead (its calls carry the lead header), and agents' hook tokens don't reach this route. The approval is not trust: the
// space made on it stays untrusted.
export function registerApprovedFolderRoutes(app: FastifyInstance, deps: ApprovedFolderRouteDeps): void {
  app.post("/api/folders/approve", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "needs_approval" })
    const done = await approveFolder(isRecord(request.body) ? request.body.path : undefined, deps)
    if (done.ok) return reply.send({ path: done.path })
    return reply.code(done.error === "save_failed" ? 500 : done.error === "list_full" ? 409 : 400).send({ error: done.error })
  })
}
