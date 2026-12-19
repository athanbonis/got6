import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// A worktree Got6 asked an agent to create: its branch did not exist before the start.
export interface WorktreeRecord {
  paneId: string
  name: string
  // The folder the agent started in; git finds the worktree from there.
  repo: string
  branch: string
  // The branch checked out in repo at start, if any.
  base: string | null
  // Worktrees Got6 made in the space's extra repos, on the same branch.
  extras?: ExtraWorktree[]
  // Extra repos that got no worktree at start, and why; shown in the agent's details.
  skipped?: { repo: string; reason: string }[]
  // The branch existed before the start: cleanup may remove the worktree, never the branch.
  keepBranch?: boolean
  // The agent started in the main checkout and makes the worktree itself later; addDirs are the extra repos' main checkouts it was given.
  deferred?: { addDirs: string[] }
  // When the agent entered that worktree and Got6 set it up (epoch ms).
  enteredAt?: number
}

export interface ExtraWorktree {
  // The extra repo's folder as the space lists it; git finds the worktree from there.
  repo: string
  folder: string
  base: string | null
  // The branch already existed in that repo, so it is never deleted.
  reused?: boolean
}

export interface WorktreeRecords {
  // Pane ids are reused, so a record counts only while the name still matches.
  find(agent: { paneId: string; name: string }): WorktreeRecord | null
  // A new agent in the pane replaces any record there; null just clears it.
  started(paneId: string, record: WorktreeRecord | null): Promise<void>
  renamed(agent: { paneId: string; name: string }, oldName: string): Promise<void>
  forget(paneIds: readonly string[]): Promise<void>
  // Every record, for the startup sweep.
  all(): WorktreeRecord[]
}

export const MAX_WORKTREE_RECORDS = 500
const WORKTREES_FILE = "worktrees.json"

function isExtraWorktree(value: unknown): value is ExtraWorktree {
  return isRecord(value) && typeof value.repo === "string" && typeof value.folder === "string" && (value.base === null || typeof value.base === "string") && (value.reused === undefined || typeof value.reused === "boolean")
}

function isWorktreeRecord(value: unknown): value is WorktreeRecord {
  return (
    isRecord(value) &&
    typeof value.paneId === "string" &&
    typeof value.name === "string" &&
    typeof value.repo === "string" &&
    typeof value.branch === "string" &&
    (value.base === null || typeof value.base === "string") &&
    (value.extras === undefined || (Array.isArray(value.extras) && value.extras.every(isExtraWorktree))) &&
    (value.keepBranch === undefined || typeof value.keepBranch === "boolean") &&
    (value.deferred === undefined || (isRecord(value.deferred) && Array.isArray(value.deferred.addDirs) && value.deferred.addDirs.every((dir) => typeof dir === "string"))) &&
    (value.enteredAt === undefined || (typeof value.enteredAt === "number" && Number.isFinite(value.enteredAt))) &&
    (value.skipped === undefined || (Array.isArray(value.skipped) && value.skipped.every((entry) => isRecord(entry) && typeof entry.repo === "string" && typeof entry.reason === "string")))
  )
}

function parseRecords(raw: string | null): WorktreeRecord[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    return Array.isArray(parsed) ? parsed.filter(isWorktreeRecord).slice(-MAX_WORKTREE_RECORDS) : []
  } catch {
    return []
  }
}

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

export function createMemoryWorktreeRecords(persist: (text: string) => Promise<void> = async () => undefined, initial: WorktreeRecord[] = []): WorktreeRecords {
  let records = initial
  let queue: Promise<unknown> = Promise.resolve()
  const update = (change: (current: WorktreeRecord[]) => WorktreeRecord[]): Promise<void> => {
    const write = async (): Promise<void> => {
      const next = change(records)
      await persist(JSON.stringify(next))
      records = next
    }
    const next = queue.then(write)
    queue = next.catch(() => undefined)
    return next
  }
  return {
    find: (agent) => records.find((record) => record.paneId === agent.paneId && sameName(record.name, agent.name)) ?? null,
    started: (paneId, record) =>
      update((current) => {
        const others = current.filter((entry) => entry.paneId !== paneId)
        return record === null ? others : [...others, record].slice(-MAX_WORKTREE_RECORDS)
      }),
    renamed: (agent, oldName) =>
      update((current) => current.map((record) => (record.paneId === agent.paneId && sameName(record.name, oldName) ? { ...record, name: agent.name } : record))),
    forget: (paneIds) => update((current) => current.filter((record) => !paneIds.includes(record.paneId))),
    all: () => [...records],
  }
}

export async function openWorktreeRecords(dir: string): Promise<WorktreeRecords> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, WORKTREES_FILE)
  return createMemoryWorktreeRecords((text) => writeAtomically(file, text), parseRecords(await readOptional(file)))
}
