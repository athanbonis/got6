import { readdir, realpath, stat } from "node:fs/promises"
import path from "node:path"
import { normaliseFolder } from "../core/folders.js"
import { checkOpenPath, type PathKind } from "../shell/openPath.js"
import { checkRootedFile, isBelow, isDotName, isPlainLocal, noLinksBetween, pageFolderIn, samePath, type WidePages } from "./htmlPreview.js"
import { hideOutside, realWhereItWouldBe, type Allows } from "./missingPath.js"

// A video, and a folder's listing, for a phone: what a reply's path names when it is not a page, a note or a picture.

export const VIDEO_EXT = /\.(mp4|m4v|webm)$/i
export type ArtifactError = "not_found" | "not_allowed"
export type EntryKind = "folder" | "page" | "md" | "image" | "video"
export interface FolderEntry {
  name: string
  kind: EntryKind
  // The real absolute path, which the other viewers check again.
  path: string
  bytes: number
}
const MAX_ENTRIES = 300
const KINDS: readonly [RegExp, EntryKind][] = [
  [/\.html?$/i, "page"],
  [/\.md$/i, "md"],
  [/\.(png|jpe?g|gif|webp)$/i, "image"],
  [VIDEO_EXT, "video"],
]

export function entryKindOf(name: string): EntryKind | null {
  return KINDS.find(([pattern]) => pattern.test(name))?.[1] ?? null
}

const videoAllowed: Allows = async (real, roots) => {
  if (!isPlainLocal(real) || !VIDEO_EXT.test(real)) return false
  for (const root of roots) {
    if (!path.isAbsolute(root)) continue
    const realRoot = await realpath(root).catch(() => null)
    if (realRoot !== null && pageFolderIn(realRoot, real) !== null) return true
  }
  return false
}

// An existing mp4, m4v or webm in an allowed folder, links followed; its folder is the one a preview token opens.
export async function checkVideoPath(value: unknown, roots: readonly string[], kind?: PathKind, wide?: WidePages) {
  return hideOutside(await checkRootedFile(value, VIDEO_EXT, roots, kind, wide), value, roots, videoAllowed)
}

// The real folder at or below a root, with no dot name and no link from the root down; the same answer for a path outside.
async function folderAt(real: string, roots: readonly string[]): Promise<boolean> {
  for (const root of roots) {
    if (!path.isAbsolute(root) || !isPlainLocal(root)) continue
    const realRoot = await realpath(root).catch(() => null)
    if (realRoot === null) continue
    if (!samePath(realRoot, real) && !isBelow(realRoot, real)) continue
    if (path.relative(realRoot, real).split(path.sep).some(isDotName)) continue
    if (await noLinksBetween(realRoot, real)) return true
  }
  return false
}

export async function checkFolderPath(value: unknown, roots: readonly string[], kind?: PathKind): Promise<{ ok: true; folder: string } | { ok: false; error: ArtifactError }> {
  if (typeof value !== "string" || !isPlainLocal(value.trim())) return { ok: false, error: "not_allowed" }
  const checked = await checkOpenPath(value, kind)
  if (!checked.ok) {
    // Missing: told only where an existing folder would have been allowed.
    const target = checked.error === "not_found" ? normaliseFolder(value) : null
    const would = target === null ? null : await realWhereItWouldBe(target)
    return would !== null && (await folderAt(would, roots)) ? { ok: false, error: "not_found" } : { ok: false, error: "not_allowed" }
  }
  if (!checked.isDirectory) return { ok: false, error: "not_allowed" }
  const real = await realpath(checked.path).catch(() => null)
  if (real === null || !isPlainLocal(real) || !(await folderAt(real, roots))) return { ok: false, error: "not_allowed" }
  return { ok: true, folder: real }
}

// What is in the folder that a phone can open. Dot names and links are left out.
export async function listFolder(folder: string): Promise<{ entries: FolderEntry[]; more: boolean }> {
  const found = await readdir(folder, { withFileTypes: true }).catch(() => [])
  const entries: FolderEntry[] = []
  for (const item of found) {
    if (isDotName(item.name) || item.isSymbolicLink()) continue
    const kind = item.isDirectory() ? "folder" : item.isFile() ? entryKindOf(item.name) : null
    if (kind === null) continue
    const full = path.join(folder, item.name)
    const bytes = kind === "folder" ? 0 : ((await stat(full).catch(() => null))?.size ?? 0)
    entries.push({ name: item.name, kind, path: full, bytes })
  }
  entries.sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || a.name.localeCompare(b.name, "en", { numeric: true }))
  return { entries: entries.slice(0, MAX_ENTRIES), more: entries.length > MAX_ENTRIES }
}
