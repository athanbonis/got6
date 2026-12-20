import { isRecord } from "../../../shared/guards.js"
import type { StateFile } from "./stateFiles.js"

// Pure: the text of a state file as it should be written. Only a top-level JSON object is touched.

export function versionOf(text: string | null): number | null {
  if (text === null) return null
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) && typeof parsed.version === "number" ? parsed.version : null
  } catch {
    return null
  }
}

function parseObject(text: string | null): Record<string, unknown> | null {
  if (text === null) return null
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

// next: the text a store wants to write. existing: what is on disk now (null when none).
// Adds `version` (never lowers one that is there) and keeps a top-level key found on disk that this build does not know.
export function stateText(info: StateFile, next: string, existing: string | null): string {
  if (info.where !== "field") return next
  const object = parseObject(next)
  if (object === null) return next
  const old = parseObject(existing)
  const known = new Set(info.known ?? [])
  const kept: Record<string, unknown> = {}
  if (old !== null) for (const [key, value] of Object.entries(old)) if (!known.has(key) && !(key in object)) kept[key] = value
  const oldVersion = typeof old?.version === "number" ? old.version : 0
  const own = typeof object.version === "number" ? object.version : 0
  const version = Math.max(info.version, oldVersion, own)
  if (own === version && Object.keys(kept).length === 0) return next
  const { version: _drop, ...rest } = object
  const indent = next.includes("\n  ") ? 2 : undefined
  return `${JSON.stringify({ version, ...rest, ...kept }, null, indent)}${next.endsWith("\n") ? "\n" : ""}`
}
