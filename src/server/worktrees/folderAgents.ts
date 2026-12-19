import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import { movedPath, type Move } from "../core/pathRewrite.js"
import type { WorktreeRecord } from "./worktreeRecords.js"

// Spaces as folders: agents that start in a plain space folder, and the worktrees Got6 made for them on request, one per repo.

export interface FolderWorktree {
  repoId: string
  // The repo's main checkout, where git finds the worktree.
  repo: string
  folder: string
  branch: string
  // The branch checked out in the main checkout when the worktree was made.
  base: string | null
}

export interface FolderAgentRecord {
  paneId: string
  name: string
  workspaceId: string
  // The space folder it started in.
  folder: string
  worktrees: FolderWorktree[]
}

export interface FolderAgents {
  // The pane's latest start: starting in a pane replaces its record, and the engine never reuses a pane id, so a record lost
  // in a rename still guards the agent.
  find(agent: { paneId: string; name: string }): FolderAgentRecord | null
  // The pane's record whatever its name: for a run that starts before the poll lists its agent.
  ofPane(paneId: string): FolderAgentRecord | null
  // A new agent in the pane replaces any record there; null just clears it.
  started(paneId: string, record: FolderAgentRecord | null): Promise<void>
  // Adds a worktree to the agent's record, one per repo; false when there is no record or the repo has one already.
  addWorktree(agent: { paneId: string; name: string }, worktree: FolderWorktree): Promise<boolean>
  renamed(agent: { paneId: string; name: string }, oldName: string): Promise<void>
  forget(paneIds: readonly string[]): Promise<void>
  // Every record, for the startup sweep.
  all(): FolderAgentRecord[]
  // A duplicate clone merged into the kept one: worktrees of repo `fromId` now belong to `toId`; those whose folder moved
  // (one of `moves`) point at the new folder and clone `toPath`, the rest keep their old folder.
  moved(fromId: string, toId: string, toPath: string, moves: readonly Move[], win: boolean): Promise<void>
}

export const MAX_FOLDER_AGENTS = 500
const FILE = "folder-agents.json"

function isFolderWorktree(value: unknown): value is FolderWorktree {
  return isRecord(value) && typeof value.repoId === "string" && typeof value.repo === "string" && typeof value.folder === "string" && typeof value.branch === "string" && (value.base === null || typeof value.base === "string")
}

function isFolderAgent(value: unknown): value is FolderAgentRecord {
  return isRecord(value) && typeof value.paneId === "string" && typeof value.name === "string" && typeof value.workspaceId === "string" && typeof value.folder === "string" && Array.isArray(value.worktrees) && value.worktrees.every(isFolderWorktree)
}

function parse(raw: string | null): FolderAgentRecord[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    return Array.isArray(parsed) ? parsed.filter(isFolderAgent).slice(-MAX_FOLDER_AGENTS) : []
  } catch {
    return []
  }
}

const matches = (record: FolderAgentRecord, agent: { paneId: string }): boolean => record.paneId === agent.paneId
const copy = (record: FolderAgentRecord | undefined): FolderAgentRecord | null => (record === undefined ? null : { ...record, worktrees: record.worktrees.map((worktree) => ({ ...worktree })) })

export function createMemoryFolderAgents(persist: (text: string) => Promise<void> = async () => undefined, initial: FolderAgentRecord[] = []): FolderAgents {
  let records = initial
  let queue: Promise<unknown> = Promise.resolve()
  const update = (change: (current: FolderAgentRecord[]) => FolderAgentRecord[] | null): Promise<boolean> => {
    const write = async (): Promise<boolean> => {
      const next = change(records)
      if (next === null) return false
      await persist(JSON.stringify(next))
      records = next
      return true
    }
    const next = queue.then(write)
    queue = next.catch(() => undefined)
    return next
  }
  return {
    find: (agent) => copy(records.find((record) => matches(record, agent))),
    all: () => records.map((record) => copy(record) as FolderAgentRecord),
    ofPane: (paneId) => copy(records.find((record) => record.paneId === paneId)),
    started: async (paneId, record) => {
      await update((current) => {
        const others = current.filter((entry) => entry.paneId !== paneId)
        return record === null ? others : [...others, record].slice(-MAX_FOLDER_AGENTS)
      })
    },
    addWorktree: (agent, worktree) =>
      update((current) => {
        const found = current.find((record) => matches(record, agent))
        if (found === undefined || found.worktrees.some((made) => made.repoId === worktree.repoId)) return null
        return current.map((record) => (record === found ? { ...record, worktrees: [...record.worktrees, worktree] } : record))
      }),
    renamed: async (agent) => {
      await update((current) => current.map((record) => (matches(record, agent) ? { ...record, name: agent.name } : record)))
    },
    forget: async (paneIds) => {
      await update((current) => current.filter((record) => !paneIds.includes(record.paneId)))
    },
    moved: async (fromId, toId, toPath, moves, win) => {
      await update((current) => {
        if (!current.some((record) => record.worktrees.some((made) => made.repoId === fromId))) return null
        return current.map((record) => ({
          ...record,
          worktrees: record.worktrees.map((made) => {
            if (made.repoId !== fromId) return made
            const folder = movedPath(made.folder, moves, win)
            // One per repo per agent: an agent already holding a worktree in the kept clone keeps both as they are.
            const clash = record.worktrees.some((other) => other !== made && other.repoId === toId)
            if (clash) return made
            return folder === null ? { ...made, repoId: toId } : { ...made, repoId: toId, repo: toPath, folder }
          }),
        }))
      })
    },
  }
}

export async function openFolderAgents(dir: string): Promise<FolderAgents> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, FILE)
  return createMemoryFolderAgents((text) => writeAtomically(file, text), parse(await readOptional(file)))
}

// Each worktree as a record the cleaner judges by today's rules.
export function cleanupRecords(record: FolderAgentRecord): WorktreeRecord[] {
  return record.worktrees.map((worktree) => ({ paneId: record.paneId, name: record.name, repo: worktree.repo, branch: worktree.branch, base: worktree.base }))
}
