import path from "node:path"
import { foundSince, mergeProjects, mergeSeen, suggestedName, type FoundProject, type FoundState, type SeenFolder } from "../../shared/foundProjects.js"
import { remoteRepoSpec } from "../../shared/repoSpec.js"
import { isInsideRoot } from "../core/folders.js"
import type { GitRunner } from "../core/git.js"
import { repoTarget } from "./managedRepo.js"

// Setup's "Your projects": the folders agents' own histories name, turned into spaces to offer. Read-only: git is asked
// only for a folder's top and its origin remote, and nothing is cloned or made here.

// At most this many folders are asked about, newest first, so a long history can't make setup slow.
const MAX_FOLDERS = 80
const NOTE_FILES = ["CLAUDE.md", "AGENTS.md"] as const

export interface FindProjectsDeps {
  seen: (since: number) => Promise<SeenFolder[]>
  git: GitRunner
  isDirectory: (folder: string) => Promise<boolean>
  isFile: (file: string) => Promise<boolean>
  managedRoot: string
  homedir: string
  now: () => number
}

const same = (a: string, b: string): boolean => path.resolve(a) === path.resolve(b)

async function gitTop(folder: string, git: GitRunner): Promise<string | null> {
  const result = await git(folder, ["rev-parse", "--show-toplevel"]).catch(() => null)
  const top = result?.code === 0 ? result.stdout.trim() : ""
  return top === "" ? null : path.resolve(top)
}

async function originRepo(top: string, git: GitRunner): Promise<string | null> {
  const result = await git(top, ["remote", "get-url", "origin"]).catch(() => null)
  const spec = result?.code === 0 ? remoteRepoSpec(result.stdout) : null
  return spec === null ? null : `${spec.org}/${spec.repo}`
}

// spaceHomes: every space's home folder now, to mark what has a space already.
export async function findProjects(deps: FindProjectsDeps, spaceHomes: readonly string[]): Promise<FoundProject[]> {
  const folders = mergeSeen(await deps.seen(foundSince(deps.now()))).slice(0, MAX_FOLDERS)
  const projects: FoundProject[] = []
  for (const entry of folders) {
    const folder = path.resolve(entry.folder)
    // The home folder or a drive's top is no project.
    if (same(folder, deps.homedir) || path.dirname(folder) === folder) continue
    if (!(await deps.isDirectory(folder))) continue
    const top = await gitTop(folder, deps.git)
    const base = top ?? folder
    // Got6's own clones and worktrees: their agents ran from Got6.
    if (isInsideRoot(deps.managedRoot, base) || same(base, deps.managedRoot) || same(base, deps.homedir)) continue
    const repo = top === null ? null : await originRepo(top, deps.git)
    const notes: string[] = []
    for (const name of NOTE_FILES) if (await deps.isFile(path.join(base, name))) notes.push(name)
    let state: FoundState = "new"
    if (repo !== null) {
      const [org = "", name = ""] = repo.split("/")
      const target = repoTarget(deps.managedRoot, { org, repo: name })
      state = spaceHomes.some((home) => same(home, target)) ? "has_space" : (await deps.isDirectory(target)) ? "cloned" : "new"
    } else if (spaceHomes.some((home) => same(home, base))) {
      state = "has_space"
    }
    const name = suggestedName(repo === null ? path.basename(base) : (repo.split("/")[1] ?? repo))
    projects.push({ name, repo, folder: base, lastUsed: entry.lastUsed, seen: entry.seen, notes, state })
  }
  return mergeProjects(projects)
}
