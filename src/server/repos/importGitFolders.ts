import { lstat, readdir } from "node:fs/promises"
import path from "node:path"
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

export async function gitFolderItems(deps: GitFolderDeps): Promise<SourceItem[]> {
  const items: SourceItem[] = []
  for (const name of COMMON_FOLDERS) {
    const root = path.join(deps.homedir, name)
    const entries = (await deps.subfolders(root).catch(() => [])).filter((entry) => !entry.startsWith(".") && entry !== "node_modules").sort().slice(0, MAX_PER_FOLDER)
    for (const entry of entries) {
      if (items.length >= MAX_TOTAL) return items
      const folder = path.join(root, entry)
      if (!(await deps.hasGit(folder).catch(() => false))) continue
      const log = await deps.git(folder, ["log", "-1", "--format=%ct"]).catch(() => null)
      const seconds = log?.code === 0 ? Number(log.stdout.trim()) : NaN
      if (!Number.isFinite(seconds) || seconds <= 0) continue
      items.push({ source: "git", folder, name: null, lastUsed: seconds * 1000, seen: [], chips: [], place: placeName(deps.homedir, root) })
    }
  }
  return items
}

// The real ones: real folders only, no links followed.
export async function listSubfolders(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
}

export async function pathExists(file: string): Promise<boolean> {
  return (await lstat(file).catch(() => null)) !== null
}
