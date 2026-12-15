import { randomBytes } from "node:crypto"
import { createReadStream } from "node:fs"
import { readFile, realpath, stat } from "node:fs/promises"
import http from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { NO_DEVICE_PREVIEWS, previewHostAllowed, type DevicePreviewConfig } from "./devicePreviews.js"
import { isBelow, isDotName, samePath } from "./htmlPreview.js"

export const PREVIEW_TOKEN_TTL_MS = 24 * 60 * 60 * 1000
// A token this close to its end is not handed out again.
const REUSE_MARGIN_MS = 60 * 60 * 1000
const MAX_TOKENS = 500
export const MAX_ASSET_BYTES = 20 * 1024 * 1024
export const ESC_MESSAGE = "got6-preview-esc"
export const ESC_SCRIPT = `<script>addEventListener("keydown",function(e){if(e.key==="Escape"&&parent!==window)parent.postMessage("${ESC_MESSAGE}","*")})</script>`

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
}

export function contentTypeOf(file: string): string | null {
  return TYPES[path.extname(file).toLowerCase()] ?? null
}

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

export function previewCsp(frameAncestors: readonly string[]): string {
  const ancestors = frameAncestors.length === 0 ? "'none'" : frameAncestors.join(" ")
  return [
    "sandbox allow-scripts",
    "default-src 'none'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${ancestors}`,
  ].join("; ")
}

export function previewHeaders(frameAncestors: readonly string[], html: boolean): Record<string, string> {
  return {
    "content-security-policy": previewCsp(frameAncestors),
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    // The sandboxed page has an opaque origin, so same-origin here would block its own CSS, scripts and images.
    ...(html ? { "cross-origin-resource-policy": "same-origin" } : {}),
    "cache-control": "no-store",
  }
}

// After <head>, else <html>, else the doctype, else first; never before the doctype, which would switch to quirks mode.
export function injectEscScript(html: string): string {
  for (const pattern of [/<head\b[^>]*>/i, /<html\b[^>]*>/i, /<!doctype[^>]*>/i]) {
    const match = pattern.exec(html)
    if (match) {
      const at = match.index + match[0].length
      return html.slice(0, at) + ESC_SCRIPT + html.slice(at)
    }
  }
  return ESC_SCRIPT + html
}

const BAD_SEGMENT = /[\u0000-\u001f\\/:*?"<>|]/

// The URL path after the token, as path segments inside the folder; null for anything odd.
export function assetSegments(rawPath: string): { token: string; segments: string[] } | null {
  const parts = rawPath.split("/")
  if (parts[0] !== "" || parts[1] !== "p" || parts.length < 4) return null
  const token = parts[2]
  if (!/^[A-Za-z0-9_-]{22}$/.test(token)) return null
  const segments: string[] = []
  for (const raw of parts.slice(3)) {
    let segment: string
    try {
      segment = decodeURIComponent(raw)
    } catch {
      return null
    }
    if (segment === "" || segment === "." || segment === ".." || BAD_SEGMENT.test(segment) || segment.endsWith(".") || segment.endsWith(" ")) return null
    segments.push(segment)
  }
  return { token, segments }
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

  const send = (res: http.ServerResponse, status: number, html = false, extra: Record<string, string> = {}): void => {
    res.writeHead(status, { ...previewHeaders(deps.frameAncestors(), html), "content-type": "text/plain; charset=utf-8", ...extra })
    res.end(status === 200 ? undefined : http.STATUS_CODES[status])
  }

  const serve = async (req: http.IncomingMessage, res: http.ServerResponse, host: string): Promise<void> => {
    if (!previewHostAllowed(req.headers.host, host, deps.devicePreviews?.() ?? NO_DEVICE_PREVIEWS)) return send(res, 403)
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, false, { allow: "GET, HEAD" })
    // The query is the page's own business.
    const rawPath = (req.url ?? "").split(/[?#]/, 1)[0]
    const parsed = assetSegments(rawPath)
    if (parsed === null) return send(res, 404)
    const folder = deps.tokens.folderOf(parsed.token)
    if (folder === null) return send(res, 404)
    // Re-checked each time: the folder or a file in it may have become a link since.
    const realFolder = await realpath(folder).catch(() => null)
    if (realFolder === null || !samePath(realFolder, folder)) return send(res, 404)
    // Dotfiles and dot folders (.env, .git) are never served, asked for or reached through a link.
    if (parsed.segments.some(isDotName)) return send(res, 404)
    const real = await realpath(path.join(folder, ...parsed.segments)).catch(() => null)
    if (real === null || !isBelow(folder, real) || path.relative(folder, real).split(path.sep).some(isDotName)) return send(res, 404)
    const type = contentTypeOf(real)
    if (type === null) return send(res, 404)
    const info = await stat(real).catch(() => null)
    if (info === null || !info.isFile()) return send(res, 404)
    if (info.size > MAX_ASSET_BYTES) return send(res, 413)
    const html = type.startsWith("text/html")
    const headers = { ...previewHeaders(deps.frameAncestors(), html), "content-type": type }
    if (html) {
      const body = Buffer.from(injectEscScript(await readFile(real, "utf8")), "utf8")
      res.writeHead(200, { ...headers, "content-length": String(body.length) })
      res.end(req.method === "HEAD" ? undefined : body)
      return
    }
    res.writeHead(200, { ...headers, "content-length": String(info.size) })
    if (req.method === "HEAD" || info.size === 0) {
      res.end()
      return
    }
    const stream = createReadStream(real, { start: 0, end: info.size - 1 })
    stream.on("error", () => res.destroy())
    stream.pipe(res)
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
            if (!res.headersSent) send(res, 500)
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
      const segments = relativeFile.split(/[\\/]/).map(encodeURIComponent)
      return `http://${(await started()).host}/p/${token}/${segments.join("/")}`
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
