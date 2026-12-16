import type { IncomingMessage } from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import type { EngineSnapshot } from "../engine/engine.js"
import { checkPreviewPath, readTitle, type PreviewError } from "./htmlPreview.js"
import { hideOutside, htmlAllowed } from "./missingPath.js"
import type { PathKind } from "../shell/openPath.js"
import type { PreviewServer, PreviewTokens } from "./previewServer.js"
import { checkedConfig, devicePreviewUrl, NO_DEVICE_PREVIEWS, type DevicePreviewConfig } from "./devicePreviews.js"

const BODY_LIMIT = 4096
const STATUS: Record<PreviewError, number> = { not_found: 404, not_allowed: 403, too_large: 413 }

export interface HtmlPreviewDeps {
  // Folders whose .superpowers/design folders (at any depth, e.g. nested worktrees) may be previewed: the managed root, space folders, live agents' folders.
  roots: () => string[]
  tokens: PreviewTokens
  server: PreviewServer
  kind?: PathKind
  // A request from another device (by socket), and how such devices reach previews.
  fromDevice?: (req: IncomingMessage) => boolean
  devicePreviews?: () => DevicePreviewConfig
}

type RootAgent = EngineSnapshot["agents"][number]

// The managed root, every space's folder and every live agent's folders, deduplicated.
export function previewRootsOf(
  snapshot: EngineSnapshot | null,
  deps: { managedRoot?: string; homeOf: (space: EngineSnapshot["spaces"][number]) => string | null; extraFoldersOf: (agent: RootAgent) => string[] },
): string[] {
  const roots = new Set<string>()
  if (deps.managedRoot) roots.add(deps.managedRoot)
  for (const space of snapshot?.spaces ?? []) {
    const home = deps.homeOf(space)
    if (home) roots.add(home)
  }
  for (const agent of snapshot?.agents ?? []) {
    if (agent.cwd) roots.add(agent.cwd)
    for (const folder of deps.extraFoldersOf(agent)) roots.add(folder)
  }
  return [...roots]
}

// The origins Got6's own page can have, for the preview's frame-ancestors.
export function got6Origins(address: string | AddressInfo | null): string[] {
  if (address === null || typeof address === "string") return []
  return [`http://127.0.0.1:${address.port}`, `http://localhost:${address.port}`]
}

// Behind the session gate like every /api route.
export function registerHtmlPreviewRoute(app: FastifyInstance, deps: HtmlPreviewDeps): void {
  app.post("/api/html-preview", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const body: unknown = request.body
    const value = typeof body === "object" && body !== null && "path" in body ? body.path : undefined
    const device = deps.fromDevice?.(request.raw) === true
    const config = deps.devicePreviews?.() ?? NO_DEVICE_PREVIEWS
    // Decided before any file is looked at: without a public preview origin, a device gets no previews.
    if (device && checkedConfig(config).publicOrigin === null) return reply.code(409).send({ error: "on_pc" })
    const roots = deps.roots()
    const checked = await hideOutside(await checkPreviewPath(value, roots, deps.kind), value, roots, htmlAllowed)
    if (!checked.ok) {
      return reply.code(STATUS[checked.error]).send(checked.error === "too_large" ? { error: checked.error, bytes: checked.bytes } : { error: checked.error })
    }
    const token = deps.tokens.issue(checked.folder)
    const loopbackUrl = await deps.server.urlFor(token, path.relative(checked.folder, checked.file))
    const forDevice = device ? devicePreviewUrl(loopbackUrl, config) : null
    if (forDevice !== null && !forDevice.ok) return reply.code(409).send({ error: forDevice.error })
    const url = forDevice === null ? loopbackUrl : forDevice.url
    return { token, url, title: await readTitle(checked.file), bytes: checked.bytes }
  })
}
