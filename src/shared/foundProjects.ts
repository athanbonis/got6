import { isRecord } from "./guards.js"

// Setup's "Your projects": folders the owner already worked in with an agent, found read-only on this computer,
// offered as spaces. Only folder paths, git remotes and dates are read, never chat text.

// One folder an agent's own history says it worked in.
export interface SeenFolder {
  folder: string
  // The agent kind's label, such as "Claude Code".
  agent: string
  // Milliseconds; the newest session there.
  lastUsed: number
}

// "new": clone and make a space; "cloned": the clone in Got6's folder is reused; "has_space": a space uses it already.
export type FoundState = "new" | "cloned" | "has_space"

export interface FoundProject {
  // The space name to suggest.
  name: string
  // GitHub org/repo; null for a folder with no GitHub remote (a plain space).
  repo: string | null
  folder: string
  lastUsed: number
  // Newest first, one per agent.
  seen: { agent: string; lastUsed: number }[]
  // Instruction files at the folder's top, such as CLAUDE.md.
  notes: string[]
  state: FoundState
}

// How far back setup looks, and which are ticked at first.
export const FOUND_DAYS = 90
export const TICK_DAYS = 30
export const MAX_TICKED = 6
export const MAX_FOUND = 40
const DAY_MS = 24 * 60 * 60_000

export function foundSince(now: number): number {
  return now - FOUND_DAYS * DAY_MS
}

// One entry per folder and agent, newest date kept; then newest folders first.
export function mergeSeen(seen: readonly SeenFolder[]): { folder: string; lastUsed: number; seen: { agent: string; lastUsed: number }[] }[] {
  const byFolder = new Map<string, Map<string, number>>()
  for (const entry of seen) {
    const agents = byFolder.get(entry.folder) ?? new Map<string, number>()
    agents.set(entry.agent, Math.max(agents.get(entry.agent) ?? 0, entry.lastUsed))
    byFolder.set(entry.folder, agents)
  }
  return [...byFolder]
    .map(([folder, agents]) => {
      const list = [...agents].map(([agent, lastUsed]) => ({ agent, lastUsed })).sort((a, b) => b.lastUsed - a.lastUsed)
      return { folder, lastUsed: list[0]?.lastUsed ?? 0, seen: list }
    })
    .sort((a, b) => b.lastUsed - a.lastUsed)
}

// Several folders of one repo (subfolders, other checkouts) become one entry: the newest, with every agent's newest date.
export function mergeProjects(projects: readonly FoundProject[]): FoundProject[] {
  const out: FoundProject[] = []
  const byKey = new Map<string, number>()
  for (const project of [...projects].sort((a, b) => b.lastUsed - a.lastUsed)) {
    const key = project.repo === null ? `folder:${project.folder}` : `repo:${project.repo.toLowerCase()}`
    const at = byKey.get(key)
    if (at === undefined) {
      byKey.set(key, out.length)
      out.push({ ...project, seen: [...project.seen], notes: [...project.notes] })
      continue
    }
    const kept = out[at]
    for (const entry of project.seen) {
      const same = kept.seen.find((s) => s.agent === entry.agent)
      if (same === undefined) kept.seen.push({ ...entry })
      else same.lastUsed = Math.max(same.lastUsed, entry.lastUsed)
    }
    kept.seen.sort((a, b) => b.lastUsed - a.lastUsed)
  }
  return out.slice(0, MAX_FOUND)
}

// Ticked at first: GitHub repos used in the last TICK_DAYS that have no space yet, newest first, up to MAX_TICKED.
export function defaultTicked(projects: readonly FoundProject[], now: number): Set<string> {
  const since = now - TICK_DAYS * DAY_MS
  const picked = projects.filter((p) => p.repo !== null && p.state !== "has_space" && p.lastUsed >= since).slice(0, MAX_TICKED)
  return new Set(picked.map(foundKey))
}

export function foundKey(project: FoundProject): string {
  return project.repo ?? project.folder
}

// "today", "yesterday", "3 days ago", "2 weeks ago", "3 months ago".
export function agoText(at: number, now: number): string {
  const days = Math.max(0, Math.floor((now - at) / DAY_MS))
  if (days === 0) return "today"
  if (days === 1) return "yesterday"
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`
  return `${Math.floor(days / 30)} months ago`
}

// A space name from a folder or repo name: the allowed characters only, up to 40, starting with a letter or digit.
export function suggestedName(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9 ._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 40).replace(/[ .-]+$/, "")
  return cleaned === "" ? "project" : cleaned
}

// The right-hand note on a row.
export function stateText(project: FoundProject): string {
  if (project.state === "has_space") return "has a space already"
  if (project.repo === null) return "plain space · your folder stays where it is"
  return project.state === "cloned" ? "already in Got6 · reuses the clone" : "clone · new space"
}

// Names to try for a new space when one is taken: the name, then -2 to -5.
export function nameTries(name: string): string[] {
  return [name, ...[2, 3, 4, 5].map((n) => `${name.slice(0, 40 - String(n).length - 1)}-${n}`)]
}

const STATES: readonly FoundState[] = ["new", "cloned", "has_space"]

function isSeen(value: unknown): value is { agent: string; lastUsed: number } {
  return isRecord(value) && typeof value.agent === "string" && typeof value.lastUsed === "number"
}

export function isFoundProject(value: unknown): value is FoundProject {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    (value.repo === null || typeof value.repo === "string") &&
    typeof value.folder === "string" &&
    typeof value.lastUsed === "number" &&
    Array.isArray(value.seen) &&
    value.seen.every(isSeen) &&
    Array.isArray(value.notes) &&
    value.notes.every((note) => typeof note === "string") &&
    STATES.some((state) => state === value.state)
  )
}

// The route's answer; entries that don't parse are left out. Null when the answer is not a list at all.
export function foundProjectsFrom(body: unknown): FoundProject[] | null {
  if (!isRecord(body) || !Array.isArray(body.projects)) return null
  return body.projects.filter(isFoundProject)
}
