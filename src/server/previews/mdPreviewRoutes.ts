import type { FastifyInstance } from "fastify"
import { checkMdPath, readMdText, type MdError } from "./mdPreview.js"
import { hideOutside, mdAllowed } from "./missingPath.js"
import type { PathKind } from "../shell/openPath.js"

const BODY_LIMIT = 4096
const STATUS: Record<MdError, number> = { not_found: 404, not_allowed: 403, too_large: 413 }

export interface MdPreviewDeps {
  // The same folders as the HTML preview: managed root, space folders, live agents' folders.
  roots: () => string[]
  kind?: PathKind
}

// Behind the session gate like every /api route. With content: true it also returns the text.
export function registerMdPreviewRoute(app: FastifyInstance, deps: MdPreviewDeps): void {
  app.post("/api/md-preview", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const body: unknown = request.body
    const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {}
    const roots = deps.roots()
    const checked = await hideOutside(await checkMdPath(record.path, roots, deps.kind), record.path, roots, mdAllowed)
    if (!checked.ok) {
      return reply.code(STATUS[checked.error]).send(checked.error === "too_large" ? { error: checked.error, bytes: checked.bytes } : { error: checked.error })
    }
    if (record.content !== true) return { bytes: checked.bytes }
    const text = await readMdText(checked.file)
    if (text === null) return reply.code(404).send({ error: "not_found" })
    return { bytes: checked.bytes, text }
  })
}
