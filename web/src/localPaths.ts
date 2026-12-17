import type { MenuItem } from "./menuTypes.js"

export type PathMatch = { start: number; end: number; posix: boolean }

const MAX_PATH = 1024
const WILDCARD = /^[*?]$/
// Not after a word char, a slash or a dot, so "x:\a", "a/b/c" and URLs never start a match.
const WINDOWS = /(?<![\p{L}\p{N}_\\/.:~-])[A-Za-z]:[\\/][^\s<>"|?*`]+/gu
// Only under a root that is clearly a folder, so API routes like /api/state stay text.
const POSIX_ROOTS = "home|Users|tmp|var|etc|opt|usr|mnt|srv|root|Volumes|private|media|workspace|workspaces|Library|Applications|nix|snap"
const POSIX = new RegExp(`(?<![\\p{L}\\p{N}_\\\\/.:~-])/(?:${POSIX_ROOTS})(?:/[\\w.@+-]+)+/?`, "gu")
const WINDOWS_WHOLE = /^[A-Za-z]:[\\/][^<>"|?*\r\n]*[^<>"|?*\s]$/
const PATTERNS: ReadonlyArray<[RegExp, boolean]> = [
  [WINDOWS, false],
  [POSIX, true],
]
const POSIX_WHOLE =new RegExp(`^/(?:${POSIX_ROOTS})(?:/[^\\0\\r\\n/*?]+)+/?$`)

function inBounds(path: string): boolean {
  return path.length <= MAX_PATH
}

// Absolute local paths in plain text; trimEnd drops trailing punctuation the path did not open.
export function findPaths(text: string, trimEnd: (candidate: string) => number): PathMatch[] {
  const found: PathMatch[] = []
  for (const [pattern, posix] of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      // A wildcard right after means a glob, not one path.
      if (WILDCARD.test(text.charAt(match.index + match[0].length))) continue
      const end = match.index + trimEnd(match[0])
      const path = text.slice(match.index, end)
      // "C:\" alone is not worth a link.
      if (path.length > (posix ? 1 : 3) && inBounds(path)) found.push({ start: match.index, end, posix })
    }
  }
  return found.sort((a, b) => a.start - b.start).filter((match, index, all) => index === 0 || match.start >= all[index - 1].end)
}

// A code span holding nothing but a path; spaces are fine here since the backticks mark where it ends.
export function codeSpanPath(text: string): { path: string; posix: boolean } | null {
  const path = text.trim()
  if (!inBounds(path)) return null
  if (WINDOWS_WHOLE.test(path)) return { path, posix: false }
  return POSIX_WHOLE.test(path) ? { path, posix: true } : null
}

export type LinkTarget = { path: string; posix: boolean; query: string; hash: string }

