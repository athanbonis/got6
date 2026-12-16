import { isRecord } from "./guards.js"

// Setup's "Your projects": folders the owner already worked in with an agent, found read-only on this computer,
// offered as spaces. Only folder paths, git remotes and dates are read, never chat text.

// A saved session an agent kind can resume: its kind (as the start route names it) and id.
export interface SessionRef {
  kind: string
  id: string
}

export function isSessionRef(value: unknown): value is SessionRef {
  return isRecord(value) && typeof value.kind === "string" && typeof value.id === "string"
}

// One folder an agent's own history says it worked in.
export interface SeenFolder {
  folder: string
  // The agent kind's label, such as "Claude Code".
  agent: string
  // Milliseconds; the newest session there.
  lastUsed: number
  // The newest session, when the agent can resume one (Claude Code); only the file's name, nothing from inside it.
  session?: SessionRef
}

// What one agent's history says about a folder.
export interface SeenAgent {
  agent: string
  lastUsed: number
  session?: SessionRef
}

// Folds an entry into the list: the newest date per agent, and the session id that goes with the newest.
function takeSeen(list: SeenAgent[], entry: SeenAgent): void {
  const same = list.find((s) => s.agent === entry.agent)
  if (same === undefined) return void list.push({ ...entry })
  if (entry.lastUsed > same.lastUsed || (entry.lastUsed === same.lastUsed && same.session === undefined)) {
    same.lastUsed = entry.lastUsed
    if (entry.session !== undefined) same.session = entry.session
    else delete same.session
  }
}

// Where a find came from, best first: a row shows under its best source.
export type SourceId = "herdr" | "orca" | "tmux" | "git" | "history"
export const SOURCE_ORDER: readonly SourceId[] = ["herdr", "orca", "tmux", "git", "history"]

// One folder one source names, before git is asked about it.
export interface SourceItem {
  source: SourceId
  folder: string
  // A herdr workspace's, Orca project's or tmux session's name; null when the source has none.
  name: string | null
  // Milliseconds; for a live herdr workspace, now.
  lastUsed: number
  seen: SeenAgent[]
  // Short facts for the row, such as "3 tabs · 5 panes".
  chips: string[]
  // Where a git repo was found, such as "~/Work".
  place: string | null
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
  seen: SeenAgent[]
  // Instruction files at the folder's top, such as CLAUDE.md.
  notes: string[]
  state: FoundState
  source: SourceId
  place: string | null
  chips: string[]
  // The newest resumable session in this very folder, to resume in an outside-folder space; absent when none.
  session?: SessionRef
  // Worktrees or other clones of the same origin folded into this row.
  fold: { kind: "worktrees" | "clones"; count: number } | null
}

// How far back setup looks, and which are ticked at first.
export const FOUND_DAYS = 90
// Rows shown first; older ones sit behind "More".
export const RECENT_DAYS = 14
export const MAX_TICKED = 10
export const MAX_FOUND = 60
const DAY_MS = 24 * 60 * 60_000

export function foundSince(now: number): number {
  return now - FOUND_DAYS * DAY_MS
}

// One entry per folder and agent, newest date kept; then newest folders first.
export function mergeSeen(seen: readonly SeenFolder[]): { folder: string; lastUsed: number; seen: SeenAgent[] }[] {
  const byFolder = new Map<string, SeenAgent[]>()
  for (const entry of seen) {
    const list = byFolder.get(entry.folder) ?? []
    takeSeen(list, { agent: entry.agent, lastUsed: entry.lastUsed, ...(entry.session === undefined ? {} : { session: entry.session }) })
    byFolder.set(entry.folder, list)
  }
  return [...byFolder]
    .map(([folder, list]) => {
      list.sort((a, b) => b.lastUsed - a.lastUsed)
      return { folder, lastUsed: list[0]?.lastUsed ?? 0, seen: list }
    })
    .sort((a, b) => b.lastUsed - a.lastUsed)
}

// A seen list as items, newest first.
export function itemsFromSeen(seen: readonly SeenFolder[]): SourceItem[] {
  return mergeSeen(seen).map((entry) => ({ source: "history", folder: entry.folder, name: null, lastUsed: entry.lastUsed, seen: entry.seen, chips: [], place: null }))
}

const rank = (source: SourceId): number => SOURCE_ORDER.indexOf(source)

// One item per folder: the best source and its name, every agent's newest date, every chip.
export function mergeItems(items: readonly SourceItem[]): SourceItem[] {
  const byFolder = new Map<string, SourceItem>()
  for (const item of [...items].sort((a, b) => rank(a.source) - rank(b.source))) {
    const kept = byFolder.get(item.folder)
    if (kept === undefined) {
      byFolder.set(item.folder, { ...item, seen: item.seen.map((s) => ({ ...s })), chips: [...item.chips] })
      continue
    }
    kept.lastUsed = Math.max(kept.lastUsed, item.lastUsed)
    kept.name ??= item.name
    kept.place ??= item.place
    for (const entry of item.seen) takeSeen(kept.seen, entry)
    kept.seen.sort((a, b) => b.lastUsed - a.lastUsed)
    for (const chip of item.chips) if (!kept.chips.includes(chip)) kept.chips.push(chip)
  }
  return [...byFolder.values()].sort((a, b) => b.lastUsed - a.lastUsed)
}

// A find whose folder is already its repo's main checkout, with the worktrees git listed for it.
export type ResolvedProject = FoundProject & { worktrees: string[] }

