import { mkdir, rm } from "node:fs/promises"
import path from "node:path"

export type ProjectResult = { ok: true; path: string } | { ok: false }

const MAX_TRIES = 100
const FALLBACK = "project"
// Windows refuses these as folder names, with or without an extension.
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/

export function projectSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
  if (slug === "") return FALLBACK
  return RESERVED.test(slug) ? `${slug}-${FALLBACK}` : slug
}

export function candidateName(slug: string, attempt: number): string {
  return attempt === 1 ? slug : `${slug}-${attempt}`
}

function isExists(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST"
}

// Claims a new folder with a non-recursive mkdir, so an existing one is never reused.
export async function claimFolder(parent: string, slug: string): Promise<string | null> {
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    const folder = path.join(parent, candidateName(slug, attempt))
    try {
      await mkdir(folder)
      return folder
    } catch (error) {
      if (!isExists(error)) return null
    }
  }
  return null
}

// Only for a folder this module just made.
export async function removeProjectFolder(folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: true }).catch(() => undefined)
}
