import type { IncomingMessage } from "node:http"
import type { FastifyInstance } from "fastify"
import { assetSegments, sendPreviewStatus, servePreviewFile } from "./previewFile.js"
import type { PreviewTokens } from "./previewServer.js"

export interface DevicePreviewRouteDeps {
  tokens: PreviewTokens
  // A request that came in on the phone listener (by socket).
  fromDevice: (req: IncomingMessage) => boolean
  // Who may frame a preview from this route: the device page's own origin.
  frameAncestors: () => string[]
}

// A device's preview files, from its own listener: /p/<token>/<file in the page folder>. The token in the path is the only
// key (the sandboxed page can't send a cookie), as on the preview listener. The page runs in a frame with an opaque origin and
// connect-src 'none', so it can't reach the app. The desktop never gets this route: it has the loopback listener.
export function registerDevicePreviewRoute(app: FastifyInstance, deps: DevicePreviewRouteDeps): void {
  app.get("/p/:token/*", async (request, reply) => {
    const ancestors = deps.frameAncestors()
    reply.hijack()
    const res = reply.raw
    if (!deps.fromDevice(request.raw)) return sendPreviewStatus(res, 404, ancestors)
    const parsed = assetSegments((request.raw.url ?? "").split(/[?#]/, 1)[0])
    const folder = parsed === null ? null : deps.tokens.folderOf(parsed.token)
    if (parsed === null || folder === null) return sendPreviewStatus(res, 404, ancestors)
    await servePreviewFile(request.raw, res, folder, parsed.segments, ancestors)
  })
}
