import path from "node:path"
import { foldProjects, mergeItems, suggestedName, type FoundProject, type FoundState, type ResolvedProject, type SourceItem } from "../../shared/foundProjects.js"
import { remoteRepoSpec } from "../../shared/repoSpec.js"
import { isInsideRoot } from "../core/folders.js"
import { mapPool } from "../core/pool.js"
import type { GitRunner } from "../core/git.js"
import { repoTarget } from "./managedRepo.js"

// Setup's "Your projects": the folders agents' own histories name, turned into spaces to offer. Read-only: git is asked
// only for a folder's top and its origin remote, and nothing is cloned or made here.

// At most this many folders are asked about, newest first, so a long history can't make setup slow.
const MAX_FOLDERS = 100
// Folders looked at in parallel: git calls overlap, but a long list can't start a hundred processes.
export const RESOLVE_AT_ONCE = 8
const NOTE_FILES = ["CLAUDE.md", "AGENTS.md"] as const

export interface FindProjectsDeps {
  // Every source's finds; each fails soft on its own (an empty list).
  items: () => Promise<SourceItem[]>
  git: GitRunner
  isDirectory: (folder: string) => Promise<boolean>
  isFile: (file: string) => Promise<boolean>
  managedRoot: string
  homedir: string
}

// path.relative ignores case and slash direction on Windows (c:\x is C:/x), as the file system does.
const same = (a: string, b: string): boolean => path.relative(a, b) === ""

// The checkout's top and its repo's main checkout: a linked worktree's common git folder lives under the main one.
async function gitPlaces(folder: string, git: GitRunner): Promise<{ top: string; main: string } | null> {
  const result = await git(folder, ["rev-parse", "--show-toplevel", "--path-format=absolute", "--git-common-dir"]).catch(() => null)
  const [top = "", common = ""] = result?.code === 0 ? result.stdout.split("\n").map((line) => line.trim()) : []
  if (top === "") return null
  const resolved = path.resolve(top)
  return { top: resolved, main: path.basename(common) === ".git" ? path.dirname(path.resolve(common)) : resolved }
}

// Other worktrees of a main checkout, as git lists them.
async function listedWorktrees(main: string, git: GitRunner): Promise<string[]> {
  const result = await git(main, ["worktree", "list", "--porcelain"]).catch(() => null)
  if (result?.code !== 0) return []
  return result.stdout
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => path.resolve(line.slice("worktree ".length).trim()))
    .filter((folder) => !same(folder, main))
}

async function originRepo(top: string, git: GitRunner): Promise<string | null> {
  const result = await git(top, ["remote", "get-url", "origin"]).catch(() => null)
  const spec = result?.code === 0 ? remoteRepoSpec(result.stdout) : null
  return spec === null ? null : `${spec.org}/${spec.repo}`
}

// spaceHomes: every space's home folder now, to mark what has a space already.
export async function findProjects(deps: FindProjectsDeps, spaceHomes: readonly string[]): Promise<FoundProject[]> {
  const items = mergeItems(await deps.items().catch(() => [])).slice(0, MAX_FOLDERS)
  const resolved = await mapPool(items, RESOLVE_AT_ONCE, (item) => resolveItem(deps, spaceHomes, item))
  return foldProjects(resolved.filter((project): project is ResolvedProject => project !== null))
}

async function resolveItem(deps: FindProjectsDeps, spaceHomes: readonly string[], item: SourceItem): Promise<ResolvedProject | null> {
  const folder = path.resolve(item.folder)
  // The home folder or a drive's top is no project.
  if (same(folder, deps.homedir) || path.dirname(folder) === folder) return null
  if (!(await deps.isDirectory(folder))) return null
  const places = await gitPlaces(folder, deps.git)
  const base = places?.main ?? folder
  // Got6's own clones and worktrees: their agents ran from Got6.
  if (isInsideRoot(deps.managedRoot, base) || same(base, deps.managedRoot) || same(base, deps.homedir)) return null
  const [repo, worktrees, notes] = await Promise.all([
    places === null ? Promise.resolve<string | null>(null) : originRepo(places.main, deps.git),
    places === null ? Promise.resolve<string[]>([]) : listedWorktrees(places.main, deps.git),
    mapPool([...NOTE_FILES], NOTE_FILES.length, async (name): Promise<string | null> => ((await deps.isFile(path.join(base, name))) ? name : null)).then((names) => names.filter((name): name is string => name !== null)),
  ])
  if (places !== null && !same(places.top, places.main) && !worktrees.some((tree) => same(tree, places.top))) worktrees.push(places.top)
  let state: FoundState = "new"
  if (repo !== null) {
    const [org = "", name = ""] = repo.split("/")
    const target = repoTarget(deps.managedRoot, { org, repo: name })
    state = spaceHomes.some((home) => same(home, target)) ? "has_space" : (await deps.isDirectory(target)) ? "cloned" : "new"
  } else if (spaceHomes.some((home) => same(home, base))) {
    state = "has_space"
  }
  const name = suggestedName(item.name ?? (repo === null ? path.basename(base) : (repo.split("/")[1] ?? repo)))
  // A session counts only for a git folder and when it ran in this very folder, not in a worktree of it.
  const session = places !== null && same(folder, base) ? item.seen.find((entry) => entry.session !== undefined)?.session : undefined
  return { name, repo, folder: base, ...(session === undefined ? {} : { session }), lastUsed: item.lastUsed, seen: item.seen, notes, state, source: item.source, place: item.place, chips: item.chips, fold: null, worktrees }
}