// Worktrees and clones of one origin become one row: the best source's, with a count. A folder with no origin stands alone.
export function foldProjects(projects: readonly ResolvedProject[]): FoundProject[] {
  const groups = new Map<string, ResolvedProject[]>()
  for (const project of projects) {
    const key = project.repo === null ? `folder:${project.folder}` : `repo:${project.repo.toLowerCase()}`
    groups.set(key, [...(groups.get(key) ?? []), project])
  }
  const out: FoundProject[] = []
  for (const members of groups.values()) {
    const sorted = [...members].sort((a, b) => rank(a.source) - rank(b.source) || b.lastUsed - a.lastUsed)
    const [first] = sorted
    const { worktrees: _own, ...head } = first
    const seen: SeenAgent[] = []
    for (const member of sorted) {
      for (const entry of member.seen) {
        const same = seen.find((s) => s.agent === entry.agent)
        if (same === undefined) seen.push({ ...entry })
        else same.lastUsed = Math.max(same.lastUsed, entry.lastUsed)
      }
    }
    seen.sort((a, b) => b.lastUsed - a.lastUsed)
    const trees = new Set(members.flatMap((member) => member.worktrees))
    const clones = new Set(members.map((member) => member.folder)).size - 1
    const fold = trees.size > 0 ? { kind: "worktrees" as const, count: trees.size } : clones > 0 ? { kind: "clones" as const, count: clones } : null
    // A session counts only for the row's own folder: a clone's or worktree's session would resume in the wrong place.
    const session = sorted.find((member) => member.folder === head.folder && member.session !== undefined)?.session
    out.push({ ...head, ...(session === undefined ? {} : { session }), lastUsed: Math.max(...members.map((member) => member.lastUsed)), seen, notes: [...new Set(members.flatMap((member) => member.notes))], fold })
  }
  return out.sort((a, b) => b.lastUsed - a.lastUsed).slice(0, MAX_FOUND)
}

// Recent first, as the step shows it; the rest sit behind "More".
export function splitRecent(projects: readonly FoundProject[], now: number): { recent: FoundProject[]; older: FoundProject[] } {
  const since = now - RECENT_DAYS * DAY_MS
  return { recent: projects.filter((p) => p.lastUsed >= since), older: projects.filter((p) => p.lastUsed < since) }
}

// Ticked at first: recent finds with no space yet, newest first. A herdr workspace counts as chosen; the rest need a GitHub repo.
export function defaultTicked(projects: readonly FoundProject[], now: number): Set<string> {
  const picked = splitRecent(projects, now)
    .recent.filter((p) => p.state !== "has_space" && (p.source === "herdr" || p.repo !== null))
    .slice(0, MAX_TICKED)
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

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}

// The small facts under a row's name; "strong" marks the fold count.
export function rowChips(project: FoundProject, now: number): { text: string; strong: boolean }[] {
  const out: { text: string; strong: boolean }[] = []
  if (project.fold !== null) out.push({ text: `+${plural(project.fold.count, project.fold.kind === "worktrees" ? "worktree" : "clone")}`, strong: true })
  if (project.source === "tmux") out.push({ text: `active ${agoText(project.lastUsed, now)}`, strong: false })
  if (project.source === "git") out.push({ text: `last commit ${agoText(project.lastUsed, now)}`, strong: false })
  for (const chip of project.chips) out.push({ text: chip, strong: false })
  for (const seen of project.seen) out.push({ text: `${seen.agent} · ${agoText(seen.lastUsed, now)}`, strong: false })
  for (const note of project.notes) out.push({ text: note, strong: false })
  return out
}

// The heading of one source's rows.
export function groupTitle(source: SourceId, projects: readonly FoundProject[]): string {
  const count = projects.length
  switch (source) {
    case "herdr":
      return `From herdr · ${plural(count, "workspace")}`
    case "orca":
      return `From Orca · ${plural(count, "project")}`
    case "tmux":
      return `From tmux · ${plural(count, "session")}`
    case "git": {
      const places = [...new Set(projects.flatMap((p) => (p.place === null ? [] : [p.place])))].slice(0, 3)
      return `Git repos in ${places.length === 0 ? "common folders" : places.join(", ")} · ${plural(count, "repo")}`
    }
    case "history":
      return `From Claude and Codex history · ${plural(count, "project")}`
  }
}

// Names to try for a new space when one is taken: the name, then -2 to -5.
export function nameTries(name: string): string[] {
  return [name, ...[2, 3, 4, 5].map((n) => `${name.slice(0, 40 - String(n).length - 1)}-${n}`)]
}

const STATES: readonly FoundState[] = ["new", "cloned", "has_space"]

function isSeen(value: unknown): value is SeenAgent {
  return isRecord(value) && typeof value.agent === "string" && typeof value.lastUsed === "number" && (value.session === undefined || isSessionRef(value.session))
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
    STATES.some((state) => state === value.state) &&
    SOURCE_ORDER.some((source) => source === value.source) &&
    (value.session === undefined || isSessionRef(value.session)) &&
    (value.place === null || typeof value.place === "string") &&
    Array.isArray(value.chips) &&
    value.chips.every((chip) => typeof chip === "string") &&
    (value.fold === null || (isRecord(value.fold) && (value.fold.kind === "worktrees" || value.fold.kind === "clones") && typeof value.fold.count === "number"))
  )
}

// The route's answer; entries that don't parse are left out. Null when the answer is not a list at all.
export function foundProjectsFrom(body: unknown): FoundProject[] | null {
  if (!isRecord(body) || !Array.isArray(body.projects)) return null
  return body.projects.filter(isFoundProject)
}

// The route's short lines for the owner (such as Orca installed but not answering); anything but plain text is dropped.
export function foundNotesFrom(body: unknown): string[] {
  if (!isRecord(body) || !Array.isArray(body.notes)) return []
  return body.notes.filter((note): note is string => typeof note === "string" && note !== "" && note.length <= 200).slice(0, 3)
}
