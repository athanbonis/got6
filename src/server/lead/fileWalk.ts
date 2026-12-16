import type { Dir } from "node:fs"
import { opendir } from "node:fs/promises"
import path from "node:path"
import { setImmediate as nextTurn } from "node:timers/promises"
import { isDotName } from "../previews/htmlPreview.js"
import { stillReal } from "./leadPaths.js"

// Walks an approved real folder for list_files and search_files: nearest levels first, one disk step at a time, so the
// server goes on meanwhile. Hidden names are left out, links are named but never followed, heavy folders are not entered.

export const HEAVY_FOLDERS: readonly string[] = ["node_modules", "bower_components", "site-packages", "__pycache__", "venv"]
const HEAVY = new Set(HEAVY_FOLDERS)

export interface WalkEntry {
  path: string
  // The names from the start folder down to this one.
  parts: readonly string[]
  kind: "file" | "folder" | "link" | "other"
}

export interface WalkOptions {
  // False: only what is directly in the folder.
  deep: boolean
  maxEntries: number
  maxDepth: number
  signal: AbortSignal
}

// A folder's entries are in memory once read: after this many the server gets a turn.
const TURN_EVERY = 500

// What the walk left out, for the answer.
export interface WalkNotes {
  entries: number
  unreadable: number
  cutEntries: boolean
  cutDepth: boolean
}

const byName = (a: WalkEntry, b: WalkEntry): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)

// One folder's entries, or null when it can't be read or is no longer the real folder that was checked.
async function entriesOf(folder: string, parts: readonly string[], options: WalkOptions, notes: WalkNotes): Promise<WalkEntry[] | null> {
  let dir: Dir
  try {
    dir = await opendir(folder)
  } catch {
    return null
  }
  const entries: WalkEntry[] = []
  try {
    // Reading to the end, a break and an error all close the folder.
    for await (const entry of dir) {
      if (options.signal.aborted) return null
      if (notes.entries >= options.maxEntries) {
        notes.cutEntries = true
        break
      }
      notes.entries++
      if (isDotName(entry.name)) continue
      // A junction is a link here too.
      const kind = entry.isSymbolicLink() ? "link" : entry.isDirectory() ? "folder" : entry.isFile() ? "file" : "other"
      entries.push({ path: path.join(folder, entry.name), parts: [...parts, entry.name], kind })
    }
  } catch {
    return null
  }
  // Looked at after reading: a folder swapped for a link gives none of its names away.
  return (await stillReal(folder)) ? entries.sort(byName) : null
}

export async function* walkFolder(start: string, options: WalkOptions, notes: WalkNotes): AsyncGenerator<WalkEntry> {
  const queue: { folder: string; parts: readonly string[] }[] = [{ folder: start, parts: [] }]
  for (let next = 0; next < queue.length; next++) {
    if (options.signal.aborted || notes.cutEntries) return
    const { folder, parts } = queue[next]
    const entries = await entriesOf(folder, parts, options, notes)
    if (options.signal.aborted) return
    if (entries === null) {
      notes.unreadable++
      continue
    }
    for (const [index, entry] of entries.entries()) {
      if (index > 0 && index % TURN_EVERY === 0) {
        await nextTurn()
        if (options.signal.aborted) return
      }
      yield entry
      if (!options.deep || entry.kind !== "folder" || HEAVY.has(path.basename(entry.path).toLowerCase())) continue
      if (entry.parts.length >= options.maxDepth) notes.cutDepth = true
      else queue.push({ folder: entry.path, parts: entry.parts })
    }
  }
}
