import { isRecord } from "../../src/shared/guards.js"

// Shared clones as the Repos panel words them. Display only; the server decides everything.

export function sharedWithText(others: number): string {
  if (others <= 0) return "only this project"
  return others === 1 ? "shared with 1 other project" : `shared with ${others} other projects`
}

// "fetched 5 min ago"; "not fetched yet" when never.
export function fetchedText(at: number | undefined, now: number): string {
  if (at === undefined) return "not fetched yet"
  const minutes = Math.max(0, Math.floor((now - at) / 60_000))
  if (minutes < 1) return "fetched just now"
  if (minutes < 60) return `fetched ${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `fetched ${hours} h ago`
  return `fetched ${Math.floor(hours / 24)} d ago`
}

// One line for the whole space while any of its clones last failed to fetch for sign-in; null otherwise.
export function signInNote(repos: ReadonlyArray<{ needsSignIn?: true }>): string | null {
  return repos.some((repo) => repo.needsSignIn === true) ? "Couldn't fetch: sign in to GitHub" : null
}

// The setup command and files belong to the repo, so every space using it gets a change.
export function setupSharedNote(others: number): string | null {
  if (others <= 0) return null
  return others === 1 ? "Applies to this project and 1 other." : `Applies to this project and ${others} others.`
}

export interface DuplicateItem {
  id: string
  name: string
  path: string
  worktrees: number
  ok: boolean
  why?: string
}
export interface DuplicateGroup {
  github: string
  keep: { id: string; path: string }
  duplicates: DuplicateItem[]
}
export interface OldCopy {
  path: string
  at: number
  remind: boolean
}
export interface DuplicatesView {
  groups: DuplicateGroup[]
  oldCopies: OldCopy[]
}

function isItem(value: unknown): value is DuplicateItem {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string" && typeof value.path === "string" && typeof value.worktrees === "number" && typeof value.ok === "boolean"
}

export function isDuplicatesView(value: unknown): value is DuplicatesView {
  if (!isRecord(value) || !Array.isArray(value.groups) || !Array.isArray(value.oldCopies)) return false
  const groups = value.groups.every((group) => isRecord(group) && typeof group.github === "string" && isRecord(group.keep) && typeof group.keep.path === "string" && Array.isArray(group.duplicates) && group.duplicates.every(isItem))
  const copies = value.oldCopies.every((copy) => isRecord(copy) && typeof copy.path === "string" && typeof copy.at === "number" && typeof copy.remind === "boolean")
  return groups && copies
}

// The banner line for one repo cloned more than once.
export function duplicateText(group: DuplicateGroup): string {
  const count = group.duplicates.length + 1
  return `${group.github} is cloned ${count} times. Merge them into one shared clone; the old copies stay on disk.`
}

export function mergeable(group: DuplicateGroup): boolean {
  return group.duplicates.some((item) => item.ok)
}

export function blockedText(group: DuplicateGroup): string[] {
  return group.duplicates.flatMap((item) => (item.ok ? [] : [`${item.path}: ${item.why ?? "cannot merge"}`]))
}

export function mergeResultText(result: { moved: string[]; failed: string[]; blocked: Array<{ path: string; why: string }> }): string {
  const parts = [result.moved.length > 0 ? `${result.moved.length} worktree${result.moved.length === 1 ? "" : "s"} moved` : "Merged"]
  if (result.failed.length > 0) parts.push(`${result.failed.join(", ")} kept in the old copy`)
  if (result.blocked.length > 0) parts.push(`${result.blocked.length} not merged`)
  return `${parts.join("; ")}.`
}

export function oldCopyText(path: string): string {
  return `${path} is an old copy Got6 no longer uses. It was kept for you; delete it yourself when you are sure.`
}
