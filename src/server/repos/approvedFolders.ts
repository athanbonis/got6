import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// Folders outside the managed root the owner approved for a space, by real path. approved-folders.json in the data folder.
// An exact match only, never "inside". Agent-neutral.

export const APPROVED_FOLDERS_FILE = "approved-folders.json"
export const MAX_APPROVED_FOLDERS = 500

export interface ApprovedFolder {
  realPath: string
  approvedAt: string
}

export type AddFolderResult = "done" | "already" | "full"

export interface ApprovedFolders {
  list(): ApprovedFolder[]
  has(realPath: string): boolean
  add(realPath: string): Promise<AddFolderResult>
}

export function parseApprovedFolders(raw: string | null): ApprovedFolder[] {
  try {
    const value: unknown = JSON.parse(raw ?? "")
    if (!isRecord(value) || !Array.isArray(value.folders)) return []
    const seen = new Set<string>()
    const kept: ApprovedFolder[] = []
    for (const item of value.folders) {
      if (!isRecord(item) || typeof item.realPath !== "string" || !path.isAbsolute(item.realPath) || seen.has(item.realPath)) continue
      if (kept.length >= MAX_APPROVED_FOLDERS) break
      seen.add(item.realPath)
      kept.push({ realPath: item.realPath, approvedAt: typeof item.approvedAt === "string" ? item.approvedAt : "" })
    }
    return kept
  } catch {
    return []
  }
}

// A store that keeps its list in memory only, for tests and for a build without a data folder.
export function createMemoryApprovedFolders(initial: readonly ApprovedFolder[] = [], now: () => Date = () => new Date()): ApprovedFolders {
  let state = [...initial]
  return {
    list: () => [...state],
    has: (realPath) => state.some((entry) => entry.realPath === realPath),
    async add(realPath) {
      if (state.some((entry) => entry.realPath === realPath)) return "already"
      if (state.length >= MAX_APPROVED_FOLDERS) return "full"
      state = [...state, { realPath, approvedAt: now().toISOString() }]
      return "done"
    },
  }
}

export async function openApprovedFolders(dir: string, now: () => Date = () => new Date()): Promise<ApprovedFolders> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, APPROVED_FOLDERS_FILE)
  let state = parseApprovedFolders(await readOptional(file))
  let queue: Promise<unknown> = Promise.resolve()

  // One write at a time; the list changes only once its write is done, so a failed write changes nothing.
  return {
    list: () => [...state],
    has: (realPath) => state.some((entry) => entry.realPath === realPath),
    add(realPath) {
      const run = queue.then(async (): Promise<AddFolderResult> => {
        if (state.some((entry) => entry.realPath === realPath)) return "already"
        if (state.length >= MAX_APPROVED_FOLDERS) return "full"
        const next = [...state, { realPath, approvedAt: now().toISOString() }]
        await writeAtomically(file, JSON.stringify({ folders: next }))
        state = next
        return "done"
      })
      queue = run.catch(() => undefined)
      return run
    },
  }
}
