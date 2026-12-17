import { lstat, readdir } from "node:fs/promises"
import path from "node:path"
import { mapPool } from "../core/pool.js"
import type { GitRunner } from "../core/git.js"
import type { SourceItem } from "../../shared/foundProjects.js"

// Setup's "Your projects", from git repos under the usual folders (~/Work, ~/code, …), one level deep. Read-only: a
// folder counts when it has a .git entry, and git is asked only for its newest commit date.

export const COMMON_FOLDERS: readonly string[] = ["Work", "work", "code", "Code", "dev", "Dev", "projects", "Projects", "src", "repos", "git", "Developer", "GitHub", "Documents/GitHub"]
const MAX_PER_FOLDER = 60
const MAX_TOTAL = 120

export interface GitFolderDeps {
  homedir: string
  // The names of a folder's entries that are folders; empty when it is missing.
  subfolders: (folder: string) => Promise<string[]>
  hasGit: (folder: string) => Promise<boolean>
  git: GitRunner
}

// "~/Work" for a folder under home.
export function placeName(homedir: string, folder: string): string {
  return `~/${path.relative(homedir, folder).split(path.sep).join("/")}`
}

const GIT_AT_ONCE = 8

// Newest commit dates are asked a few at a time, not one after another.
export async function gitFolderItems(deps: GitFolderDeps): Promise<SourceItem[]> {
  const candidates: { folder: string; root: string }[] = []
  for (const name of COMMON_FOLDERS) {
    const root = path.join(deps.homedir, name)
    const entries = (await deps.subfolders(root).catch(() => [])).filter((entry) => !entry.startsWith(".") && entry !== "node_modules").sort().slice(0, MAX_PER_FOLDER)
    for (const entry of entries) candidates.push({ folder: path.join(root, entry), root })
  }
  let taken = 0
  const found = await mapPool(candidates, GIT_AT_ONCE, async ({ folder, root }): Promise<SourceItem | null> => {
    if (taken >= MAX_TOTAL || !(await deps.hasGit(folder).catch(() => false))) return null
    const log = await deps.git(folder, ["log", "-1", "--format=%ct"]).catch(() => null)
    const seconds = log?.code === 0 ? Number(log.stdout.trim()) : NaN
    if (!Number.isFinite(seconds) || seconds <= 0) return null
    taken++
    return { source: "git", folder, name: null, lastUsed: seconds * 1000, seen: [], chips: [], place: placeName(deps.homedir, root) }
  })
  return found.filter((item): item is SourceItem => item !== null).slice(0, MAX_TOTAL)
}

// The real ones: real folders only, no links followed.
export async function listSubfolders(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
}

export async function pathExists(file: string): Promise<boolean> {
  return (await lstat(file).catch(() => null)) !== null
}