const FILE_URL = /^file:\/\/\//i
const DRIVE_SLASH = /^[A-Za-z]:\//
const DRIVE = /^[A-Za-z]:[\\/]/
const PAGE_TAIL = /^(.*?\.html?)(\?[^#]*)?(#.*)?$/i
const CONTROL = /[\u0000-\u001f\u007f]/
const PERCENT = /%[0-9A-Fa-f]{2}/

// %20 and friends decoded; null when the escapes are broken.
function decodePercent(raw: string): string | null {
  if (!PERCENT.test(raw)) return raw
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

function localPath(value: string): { path: string; posix: boolean } | null {
  if (CONTROL.test(value) || !inBounds(value)) return null
  if (DRIVE.test(value)) return value.length > 3 && WINDOWS_WHOLE.test(value) ? { path: value.replace(/\//g, "\\"), posix: false } : null
  return POSIX_WHOLE.test(value) ? { path: value, posix: true } : null
}

// A Markdown link target that is an absolute local path or a file:/// URL, maybe in <>; never a web or script URL.
export function localLinkTarget(raw: string): LinkTarget | null {
  let target = raw.trim()
  if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1).trim()
  const fileUrl = FILE_URL.test(target)
  if (fileUrl) target = target.slice("file:///".length)
  // "?query#hash" counts after a page or in a file URL; elsewhere "#" may be part of a Windows name.
  const page = PAGE_TAIL.exec(target)
  const body = page !== null ? page[1] : fileUrl ? target.replace(/[?#].*$/, "") : target
  const decoded = decodePercent(body)
  if (decoded === null) return null
  const found = localPath(fileUrl && !DRIVE_SLASH.test(decoded) ? `/${decoded}` : decoded)
  return found === null ? null : { ...found, query: page?.[2] ?? "", hash: page?.[3] ?? "" }
}

// The server is local, so the browser's own platform says whether a /home/... path can be one of its paths.
export function posixPathsOpen(userAgent: string): boolean {
  return !/Windows/i.test(userAgent)
}

export type OpenPathError = "not_found" | "bad_path" | "editor_not_found" | "failed"
export type OpenApp = "files" | "code"

export function openPathErrorFrom(status: number, body: unknown): OpenPathError {
  const code = typeof body === "object" && body !== null && "error" in body ? body.error : undefined
  if (status === 404 && code === "not_found") return "not_found"
  if (status === 404 && code === "editor_not_found") return "editor_not_found"
  return status === 400 && code === "bad_path" ? "bad_path" : "failed"
}

const ERROR_TEXT: Record<OpenPathError, string> = {
  not_found: "Not found",
  bad_path: "Can't open this path",
  editor_not_found: "VS Code not found",
  failed: "Couldn't open",
}

export function openPathErrorText(error: OpenPathError): string {
  return ERROR_TEXT[error]
}

export function editorFoundFrom(body: unknown): boolean {
  return typeof body === "object" && body !== null && "code" in body && body.code === true
}

// "Open in VS Code" only when the server found it.
export function pathMenuItems(codeFound: boolean, open: (app: OpenApp) => void): MenuItem[] {
  const items: MenuItem[] = [{ label: "Show in folder", icon: "folder", onSelect: () => open("files") }]
  if (codeFound) items.push({ label: "Open in VS Code", icon: "code", onSelect: () => open("code") })
  return items
}

export type HtmlLink = { start: number; end: number; path: string; query: string; hash: string }

// "?query" and "#hash" after the page; what a link would open with.
const TAIL = String.raw`(\?[^\s<>"'\x60#]*)?(#[^\s<>"'\x60]*)?`
// A full stop after the page ends a sentence; "page.html5" or "page.html.bak" is another file.
const PAGE_END = String.raw`\.html?(?![\p{L}\p{N}_\\/-]|\.[\p{L}\p{N}_])`
const WINDOWS_HTML = new RegExp(String.raw`(?<![\p{L}\p{N}_\\/.:~-])([A-Za-z]:[\\/][^\s<>"|?*\x60#]*?${PAGE_END})${TAIL}`, "giu")
const POSIX_HTML = new RegExp(String.raw`(?<![\p{L}\p{N}_\\/.:~-])(/(?:${POSIX_ROOTS})(?:/[\w.@+-]+)*?${PAGE_END})${TAIL}`, "giu")
// Only file:///path, never file://host/share.
const FILE_URL_HTML = new RegExp(String.raw`(?<![\p{L}\p{N}_])file:///((?:[A-Za-z]:/|(?:${POSIX_ROOTS})/)[^\s<>"'\x60?#]*?${PAGE_END})${TAIL}`, "giu")
const TRAILING = /[.,;:!?)\]}'"]+$/

function fileUrlPath(raw: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    return null
  }
  if (/[\u0000-\u001f]/.test(decoded)) return null
  return /^[A-Za-z]:\//.test(decoded) ? decoded.replace(/\//g, "\\") : `/${decoded}`
}

// Sentence punctuation after a link is not part of it.
function trimTail(query: string, hash: string): { query: string; hash: string; cut: number } {
  if (hash !== "") {
    const trimmed = hash.replace(TRAILING, "")
    return { query, hash: trimmed === "#" ? "" : trimmed, cut: hash.length - (trimmed === "#" ? 0 : trimmed.length) }
  }
  const trimmed = query.replace(TRAILING, "")
  return { query: trimmed === "?" ? "" : trimmed, hash, cut: query.length - (trimmed === "?" ? 0 : trimmed.length) }
}

// "](target)" or "](<target>)"; a plain target has no spaces or parentheses.
const MARKDOWN_TARGET = /\]\((?:<([^<>\r\n]{1,2048})>|([^\s()<>]{1,2048}))\)/g
const HTML_PAGE = /\.html?$/i

// Local pages that are Markdown link targets, decoded, so "<C:\a b\p.html>" and "%20" forms work too.
function markdownHtmlLinks(text: string): HtmlLink[] {
  const found: HtmlLink[] = []
  for (const match of text.matchAll(MARKDOWN_TARGET)) {
    const angle = match[1] !== undefined
    const target = localLinkTarget(match[1] ?? match[2])
    if (target === null || !HTML_PAGE.test(target.path)) continue
    const start = match.index + (angle ? 3 : 2)
    const end = match.index + match[0].length - (angle ? 2 : 1)
    found.push({ start, end, path: target.path, query: target.query, hash: target.hash })
  }
  return found
}

// Local .html/.htm paths and file:/// URLs in plain text or Markdown link targets, with their query and hash.
export function findHtmlLinks(text: string): HtmlLink[] {
  const markdown = markdownHtmlLinks(text)
  const found: HtmlLink[] = [...markdown]
  const inMarkdown = (start: number, end: number): boolean => markdown.some((link) => start < link.end && end > link.start)
  const patterns: ReadonlyArray<[RegExp, boolean]> = [
    [WINDOWS_HTML, false],
    [POSIX_HTML, false],
    [FILE_URL_HTML, true],
  ]
  for (const [pattern, url] of patterns) {
    for (const match of text.matchAll(pattern)) {
      const path = url ? fileUrlPath(match[1]) : match[1]
      if (path === null || !inBounds(path)) continue
      const tail = trimTail(match[2] ?? "", match[3] ?? "")
      const end = match.index + match[0].length - tail.cut
      if (inMarkdown(match.index, end)) continue
      found.push({ start: match.index, end, path, query: tail.query, hash: tail.hash })
    }
  }
  return found.sort((a, b) => a.start - b.start).filter((link, index, all) => index === 0 || link.start >= all[index - 1].end)
}

export type MdLink = { start: number; end: number; path: string }

// A full stop after the file ends a sentence; "notes.md5" or "notes.md.bak" is another file.
const AFTER_EXT = String.raw`(?![\p{L}\p{N}_\\/-]|\.[\p{L}\p{N}_])`
const MD_END = String.raw`\.md${AFTER_EXT}`
const IMAGE_EXT = String.raw`\.(?:png|jpe?g|webp|gif)`
const IMAGE_END = `${IMAGE_EXT}${AFTER_EXT}`
const MD_FILE = /\.md$/i
const IMAGE_FILE = /\.(?:png|jpe?g|webp|gif)$/i

function fileLinkPatterns(end: string): [RegExp, RegExp] {
  return [
    new RegExp(String.raw`(?<![\p{L}\p{N}_\\/.:~-])([A-Za-z]:[\\/][^\s<>"|?*\x60#]*?${end})`, "giu"),
    new RegExp(String.raw`(?<![\p{L}\p{N}_\\/.:~-])(\/(?:${POSIX_ROOTS})(?:\/[\w.@+-]+)*?${end})`, "giu"),
  ]
}

const MD_PATTERNS = fileLinkPatterns(MD_END)
const IMAGE_PATTERNS = fileLinkPatterns(IMAGE_END)

// Local paths of one file type in plain text or Markdown link targets, in text order.
function findFileLinks(text: string, fileType: RegExp, patterns: readonly RegExp[]): MdLink[] {
  const found: MdLink[] = []
  const targets: MdLink[] = []
  for (const match of text.matchAll(MARKDOWN_TARGET)) {
    const angle = match[1] !== undefined
    const target = localLinkTarget(match[1] ?? match[2])
    if (target === null || !fileType.test(target.path)) continue
    const start = match.index + (angle ? 3 : 2)
    targets.push({ start, end: match.index + match[0].length - (angle ? 2 : 1), path: target.path })
  }
  found.push(...targets)
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const end = match.index + match[0].length
      if (!inBounds(match[1]) || targets.some((link) => match.index < link.end && end > link.start)) continue
      found.push({ start: match.index, end, path: match[1] })
    }
  }
  return found.sort((a, b) => a.start - b.start).filter((link, index, all) => index === 0 || link.start >= all[index - 1].end)
}

