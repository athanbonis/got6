import { createReadStream } from "node:fs"
import { readFile, realpath, stat } from "node:fs/promises"
import { STATUS_CODES, type IncomingMessage, type ServerResponse } from "node:http"
import path from "node:path"
import { parseByteRange } from "./byteRange.js"
import { isBelow, isDotName, MAX_PREVIEW_BYTES, samePath } from "./htmlPreview.js"

export const MAX_ASSET_BYTES = 20 * 1024 * 1024
// Video and audio are streamed, so they may be bigger.
export const MAX_MEDIA_BYTES = 500 * 1024 * 1024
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
  ".md": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".ts": "text/plain; charset=utf-8",
}

export function contentTypeOf(file: string): string | null {
  return TYPES[path.extname(file).toLowerCase()] ?? null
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


const send = (res: ServerResponse, status: number, frameAncestors: readonly string[], extra: Record<string, string> = {}): void => {
  res.writeHead(status, { ...previewHeaders(frameAncestors, false), "content-type": "text/plain; charset=utf-8", ...extra })
  res.end(STATUS_CODES[status])
}

export { send as sendPreviewStatus }

const isMedia = (type: string): boolean => type.startsWith("video/") || type.startsWith("audio/")

// One file of a page folder, for the loopback listener and for a device's own route. Everything is re-checked on each request:
// the folder or a file in it may have become a link since. Dotfiles and dot folders are never served, nor reached through a link.
export async function servePreviewFile(req: IncomingMessage, res: ServerResponse, folder: string, segments: readonly string[], frameAncestors: readonly string[]): Promise<void> {
  const realFolder = await realpath(folder).catch(() => null)
  if (realFolder === null || !samePath(realFolder, folder)) return send(res, 404, frameAncestors)
  if (segments.some(isDotName)) return send(res, 404, frameAncestors)
  const real = await realpath(path.join(folder, ...segments)).catch(() => null)
  if (real === null || !isBelow(folder, real) || path.relative(folder, real).split(path.sep).some(isDotName)) return send(res, 404, frameAncestors)
  const type = contentTypeOf(real)
  if (type === null) return send(res, 404, frameAncestors)
  const info = await stat(real).catch(() => null)
  if (info === null || !info.isFile()) return send(res, 404, frameAncestors)
  const html = type.startsWith("text/html")
  // A page may be as big as the preview allows (the script goes in, so it is read once, whole); other files keep their own caps.
  if (info.size > (isMedia(type) ? MAX_MEDIA_BYTES : html ? Math.max(MAX_ASSET_BYTES, MAX_PREVIEW_BYTES) : MAX_ASSET_BYTES)) return send(res, 413, frameAncestors)
  const headers = { ...previewHeaders(frameAncestors, html), "content-type": type }
  if (html) {
    const body = Buffer.from(injectEscScript(await readFile(real, "utf8")), "utf8")
    res.writeHead(200, { ...headers, "content-length": String(body.length) })
    res.end(req.method === "HEAD" ? undefined : body)
    return
  }
  const media = isMedia(type)
  const range = media ? parseByteRange(req.headers.range, info.size) : null
  if (range === "unsatisfiable") return send(res, 416, frameAncestors, { "content-range": `bytes */${info.size}` })
  const start = range === null ? 0 : range.start
  const end = range === null ? info.size - 1 : range.end
  const partial = range !== null
  res.writeHead(partial ? 206 : 200, {
    ...headers,
    ...(media ? { "accept-ranges": "bytes" } : {}),
    ...(partial ? { "content-range": `bytes ${start}-${end}/${info.size}` } : {}),
    "content-length": String(info.size === 0 ? 0 : end - start + 1),
  })
  if (req.method === "HEAD" || info.size === 0) {
    res.end()
    return
  }
  const stream = createReadStream(real, { start, end })
  stream.on("error", () => res.destroy())
  res.on("close", () => stream.destroy())
  stream.pipe(res)
}

// The path a page or media file has on a preview origin, from the token and the file's path in the folder.
export function previewPath(token: string, relativeFile: string): string {
  return `/p/${token}/${relativeFile.split(/[\\/]/).map(encodeURIComponent).join("/")}`
}
