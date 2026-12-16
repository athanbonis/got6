import type { IncomingMessage } from "node:http"
import type { FastifyInstance } from "fastify"
import type { PathKind } from "../shell/openPath.js"
import { checkedConfig, NO_DEVICE_PREVIEWS, type DevicePreviewConfig } from "./devicePreviews.js"
import { checkLocalImagePath, readLocalImage, type LocalImageError } from "./localImage.js"

const BODY_LIMIT = 4096
const STATUS: Record<LocalImageError, number> = { not_found: 404, not_allowed: 403, too_large: 413, not_image: 415 }

export interface LocalImageDeps {
  // The same folders as the HTML preview.
  roots: () => string[]
  kind?: PathKind
  fromDevice?: (req: IncomingMessage) => boolean
  devicePreviews?: () => DevicePreviewConfig
}

// A local picture named in a reply. POST, so the path is in no URL or log. Behind the session gate like every /api route.
export function registerLocalImageRoute(app: FastifyInstance, deps: LocalImageDeps): void {
  app.post("/api/local-image", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const body: unknown = request.body
    const value = typeof body === "object" && body !== null && "path" in body ? body.path : undefined
    const device = deps.fromDevice?.(request.raw) === true
    // The HTML preview's rule, decided before any file is looked at: a device gets nothing without a public preview origin.
    if (device && checkedConfig(deps.devicePreviews?.() ?? NO_DEVICE_PREVIEWS).publicOrigin === null) return reply.code(409).send({ error: "on_pc" })
    const refuse = (error: LocalImageError, size?: number) => reply.code(STATUS[error]).send(error === "too_large" && size !== undefined ? { error, bytes: size } : { error })
    const checked = await checkLocalImagePath(value, deps.roots(), deps.kind)
    if (!checked.ok) return refuse(checked.error, checked.size)
    const read = await readLocalImage(checked.image)
    if (!read.ok) return refuse(read.error, read.size)
    return reply.header("x-content-type-options", "nosniff").header("cache-control", "no-store").type(read.mime).send(read.bytes)
  })
}
