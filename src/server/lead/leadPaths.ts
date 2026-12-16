import { constants } from "node:fs"
import { lstat, open, realpath } from "node:fs/promises"
import path from "node:path"
import { isBelow, isDotName, isPlainLocal } from "../previews/htmlPreview.js"
import { hideOutside, type Allows } from "../previews/missingPath.js"
import { checkOpenPath } from "../shell/openPath.js"

// The path rules of a held lead's file tools (read_file, list_files, search_files) and run_command's folder: inside an
// approved folder, judged on the real path, with no dotfile or dot folder anywhere below that folder.

// The real file is below a real root, and no part of the way from it is a dot name.
// orSame: the root itself counts too (a folder to start in; a file is always below one).
async function inRoots(real: string, roots: readonly string[], orSame: boolean): Promise<boolean> {
  for (const root of roots) {
    if (!path.isAbsolute(root)) continue
    const realRoot = await realpath(root).catch(() => null)
    if (realRoot === null || !(isBelow(realRoot, real) || (orSame && realRoot === real))) continue
    if (!path.relative(realRoot, real).split(path.sep).some(isDotName)) return true
  }
  return false
}

// A real folder a held lead may use: an approved folder itself or below one, no dot folder on the way.
export const folderAllowed: Allows = async (real, roots) => isPlainLocal(real) && (await inRoots(real, roots, true))

const fileAllowed: Allows = async (real, roots) => isPlainLocal(real) && (await inRoots(real, roots, false))

export type LeadPath = { ok: true; real: string; isDirectory: boolean } | { ok: false; error: "not_allowed" | "not_found" }

async function checked(value: unknown, roots: readonly string[], allows: Allows): Promise<LeadPath> {
  if (typeof value !== "string" || !isPlainLocal(value.trim())) return { ok: false, error: "not_allowed" }
  const found = await checkOpenPath(value)
  if (!found.ok) return { ok: false, error: found.error === "not_found" ? "not_found" : "not_allowed" }
  const real = await realpath(found.path).catch(() => null)
  if (real === null) return { ok: false, error: "not_found" }
  return (await allows(real, roots)) ? { ok: true, real, isDirectory: found.isDirectory } : { ok: false, error: "not_allowed" }
}

// The real path behind what the lead typed. "not_found" only where an existing path would have been allowed.
export async function leadPath(value: unknown, roots: readonly string[], want: "file" | "folder"): Promise<LeadPath> {
  const allows = want === "file" ? fileAllowed : folderAllowed
  return hideOutside(await checked(value, roots, allows), value, roots, allows)
}

// The path still is the real one: no part of it was swapped for a link.
export async function stillReal(real: string): Promise<boolean> {
  return (await realpath(real).catch(() => null)) === real
}

export type PlainRead = { ok: true; text: string } | { ok: false; error: "not_allowed" | "not_found" | "too_large" }

// A text file at an already checked real path. No link at the last step or, looked at again once it is open, on the way;
// the opened file is the one that was checked; a pipe never blocks; binary (a NUL byte) is refused.
export async function readPlainFile(real: string, maxBytes: number): Promise<PlainRead> {
  const info = await lstat(real).catch(() => null)
  if (info === null) return { ok: false, error: "not_found" }
  if (!info.isFile()) return { ok: false, error: "not_allowed" }
  if (info.size > maxBytes) return { ok: false, error: "too_large" }
  // The last two flags do not exist on Windows, where they count as 0.
  const handle = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null)
  if (handle === null) return { ok: false, error: "not_found" }
  try {
    const opened = await handle.stat()
    if (!opened.isFile() || opened.ino !== info.ino || opened.dev !== info.dev || !(await stillReal(real))) return { ok: false, error: "not_allowed" }
    if (opened.size > maxBytes) return { ok: false, error: "too_large" }
    const bytes = await handle.readFile()
    if (bytes.length > maxBytes) return { ok: false, error: "too_large" }
    if (bytes.includes(0)) return { ok: false, error: "not_allowed" }
    return { ok: true, text: bytes.toString("utf8") }
  } finally {
    await handle.close().catch(() => undefined)
  }
}
