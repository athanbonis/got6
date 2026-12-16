import { readlink, realpath } from "node:fs/promises"
import path from "node:path"
import { normaliseFolder } from "../core/folders.js"
import { pageFolderIn, plainPreviewPath } from "./htmlPreview.js"
import { insideRoots, plainMdPath } from "./mdPreview.js"

// The same limit Linux has for one path.
const MAX_LINKS = 40
const LINK_PARTS = process.platform === "win32" ? /[\\/]/ : "/"

// The real path a file has, or would have if it existed: links are followed, also ones that lead to nothing. Null if it can't be told.
export async function realWhereItWouldBe(target: string, links = { left: MAX_LINKS }): Promise<string | null> {
  const real = await realpath(target).catch(() => null)
  if (real !== null) return real
  const parent = path.dirname(target)
  if (parent === target) return null
  const realParent = await realWhereItWouldBe(parent, links)
  if (realParent === null) return null
  const link = await readlink(target).catch(() => null)
  if (link === null) return path.join(realParent, path.basename(target))
  if (links.left-- <= 0) return null
  // Part by part, so a ".." after a linked folder leaves that folder's real place.
  const linkRoot = path.isAbsolute(link) ? path.parse(link).root : ""
  let here: string | null = linkRoot === "" ? realParent : linkRoot
  for (const part of link.slice(linkRoot.length).split(LINK_PARTS)) {
    if (part === "" || part === ".") continue
    here = part === ".." ? path.dirname(here) : await realWhereItWouldBe(path.join(here, part), links)
    if (here === null) return null
  }
  return here
}

export type Allows = (real: string, roots: readonly string[]) => Promise<boolean>

export const htmlAllowed: Allows = async (real, roots) => {
  if (!plainPreviewPath(real)) return false
  for (const root of roots) {
    if (!path.isAbsolute(root)) continue
    const realRoot = await realpath(root).catch(() => null)
    if (realRoot !== null && pageFolderIn(realRoot, real) !== null) return true
  }
  return false
}

export const mdAllowed: Allows = async (real, roots) => plainMdPath(real) && (await insideRoots(real, roots))

// "not_found" stays only where an existing file would have been allowed; elsewhere it becomes "not_allowed",
// so no answer tells whether a file outside the allowed folders exists.
export async function hideOutside<T extends { ok: true } | { ok: false; error: string }>(
  checked: T,
  value: unknown,
  roots: readonly string[],
  allows: Allows,
): Promise<T | { ok: false; error: "not_allowed" }> {
  if (checked.ok || checked.error !== "not_found") return checked
  const target = normaliseFolder(value)
  const real = target === null ? null : await realWhereItWouldBe(target)
  return real !== null && (await allows(real, roots)) ? checked : { ok: false, error: "not_allowed" }
}