// Local .md paths in plain text or Markdown link targets, in text order.
export function findMdLinks(text: string): MdLink[] {
  return findFileLinks(text, MD_FILE, MD_PATTERNS)
}

// Local .png, .jpg, .jpeg, .webp and .gif paths (never .svg) in plain text or Markdown link targets, in text order.
export function findImageLinks(text: string): MdLink[] {
  return findFileLinks(text, IMAGE_FILE, IMAGE_PATTERNS)
}

const VIDEO_FILE = /\.(?:mp4|m4v|webm)$/i
const VIDEO_PATTERNS = fileLinkPatterns(String.raw`\.(?:mp4|m4v|webm)${AFTER_EXT}`)

// Local .mp4, .m4v and .webm paths in plain text or Markdown link targets, in text order.
export function findVideoLinks(text: string): MdLink[] {
  return findFileLinks(text, VIDEO_FILE, VIDEO_PATTERNS)
}

// A folder named with a closing slash, or by a glob under it ("final/*.png" names "final/").
const FOLDER_PATTERNS: readonly RegExp[] = [
  new RegExp(String.raw`(?<![\p{L}\p{N}_\\/.:~-])([A-Za-z]:[\\/][^\s<>"|?*\x60#]*[\\/])`, "gu"),
  new RegExp(String.raw`(?<![\p{L}\p{N}_\\/.:~-])(\/(?:${POSIX_ROOTS})(?:\/[\w.@+-]+)*\/)`, "gu"),
]

// Local folders in plain text, in text order; the path keeps its closing slash.
export function findFolderLinks(text: string): MdLink[] {
  const found: MdLink[] = []
  for (const pattern of FOLDER_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      // Not the front of a file path: "/a/b/c.png" has its own finder.
      const next = text.charAt(match.index + match[0].length)
      if (next !== "" && !/[\s*?)\]}"'\x60,;:!]/.test(next) && !WILDCARD.test(next)) continue
      if (inBounds(match[1])) found.push({ start: match.index, end: match.index + match[1].length, path: match[1] })
    }
  }
  return found.sort((a, b) => a.start - b.start).filter((link, index, all) => index === 0 || link.start >= all[index - 1].end)
}
