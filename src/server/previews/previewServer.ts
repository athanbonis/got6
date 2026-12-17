import { randomBytes } from "node:crypto"
import http from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { KIT_CSS_PATH, readKitCss } from "../kit/kitAssets.js"
import { NO_DEVICE_PREVIEWS, previewHostAllowed, type DevicePreviewConfig } from "./devicePreviews.js"
import { samePath } from "./htmlPreview.js"
import { assetSegments, previewPath, sendPreviewStatus, servePreviewFile } from "./previewFile.js"

export { assetSegments, contentTypeOf, ESC_MESSAGE, ESC_SCRIPT, injectEscScript, MAX_ASSET_BYTES, previewCsp, previewHeaders } from "./previewFile.js"

export const PREVIEW_TOKEN_TTL_MS = 24 * 60 * 60 * 1000
// A token this close to its end is not handed out again.
const REUSE_MARGIN_MS = 60 * 60 * 1000
const MAX_TOKENS = 500
// Tokens live only in memory: each maps to one real page folder and ends after a day or with the app.
export interface PreviewTokens {
  issue(folder: string): string
  folderOf(token: string): string | null
}

export function createPreviewTokens(now: () => number = Date.now): PreviewTokens {
  const tokens = new Map<string, { folder: string; expiresAt: number }>()
  const prune = (at: number): void => {
    for (const [token, entry] of tokens) if (entry.expiresAt <= at) tokens.delete(token)
    // Map keeps insertion order, so the oldest go first.
    while (tokens.size >= MAX_TOKENS) tokens.delete(tokens.keys().next().value as string)
  }
  return {
    issue(folder) {
      const at = now()
      for (const [token, entry] of tokens) {
        if (samePath(entry.folder, folder) && entry.expiresAt - at > REUSE_MARGIN_MS) return token
      }
      prune(at)
      const token = randomBytes(16).toString("base64url")
      tokens.set(token, { folder, expiresAt: at + PREVIEW_TOKEN_TTL_MS })
      return token
    },
    folderOf(token) {
      const entry = tokens.get(token)
      if (entry === undefined) return null
      if (entry.expiresAt <= now()) {
        tokens.delete(token)
        return null
      }
      return entry.folder
    },
  }
}

export interface PreviewServer {
  // Starts the listener on first use.
  origin(): Promise<string>
  urlFor(token: string, relativeFile: string): Promise<string>
  close(): Promise<void>
}

export interface PreviewServerDeps {
  tokens: PreviewTokens
  // Got6's own page origins, the only ones that may frame a preview.
  frameAncestors: () => string[]
  // Tried in order; the first that binds wins.
  hosts?: string[]
  // Previews for other devices; its public origin's Host is answered too.
  devicePreviews?: () => DevicePreviewConfig
}

export function defaultPreviewHosts(platform: NodeJS.Platform = process.platform): string[] {
  // One host, no fallback. 127.0.0.2 gives previews their own origin; macOS has only 127.0.0.1 unless set up.
  return platform === "darwin" ? ["127.0.0.1"] : ["127.0.0.2"]
}

function listenOn(server: http.Server, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const failed = (error: Error): void => reject(error)
    server.once("error", failed)
    server.listen({ host, port: 0, exclusive: true }, () => {
      server.off("error", failed)
      resolve((server.address() as AddressInfo).port)
    })
  })
}

// Never sets cookies and never logs; the token is only in the URL path.
export function createPreviewServer(deps: PreviewServerDeps): PreviewServer {
  const hosts = deps.hosts ?? defaultPreviewHosts()
  let starting: Promise<{ server: http.Server; host: string }> | null = null

  const serve = async (req: http.IncomingMessage, res: http.ServerResponse, host: string): Promise<void> => {
    const ancestors = deps.frameAncestors()
    if (!previewHostAllowed(req.headers.host, host, deps.devicePreviews?.() ?? NO_DEVICE_PREVIEWS)) return sendPreviewStatus(res, 403, ancestors)
    if (req.method !== "GET" && req.method !== "HEAD") return sendPreviewStatus(res, 405, ancestors, { allow: "GET, HEAD" })
    // The query is the page's own business.
    const rawPath = (req.url ?? "").split(/[?#]/, 1)[0]
    // The artifact kit's shared stylesheet, so a page that links /kit/kit.css looks the same here as in the check.
    if (rawPath === KIT_CSS_PATH) {
      const css = await readKitCss()
      res.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-length": Buffer.byteLength(css) })
      res.end(req.method === "HEAD" ? undefined : css)
      return
    }
    const parsed = assetSegments(rawPath)
    if (parsed === null) return sendPreviewStatus(res, 404, ancestors)
    const folder = deps.tokens.folderOf(parsed.token)
    if (folder === null) return sendPreviewStatus(res, 404, ancestors)
    return servePreviewFile(req, res, folder, parsed.segments, ancestors)
  }

  const start = async (): Promise<{ server: http.Server; host: string }> => {
    let lastError: unknown = null
    for (const address of hosts) {
      const server = http.createServer()
      try {
        const port = await listenOn(server, address)
        const host = `${address}:${port}`
        server.on("request", (req, res) => {
          serve(req, res, host).catch(() => {
            if (!res.headersSent) sendPreviewStatus(res, 500, deps.frameAncestors())
            else res.destroy()
          })
        })
        return { server, host }
      } catch (error) {
        lastError = error
        server.close()
      }
    }
    throw lastError ?? new Error("no_preview_host")
  }

  const started = (): Promise<{ server: http.Server; host: string }> => {
    if (starting === null) {
      starting = start()
      starting.catch(() => {
        starting = null
      })
    }
    return starting
  }

  return {
    origin: async () => `http://${(await started()).host}`,
    urlFor: async (token, relativeFile) => {
      return `http://${(await started()).host}${previewPath(token, relativeFile)}`
    },
    close: async () => {
      if (starting === null) return
      const current = await starting.catch(() => null)
      starting = null
      if (current === null) return
      current.server.closeAllConnections()
      await new Promise<void>((resolve) => current.server.close(() => resolve()))
    },
  }
}
