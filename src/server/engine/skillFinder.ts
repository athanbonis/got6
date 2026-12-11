import { access, readdir } from "node:fs/promises"
import path from "node:path"

export interface SkillPlaces {
  // Folders that hold skills directly: <folder>/<name>/SKILL.md.
  direct: readonly string[]
  // Folders searched below, a few levels deep, for <name>/SKILL.md, as plugin installs nest it.
  nested: readonly string[]
}

// Where the skill was found: a direct folder, or the folders between a nested root and the skill folder.
export type FoundSkill = { kind: "direct" } | { kind: "nested"; between: string[] }

const SKILL_FILE = "SKILL.md"
const MAX_DEPTH = 7
// Enough for many installed plugins; a huge tree is not walked to the end.
const MAX_FOLDERS = 3000
const SKIPPED = new Set(["node_modules", ".git"])

const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/
const META = /^---\r?\n([\s\S]*?)\r?\n---/
const field = (block: string, key: string): string => {
  const raw = new RegExp(`^${key}:\\s*(.*)$`, "m").exec(block)?.[1] ?? ""
  return raw.trim().replace(/^["']|["']$/g, "").slice(0, 300)
}

// A SKILL.md's name and description from its front matter.
export function parseSkillMeta(text: string): { name: string; description: string } | null {
  const block = META.exec(text)?.[1]
  if (block === undefined) return null
  const name = field(block, "name")
  // The name becomes a /command sent to the agent: plain command names only.
  return SKILL_NAME.test(name) ? { name, description: field(block, "description") } : null
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}

async function subfolders(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory() && !SKIPPED.has(entry.name)).map((entry) => entry.name)
  } catch {
    return []
  }
}

// Read-only: lists folders and checks one file name; nothing is opened or read.
export async function findSkill(name: string, places: SkillPlaces): Promise<FoundSkill | null> {
  for (const dir of places.direct) {
    if (await exists(path.join(dir, name, SKILL_FILE))) return { kind: "direct" }
  }
  let visited = 0
  const queue = places.nested.map((dir) => ({ dir, between: new Array<string>() }))
  while (queue.length > 0 && visited < MAX_FOLDERS) {
    const next = queue.shift()
    if (next === undefined) break
    visited++
    for (const child of await subfolders(next.dir)) {
      const folder = path.join(next.dir, child)
      if (child === name && (await exists(path.join(folder, SKILL_FILE)))) return { kind: "nested", between: next.between }
      if (next.between.length + 1 < MAX_DEPTH) queue.push({ dir: folder, between: [...next.between, child] })
    }
  }
  return null
}

// An installed skill as the gate sees it: what its SKILL.md declares, and the text that runs it.
export interface InstalledSkill {
  name: string
  description: string
  command: string
}

const MAX_LISTED = 300

// Every SKILL.md below the places, bounded like findSkill: [folder name, folders between a nested root and it]. Read-only listing.
export async function listSkillFiles(places: SkillPlaces): Promise<{ file: string; folder: string; between: string[] | null }[]> {
  const out: { file: string; folder: string; between: string[] | null }[] = []
  for (const dir of places.direct) {
    for (const child of await subfolders(dir)) {
      if (out.length >= MAX_LISTED) return out
      const file = path.join(dir, child, SKILL_FILE)
      if (await exists(file)) out.push({ file, folder: child, between: null })
    }
  }
  let visited = 0
  const queue = places.nested.map((dir) => ({ dir, between: new Array<string>() }))
  while (queue.length > 0 && visited < MAX_FOLDERS && out.length < MAX_LISTED) {
    const next = queue.shift()
    if (next === undefined) break
    visited++
    for (const child of await subfolders(next.dir)) {
      const folder = path.join(next.dir, child)
      const file = path.join(folder, SKILL_FILE)
      if (await exists(file)) out.push({ file, folder: child, between: next.between })
      else if (next.between.length + 1 < MAX_DEPTH) queue.push({ dir: folder, between: [...next.between, child] })
    }
  }
  return out.slice(0, MAX_LISTED)
}
