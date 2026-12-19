// Pure helpers for the HTML preview chip and modal.

export const PREVIEW_ESC_MESSAGE = "got6-preview-esc"

export type PreviewState =
  | { kind: "checking" }
  | { kind: "ready"; url: string; title: string | null; bytes: number }
  | { kind: "not_found" }
  | { kind: "too_large"; bytes: number | null }
  // Outside the folders Got6 previews (a space's or agent's folder): an off chip says so instead of vanishing.
  | { kind: "not_allowed" }
  // The check failed: no chip, the path stays a plain path link.
  | { kind: "hidden" }
  // This page is on another device and the PC has no public preview origin.
  | { kind: "on_pc" }

function numberOr(value: unknown, fallback: number | null): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback
}

// The preview listener on loopback, or (for a device) an https public preview origin or a path on its own listener (/p/<token>/...).
// A full address is never the app's own origin.
export function previewUrlOk(url: string, appOrigin: string | null): boolean {
  if (/^\/p\/[A-Za-z0-9_-]{22}\/[^\s\\]+$/.test(url) && !url.includes("..")) return true
  if (/^http:\/\/127\.0\.0\.[12]:\d+\/p\//.test(url)) return appOrigin === null || !url.startsWith(`${appOrigin}/`)
  const match = /^(https:\/\/[^/?#@\\]+)\/p\/[A-Za-z0-9_-]{22}\//.exec(url)
  return match !== null && match[1] !== appOrigin
}

export function previewStateFrom(body: unknown, appOrigin: string | null = null): PreviewState {
  if (typeof body !== "object" || body === null) return { kind: "hidden" }
  const record = body as Record<string, unknown>
  if (record.error === "not_found") return { kind: "not_found" }
  if (record.error === "too_large") return { kind: "too_large", bytes: numberOr(record.bytes, null) }
  if (record.error === "on_pc") return { kind: "on_pc" }
  if (record.error === "not_allowed") return { kind: "not_allowed" }
  if (typeof record.url !== "string" || !previewUrlOk(record.url, appOrigin)) return { kind: "hidden" }
  const title = typeof record.title === "string" && record.title.trim() !== "" ? record.title : null
  return { kind: "ready", url: record.url, title, bytes: numberOr(record.bytes, 0) ?? 0 }
}

// The capability URL with the link's own query and hash; the server ignores the query, the page may read it.
export function pageUrl(url: string, query: string, hash: string): string {
  return `${url}${query}${hash}`
}

// Only the Esc note from this preview's own frame closes it.
export function isPreviewEsc(event: { data: unknown; source: unknown }, frame: unknown): boolean {
  return frame !== null && frame !== undefined && event.source === frame && event.data === PREVIEW_ESC_MESSAGE
}

// The line an off chip shows for a path Got6 will not preview.
export const NOT_ALLOWED_LINE = "Not in a space folder"

export function fileNameOf(path: string): string {
  const parts = path.split(/[\\/]/)
  return parts[parts.length - 1] || path
}

// A tidy name for a page without a title: "site" for site/index.html, "report" for report.html.
export function pageName(path: string): string {
  const parts = path.split(/[\\/]/).filter((part) => part !== "")
  const file = parts[parts.length - 1] ?? path
  const bare = file.replace(/\.html?$/i, "")
  if (bare.toLowerCase() === "index" && parts.length > 1) return parts[parts.length - 2] ?? bare
  return bare === "" ? file : bare
}

// "~" for the user's home folder, as in the mock.
export function shortPreviewPath(path: string): string {
  return path.replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\)/i, "~").replace(/^\/(?:home|Users)\/[^/]+(?=\/)/, "~")
}

export const MAX_PREVIEW_CHIPS = 4

// One chip per page, query and hash, in text order, at most four.
export function previewLinks<T extends { path: string; query: string; hash: string }>(links: readonly T[]): T[] {
  const seen = new Set<string>()
  const kept: T[] = []
  for (const link of links) {
    const key = `${link.path}${link.query}${link.hash}`
    if (seen.has(key)) continue
    seen.add(key)
    kept.push(link)
    if (kept.length === MAX_PREVIEW_CHIPS) break
  }
  return kept
}

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${Math.round(bytes / (1024 * 1024))} MB`
}

// A page over this does not load by itself: a big page can stall a phone, so the frame waits for a tap (never a block).
export const LARGE_PAGE_BYTES = 5 * 1024 * 1024

export function isLargePage(bytes: number): boolean {
  return Number.isFinite(bytes) && bytes > LARGE_PAGE_BYTES
}

export function largePageText(bytes: number): string {
  return `Large page (${sizeText(bytes)}). It may be slow to open.`
}
