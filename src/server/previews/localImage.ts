import { constants } from "node:fs"
import { open, realpath, stat } from "node:fs/promises"
import path from "node:path"
import { IMAGE_MIME, MAX_IMAGE_BYTES, type ImageKind } from "../../shared/imageId.js"
import { sniffImage } from "../core/imageType.js"
import { normaliseFolder } from "../core/folders.js"
import type { PathKind } from "../shell/openPath.js"
import { checkRootedFile, isDotName, isPlainLocal, pageFolderFor, samePath } from "./htmlPreview.js"

export type LocalImageError = "not_found" | "not_allowed" | "too_large" | "not_image"
export type LocalImageResult = { ok: true; bytes: Buffer; mime: string } | { ok: false; error: LocalImageError; size?: number }

// Raster types only, never svg.
const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i

function hasDotName(folder: string, file: string): boolean {
  return path.relative(folder, file).split(path.sep).some(isDotName)
}

// The file's own real path if it exists, else its deepest existing folder's real path with the rest joined on; null if none.
async function realWhereItWouldBe(target: string): Promise<string | null> {
  const rest: string[] = []
  let here = target
  for (;;) {
    const real = await realpath(here).catch(() => null)
    if (real !== null) return path.join(real, ...rest)
    const parent = path.dirname(here)
    if (samePath(parent, here)) return null
    rest.unshift(path.basename(here))
    here = parent
  }
}

// A missing file says "not found" only where an existing one would have been allowed, so no answer tells whether a file
// outside the allowed folders exists.
async function missingAnswer(value: unknown, roots: readonly string[]): Promise<"not_found" | "not_allowed"> {
  if (typeof value !== "string") return "not_allowed"
  const target = normaliseFolder(value.trim())
  if (target === null || !isPlainLocal(target)) return "not_allowed"
  const real = await realWhereItWouldBe(target)
  if (real === null || !IMAGE_EXT.test(real)) return "not_allowed"
  const folder = await pageFolderFor(real, roots)
  return folder === null || hasDotName(folder, real) ? "not_allowed" : "not_found"
}

export type CheckedImage = { file: string; folder: string; bytes: number }

// An existing png, jpg, webp or gif in an allowed folder, links followed. Dot names are refused all the way down, also below
// a .superpowers/design folder, where the HTML preview does not look at names.
export async function checkLocalImagePath(
  value: unknown,
  roots: readonly string[],
  kind?: PathKind,
): Promise<{ ok: true; image: CheckedImage } | { ok: false; error: "not_found" | "not_allowed" | "too_large"; size?: number }> {
  const checked = await checkRootedFile(value, IMAGE_EXT, roots, kind)
  if (!checked.ok) return { ok: false, error: checked.error === "not_found" ? await missingAnswer(value, roots) : checked.error }
  if (hasDotName(checked.folder, checked.file)) return { ok: false, error: "not_allowed" }
  if (checked.bytes > MAX_IMAGE_BYTES) return { ok: false, error: "too_large", size: checked.bytes }
  return { ok: true, image: { file: checked.file, folder: checked.folder, bytes: checked.bytes } }
}

type Ids = { dev: bigint; ino: bigint }

// A file id of 0 means the system gives none (some Windows setups); then only the path is compared.
function sameFile(a: Ids, b: Ids): boolean {
  return a.ino === 0n || b.ino === 0n || (a.dev === b.dev && a.ino === b.ino)
}

// Opens the checked file once, checks that handle, and reads no more than its checked size.
export async function readLocalImage(image: CheckedImage): Promise<LocalImageResult> {
  // O_NONBLOCK so a file swapped for a pipe cannot hold the request; it does nothing for regular files.
  const handle = await open(image.file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)).catch(() => null)
  if (handle === null) return { ok: false, error: "not_found" }
  try {
    const info = await handle.stat({ bigint: true })
    if (!info.isFile()) return { ok: false, error: "not_allowed" }
    if (info.size > BigInt(MAX_IMAGE_BYTES)) return { ok: false, error: "too_large", size: Number(info.size) }
    // The path must still lead to this file: no swap for a link between the check and the open.
    const again = await realpath(image.file).catch(() => null)
    const now = await stat(image.file, { bigint: true }).catch(() => null)
    if (again === null || now === null || !samePath(again, image.file) || !sameFile(info, now)) return { ok: false, error: "not_allowed" }
    // Only the size just checked: a file that grows meanwhile is cut there.
    const buffer = Buffer.alloc(Number(info.size))
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    const bytes = buffer.subarray(0, length)
    const sniffed: ImageKind | null = sniffImage(bytes)
    if (sniffed === null) return { ok: false, error: "not_image" }
    return { ok: true, bytes, mime: IMAGE_MIME[sniffed] }
  } catch {
    return { ok: false, error: "not_found" }
  } finally {
    await handle.close().catch(() => undefined)
  }
}
