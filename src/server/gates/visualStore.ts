import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { isVisualEntry, type VisualEntry } from "../../shared/visualHold.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// The visual check's results per page (real path, with the file's modified time) and which agent was already asked to fix which page.
// In memory, saved to visual-check.json. The fix mark is saved before the request is typed, so it never goes out twice.

export interface VisualStore {
  get(file: string): VisualEntry | null
  put(file: string, entry: VisualEntry): Promise<void>
  // True the first time for this agent and page, saved at once; false after.
  claimFix(paneId: string, file: string): Promise<boolean>
  // Takes the mark off after a request that surely never went out.
  releaseFix(paneId: string, file: string): Promise<void>
}

interface Data {
  entries: Record<string, VisualEntry>
  order: string[]
  fixes: string[]
}

export const MAX_PAGES = 300
const MAX_FIXES = 600
const FILE = "visual-check.json"
const fixKey = (paneId: string, file: string): string => `${paneId}|${file}`

export function parseVisualData(raw: string | null): Data {
  const data: Data = { entries: {}, order: [], fixes: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw ?? "")
  } catch {
    return data
  }
  if (!isRecord(parsed)) return data
  if (isRecord(parsed.entries)) {
    for (const [file, value] of Object.entries(parsed.entries).slice(-MAX_PAGES)) {
      if (!isVisualEntry(value)) continue
      data.entries[file] = value
      data.order.push(file)
    }
  }
  if (Array.isArray(parsed.fixes)) data.fixes = parsed.fixes.filter((key): key is string => typeof key === "string").slice(-MAX_FIXES)
  return data
}

// dir null: kept in memory only.
export async function openVisualStore(dir: string | null): Promise<VisualStore> {
  const file = dir === null ? null : path.join(dir, FILE)
  const data = parseVisualData(file === null ? null : await readOptional(file).catch(() => null))
  let queue: Promise<void> = Promise.resolve()
  const save = (): Promise<void> => {
    if (file === null) return Promise.resolve()
    const text = JSON.stringify(data)
    queue = queue.then(() => writeAtomically(file, text)).catch(() => undefined)
    return queue
  }
  return {
    get: (page) => data.entries[page] ?? null,
    async put(page, entry) {
      if (data.entries[page] === undefined) data.order.push(page)
      else data.order = data.order.filter((old) => old !== page).concat(page)
      data.entries[page] = entry
      while (data.order.length > MAX_PAGES) {
        const old = data.order.shift()
        if (old !== undefined) delete data.entries[old]
      }
      await save()
    },
    async claimFix(paneId, page) {
      const key = fixKey(paneId, page)
      if (data.fixes.includes(key)) return false
      data.fixes.push(key)
      if (data.fixes.length > MAX_FIXES) data.fixes.shift()
      await save()
      return true
    },
    async releaseFix(paneId, page) {
      const key = fixKey(paneId, page)
      if (!data.fixes.includes(key)) return
      data.fixes = data.fixes.filter((old) => old !== key)
      await save()
    },
  }
}
