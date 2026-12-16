import { open, realpath, stat } from "node:fs/promises"
import { checkOpenPath, type PathKind } from "../shell/openPath.js"
import { hasStreamName, isBelow } from "./htmlPreview.js"

export type MdError = "not_found" | "not_allowed" | "too_large"
export type MdCheck =
  | { ok: true; file: string; bytes: number }
  | { ok: false; error: "not_found" | "not_allowed" }
  | { ok: false; error: "too_large"; bytes: number }

export const MAX_MD_BYTES = 1024 * 1024
const MD_EXT = /\.md$/i
// UNC, \\?\ and \\.\ device paths, and //server shares.
const NOT_LOCAL = /^(\\\\|\/\/)/

export function plainMdPath(value: unknown): value is string {
  if (typeof value !== "string") return false
  const trimmed = value.trim()
  return !NOT_LOCAL.test(trimmed) && !hasStreamName(trimmed) && MD_EXT.test(trimmed)
}

// True when the real file sits below the real folder of one of the roots.
export async function insideRoots(realFile: string, roots: readonly string[]): Promise<boolean> {
  for (const root of roots) {
    if (root === "" || NOT_LOCAL.test(root)) continue
    const realRoot = await realpath(root).catch(() => null)
    if (realRoot !== null && isBelow(realRoot, realFile)) return true
  }
  return false
}

// Only an existing .md file below an allowed root, links followed (the real path is what is checked).
export async function checkMdPath(value: unknown, roots: readonly string[], kind?: PathKind): Promise<MdCheck> {
  if (!plainMdPath(value)) return { ok: false, error: "not_allowed" }
  const checked = await checkOpenPath(value, kind)
  if (!checked.ok) return { ok: false, error: checked.error === "not_found" ? "not_found" : "not_allowed" }
  if (checked.isDirectory) return { ok: false, error: "not_allowed" }
  const real = await realpath(checked.path).catch(() => null)
  if (real === null) return { ok: false, error: "not_found" }
  if (NOT_LOCAL.test(real) || hasStreamName(real) || !MD_EXT.test(real)) return { ok: false, error: "not_allowed" }
  const info = await stat(real).catch(() => null)
  if (info === null) return { ok: false, error: "not_found" }
  if (!info.isFile()) return { ok: false, error: "not_allowed" }
  if (!(await insideRoots(real, roots))) return { ok: false, error: "not_allowed" }
  if (info.size > MAX_MD_BYTES) return { ok: false, error: "too_large", bytes: info.size }
  return { ok: true, file: real, bytes: info.size }
}

// The file's text; null when it can't be read or grew past the cap meanwhile.
export async function readMdText(file: string): Promise<string | null> {
  const handle = await open(file, "r").catch(() => null)
  if (handle === null) return null
  try {
    const buffer = Buffer.alloc(MAX_MD_BYTES + 1)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    return bytesRead > MAX_MD_BYTES ? null : buffer.subarray(0, bytesRead).toString("utf8")
  } catch {
    return null
  } finally {
    await handle.close().catch(() => undefined)
  }
}
