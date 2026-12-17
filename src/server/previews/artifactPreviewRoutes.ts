import type { IncomingMessage } from "node:http"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import type { PathKind } from "../shell/openPath.js"
import { checkFolderPath, checkVideoPath, listFolder } from "./artifactPreview.js"
import { previewPath } from "./previewFile.js"
import type { PreviewTokens } from "./previewServer.js"

const BODY_LIMIT = 4096
const STATUS = { not_found: 404, not_allowed: 403 } as const

export interface ArtifactPreviewDeps {
  roots: () => string[]
  managedRoot?: string
  tokens: PreviewTokens
  kind?: PathKind
  fromDevice?: (req: IncomingMessage) => boolean
}

// A video for a phone (a link under /p/<token>/, as for pages), or a folder's listing. POST, so the path is in no URL or log.
// Behind the session gate like every /api route, and for a Full access device only. The PC opens these in its own programs.
export function registerArtifactPreviewRoute(app: FastifyInstance, deps: ArtifactPreviewDeps): void {
  app.post("/api/artifact-preview", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (deps.fromDevice?.(request.raw) !== true) return reply.code(409).send({ error: "on_device_only" })
    const body: unknown = request.body
    const value = typeof body === "object" && body !== null && "path" in body ? body.path : undefined
    const roots = deps.roots()
    if (typeof value === "string" && /[\\/]\s*$/.test(value)) {
      const checked = await checkFolderPath(value, roots, deps.kind)
      if (!checked.ok) return reply.code(STATUS[checked.error]).send({ error: checked.error })
      return { kind: "folder", ...(await listFolder(checked.folder)) }
    }
    const checked = await checkVideoPath(value, roots, deps.kind, { managedRoot: deps.managedRoot })
    if (checked.ok) {
      const token = deps.tokens.issue(checked.folder)
      return { kind: "video", url: previewPath(token, path.relative(checked.folder, checked.file)), bytes: checked.bytes }
    }
    // Not a video: a folder named without its slash.
    const folder = await checkFolderPath(value, roots, deps.kind)
    if (folder.ok) return { kind: "folder", ...(await listFolder(folder.folder)) }
    return reply.code(STATUS[checked.error]).send({ error: checked.error })
  })
}
