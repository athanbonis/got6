import { MAX_BRANCH } from "./branchName.js"

// Shared repos: each space has a short branch prefix, so spaces never collide on branch names in one clone.
// Branch = <prefix>/<type>/<short-name>; the whole stays within MAX_BRANCH.

export const MAX_PREFIX = 12
const PREFIX = /^[a-z0-9][a-z0-9-]{0,11}$/

export type PrefixCheck = { ok: true; prefix: string } | { ok: false; error: "bad_prefix" | "prefix_taken" }

function trimDashes(text: string): string {
  return text.replace(/^-+|-+$/g, "")
}

// The space name as a prefix: lowercase a-z0-9 and dashes, at most MAX_PREFIX characters.
export function slugPrefix(label: string): string {
  const slug = trimDashes(label.toLowerCase().replace(/[^a-z0-9]+/g, "-"))
  return trimDashes(slug.slice(0, MAX_PREFIX)) || "space"
}

// Itself, or with -2, -3 when another space has it; cut so the whole stays within the cap.
export function uniquePrefix(base: string, taken: readonly string[]): string {
  const used = new Set(taken)
  if (!used.has(base)) return base
  for (let n = 2; ; n++) {
    const suffix = `-${n}`
    const candidate = `${trimDashes(base.slice(0, MAX_PREFIX - suffix.length))}${suffix}`
    if (!used.has(candidate)) return candidate
  }
}

// What the owner typed, as a prefix; taken: the other spaces' prefixes.
export function checkPrefix(raw: string, taken: readonly string[]): PrefixCheck {
  const prefix = raw.trim().toLowerCase()
  if (!PREFIX.test(prefix) || prefix.endsWith("-")) return { ok: false, error: "bad_prefix" }
  return taken.includes(prefix) ? { ok: false, error: "prefix_taken" } : { ok: true, prefix }
}

// git cannot have both "billing" and "billing/x": when a branch named exactly the prefix exists, join with a dash.
export function prefixedBranch(prefix: string, branch: string, existing: readonly string[]): { ok: true; branch: string } | { ok: false; error: "too_long" } {
  const joined = existing.includes(prefix) ? `${prefix}-${branch}` : `${prefix}/${branch}`
  return joined.length > MAX_BRANCH ? { ok: false, error: "too_long" } : { ok: true, branch: joined }
}

export function prefixedFolderName(prefix: string, agent: string): string {
  return `${prefix}-${agent}`
}
