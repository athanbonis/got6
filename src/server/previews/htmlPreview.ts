import { open, realpath, stat } from "node:fs/promises"
import path from "node:path"
import { checkOpenPath, type PathKind } from "../shell/openPath.js"

export type PreviewError = "not_found" | "not_allowed" | "too_large"
export type PreviewCheck =
  | { ok: true; file: string; folder: string; bytes: number }
  | { ok: false; error: "not_found" | "not_allowed" }
  | { ok: false; error: "too_large"; bytes: number }

// A page the preview serves: as big as an attachment (a canvas export). The page is streamed from disk by the preview
// server, not read whole; only the first 64 KB are read for the title. The web asks before loading a large one (LARGE_PAGE_BYTES).
export const MAX_PREVIEW_BYTES = 25 * 1024 * 1024
// The visual gate renders a page in a headless browser, so it keeps the old, smaller limit.
export const MAX_VISUAL_BYTES = 5 * 1024 * 1024
const TITLE_SCAN_BYTES = 64 * 1024
const MAX_TITLE = 120
const DESIGN = [".superpowers", "design"] as const
const HTML_EXT = /\.html?$/i
// UNC, \\?\ and \\.\ device paths, and //server shares.
const NOT_LOCAL = /^(\\\\|\/\/)/

function pathApi(platform: NodeJS.Platform): typeof path.posix {
  return platform === "win32" ? path.win32 : path.posix
}

// Windows names are case-insensitive; elsewhere they are not.
export function samePath(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b
}

// child sits somewhere below parent (not parent itself).
export function isBelow(parent: string, child: string, platform: NodeJS.Platform = process.platform): boolean {
  const api = pathApi(platform)
  const relative = api.relative(parent, child)
  return relative !== "" && !relative.startsWith("..") && !api.isAbsolute(relative)
}

// An alternate data stream is a ":" anywhere after the drive.
export function hasStreamName(value: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32" && value.slice(2).includes(":")
}

// Not a UNC, device or stream path.
export function isPlainLocal(value: string, platform: NodeJS.Platform = process.platform): boolean {
  return !NOT_LOCAL.test(value) && !hasStreamName(value, platform)
}

// Refused before the disk is touched.
export function plainPreviewPath(value: unknown, platform: NodeJS.Platform = process.platform): value is string {
  if (typeof value !== "string") return false
  const trimmed = value.trim()
  return isPlainLocal(trimmed, platform) && HTML_EXT.test(trimmed)
}

function isDesignPair(first: string, second: string, platform: NodeJS.Platform): boolean {
  return samePath(first, DESIGN[0], platform) && samePath(second, DESIGN[1], platform)
}

// The nearest .superpowers/design folder above the file, at any depth below the root, or null.
export function designFolderIn(realRoot: string, realFile: string, platform: NodeJS.Platform = process.platform): string | null {
  if (!isBelow(realRoot, realFile, platform)) return null
  const api = pathApi(platform)
  const parts = api.relative(realRoot, realFile).split(api.sep)
  // The last part is the file, so the folder must end before it.
  for (let index = parts.length - 3; index >= 0; index--) {
    if (isDesignPair(parts[index], parts[index + 1], platform)) return api.join(realRoot, ...parts.slice(0, index + 2))
  }
  return null
}

// A dotfile or dot folder name, such as .env or .git.
export function isDotName(name: string): boolean {
  return name.startsWith(".")
}

// The folder whose files the page may load, below the root, or null.
// Inside a .superpowers/design folder it is that folder, as before; elsewhere it is the file's own folder,
// and no part of the path below the root may be a dot name.
// wide: a page deeper than root/<folder>/<file> gets root/<first folder>, so "../kit/kit.css" and "../shots/a.png" load.
export function pageFolderIn(realRoot: string, realFile: string, platform: NodeJS.Platform = process.platform, wide = false): string | null {
  if (!isBelow(realRoot, realFile, platform)) return null
  const design = designFolderIn(realRoot, realFile, platform)
  if (design !== null) return design
  const api = pathApi(platform)
  const parts = api.relative(realRoot, realFile).split(api.sep)
  if (parts.some(isDotName)) return null
  return wide && parts.length >= 3 ? api.join(realRoot, parts[0]) : api.dirname(realFile)
}

