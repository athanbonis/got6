import { readdir, stat, unlink } from "node:fs/promises"
import path from "node:path"
import { STATE_FOLDERS } from "./stateFiles.js"

// Left-over copies in the data folder: a write that stopped half way (`*.tmp`) and the copy kept when providers.json changed
// shape (`providers.json.before-list-*`; the upgrade backup covers that now). Only these two patterns, only in the data folder
// and its state folders, only when old enough not to be a write that is still going.

export const TMP_MAX_AGE_MS = 60 * 60_000
export const BEFORE_LIST_MAX_AGE_MS = 7 * 24 * 60 * 60_000

export function strayAgeLimit(name: string): number | null {
  if (name.endsWith(".tmp")) return TMP_MAX_AGE_MS
  if (name.startsWith("providers.json.before-list-")) return BEFORE_LIST_MAX_AGE_MS
  return null
}

// The names removed, as paths relative to the data folder.
export async function cleanStrays(dir: string, now: number = Date.now()): Promise<string[]> {
  const removed: string[] = []
  for (const sub of ["", ...STATE_FOLDERS]) {
    const folder = path.join(dir, sub)
    const names = await readdir(folder).catch(() => [])
    for (const name of names) {
      const limit = strayAgeLimit(name)
      if (limit === null) continue
      const file = path.join(folder, name)
      const info = await stat(file).catch(() => null)
      if (info === null || !info.isFile() || now - info.mtimeMs < limit) continue
      if (await unlink(file).then(() => true, () => false)) removed.push(path.join(sub, name))
    }
  }
  return removed
}
