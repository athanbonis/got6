import { readdir } from "node:fs/promises"
import path from "node:path"
import type { FoundFolder } from "../../shared/accounts.js"
import { checkAccountFolder } from "./accountFolder.js"

// Multiple accounts (beta): existing login folders in the home folder, found by NAME only (".claude-smt"). Only the
// home folder's own list of entries is read; nothing inside any entry is opened, listed or read. Folders already added,
// the kind's default folder and Got6's own folders are left out.

export interface HomeEntry {
  name: string
  // A folder by its list entry (not followed; a link is left out).
  folder: boolean
}

export const MAX_FOUND = 20

// The home folder's entries by name: one readdir of the home folder itself.
export async function listHomeEntries(home: string): Promise<HomeEntry[]> {
  try {
    return (await readdir(home, { withFileTypes: true })).map((entry) => ({ name: entry.name, folder: entry.isDirectory() }))
  } catch {
    return []
  }
}

export interface FoundRules {
  platform: NodeJS.Platform
  homedir: string
  defaultFolder: string | null
  dataDir: string
  // Folders the kind's accounts already use (live and removed).
  taken: readonly string[]
  // The account name a name suggests, else null (the kind's adapter).
  labelOf: (name: string) => string | null
}

export function pickFoundFolders(entries: readonly HomeEntry[], rules: FoundRules): FoundFolder[] {
  const p = rules.platform === "win32" ? path.win32 : path.posix
  const found: FoundFolder[] = []
  for (const entry of entries) {
    if (!entry.folder) continue
    const label = rules.labelOf(entry.name)
    if (label === null) continue
    const checked = checkAccountFolder(p.join(rules.homedir, entry.name), { platform: rules.platform, homedir: rules.homedir, defaultFolder: rules.defaultFolder, dataDir: rules.dataDir, taken: rules.taken })
    if ("error" in checked) continue
    found.push({ name: entry.name, folder: checked.folder, label })
    if (found.length >= MAX_FOUND) break
  }
  return found.sort((a, b) => a.name.localeCompare(b.name))
}