// True when no folder from the root down to the page folder is a link.
export async function noLinksBetween(realRoot: string, folder: string): Promise<boolean> {
  if (samePath(realRoot, folder)) return true
  const parts = path.relative(realRoot, folder).split(path.sep)
  for (let depth = 1; depth <= parts.length; depth++) {
    const expected = path.join(realRoot, ...parts.slice(0, depth))
    const real = await realpath(expected).catch(() => null)
    if (real === null || !samePath(real, expected)) return false
  }
  return true
}

// The page folder for the real file under the deepest root that allows it, with no link on the way.
// With wide set, under the managed root itself the folder stays the file's own (it holds whole orgs); under any other root it is wide.
// Without it the folder is always the file's own.
export interface WidePages {
  managedRoot?: string
}

export async function pageFolderFor(realFile: string, roots: readonly string[], wide?: WidePages): Promise<string | null> {
  const seen = new Set<string>()
  const managed = wide?.managedRoot === undefined ? null : await realpath(wide.managedRoot).catch(() => null)
  let best: { depth: number; folder: string } | null = null
  for (const root of roots) {
    if (root === "" || NOT_LOCAL.test(root) || !path.isAbsolute(root)) continue
    const key = process.platform === "win32" ? root.toLowerCase() : root
    if (seen.has(key)) continue
    seen.add(key)
    const realRoot = await realpath(root).catch(() => null)
    if (realRoot === null) continue
    const folder = pageFolderIn(realRoot, realFile, process.platform, wide !== undefined && (managed === null || !samePath(realRoot, managed)))
    if (folder === null || !(await noLinksBetween(realRoot, folder))) continue
    if (best === null || realRoot.length > best.depth) best = { depth: realRoot.length, folder }
  }
  return best === null ? null : best.folder
}

export type RootedFile = { ok: true; file: string; folder: string; bytes: number } | { ok: false; error: "not_found" | "not_allowed" }

// An existing file with the wanted extension (asked and real name) inside an allowed root, links followed; no size check.
export async function checkRootedFile(value: unknown, extension: RegExp, roots: readonly string[], kind?: PathKind, wide?: WidePages): Promise<RootedFile> {
  if (typeof value !== "string" || !isPlainLocal(value.trim()) || !extension.test(value.trim())) return { ok: false, error: "not_allowed" }
  const checked = await checkOpenPath(value, kind)
  if (!checked.ok) return { ok: false, error: checked.error === "not_found" ? "not_found" : "not_allowed" }
  if (checked.isDirectory) return { ok: false, error: "not_allowed" }
  const real = await realpath(checked.path).catch(() => null)
  if (real === null) return { ok: false, error: "not_found" }
  if (!isPlainLocal(real) || !extension.test(real)) return { ok: false, error: "not_allowed" }
  const info = await stat(real).catch(() => null)
  if (info === null) return { ok: false, error: "not_found" }
  if (!info.isFile()) return { ok: false, error: "not_allowed" }
  const folder = await pageFolderFor(real, roots, wide)
  if (folder === null) return { ok: false, error: "not_allowed" }
  return { ok: true, file: real, folder, bytes: info.size }
}

// Only an existing .html/.htm file inside an allowed root, links followed; see pageFolderIn for its folder.
export async function checkPreviewPath(value: unknown, roots: readonly string[], kind?: PathKind, wide?: WidePages): Promise<PreviewCheck> {
  const checked = await checkRootedFile(value, HTML_EXT, roots, kind, wide)
  if (!checked.ok) return checked
  if (checked.bytes > MAX_PREVIEW_BYTES) return { ok: false, error: "too_large", bytes: checked.bytes }
  return checked
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
    }
    return ENTITIES[name.toLowerCase()] ?? whole
  })
}

// The first <title>'s text, without tags or control characters, capped; null when there is none.
export function titleFromHtml(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html)
  if (!match) return null
  const text = decodeEntities(match[1].replace(/<[^>]*>/g, ""))
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (text === "") return null
  return text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1)}…` : text
}

export async function readTitle(file: string): Promise<string | null> {
  const handle = await open(file, "r").catch(() => null)
  if (handle === null) return null
  try {
    const buffer = Buffer.alloc(TITLE_SCAN_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, TITLE_SCAN_BYTES, 0)
    return titleFromHtml(buffer.subarray(0, bytesRead).toString("utf8"))
  } catch {
    return null
  } finally {
    await handle.close().catch(() => undefined)
  }
}
