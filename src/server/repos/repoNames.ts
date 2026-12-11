import type { GitRunner } from "../core/git.js"

// Names (never contents) from a space's attached repos, for the browser's autocomplete index.

export interface RepoName {
  name: string
  kind: "file" | "top"
  repo: string
}
export interface RepoNames {
  key: string
  names: RepoName[]
  truncated: boolean
}
export interface NameRepo {
  label: string
  path: string
}
export interface NameLimits {
  maxFiles: number
  budgetMs: number
  now: () => number
}

export const NAME_LIMITS = { maxFiles: 20_000, budgetMs: 1500 }
const MAX_NAME = 120
const CACHED_SPACES = 20
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/

export const usableName = (name: string): boolean => name !== "" && name.length <= MAX_NAME && !CONTROL.test(name)

interface Collected {
  files: Set<string>
  names: RepoName[]
  seen: number
}

// Adds one repo's tracked paths; returns false when a cap hit (the rest is left out).
export function addPaths(paths: readonly string[], repo: string, out: Collected, limits: NameLimits, started: number): boolean {
  const tops = new Set<string>()
  for (const entry of paths) {
    if (entry === "") continue
    if (out.seen >= limits.maxFiles || (out.seen % 500 === 0 && limits.now() - started > limits.budgetMs)) return false
    out.seen += 1
    const parts = entry.split("/")
    const top = parts[0]
    if (!tops.has(top)) {
      tops.add(top)
      if (usableName(top)) out.names.push({ name: top, kind: "top", repo })
    }
    const base = parts[parts.length - 1]
    if (!out.files.has(base)) {
      out.files.add(base)
      if (usableName(base)) out.names.push({ name: base, kind: "file", repo })
    }
  }
  return true
}

// Cheap: the branch and HEAD of each repo. A repo that fails to answer counts as "-".
export async function namesKey(repos: readonly NameRepo[], git: GitRunner): Promise<string> {
  const parts = await Promise.all(
    repos.map(async (repo) => {
      const head = await git(repo.path, ["rev-parse", "HEAD"]).catch(() => null)
      const branch = await git(repo.path, ["symbolic-ref", "-q", "--short", "HEAD"]).catch(() => null)
      const sha = head !== null && head.code === 0 ? head.stdout.trim() : "-"
      const name = branch !== null && branch.code === 0 ? branch.stdout.trim() : "-"
      return `${repo.label}:${name}@${sha}`
    }),
  )
  return parts.join("|")
}

export async function listNames(repos: readonly NameRepo[], key: string, git: GitRunner, limits: NameLimits): Promise<RepoNames> {
  const started = limits.now()
  const out: Collected = { files: new Set(), names: [], seen: 0 }
  let truncated = false
  for (const repo of repos) {
    if (limits.now() - started > limits.budgetMs) {
      truncated = true
      break
    }
    const listed = await git(repo.path, ["ls-files", "-z"]).catch(() => null)
    if (listed === null || listed.code !== 0) continue
    if (!addPaths(listed.stdout.split("\0"), repo.label, out, limits, started)) {
      truncated = true
      break
    }
  }
  return { key, names: out.names, truncated }
}

// The last few spaces' results, each valid while its key is unchanged.
export function createNamesCache(): { get(space: string, key: string): RepoNames | null; set(space: string, value: RepoNames): void } {
  const map = new Map<string, RepoNames>()
  return {
    get: (space, key) => {
      const hit = map.get(space)
      if (hit === undefined || hit.key !== key) return null
      map.delete(space)
      map.set(space, hit)
      return hit
    },
    set: (space, value) => {
      map.delete(space)
      map.set(space, value)
      while (map.size > CACHED_SPACES) map.delete(map.keys().next().value as string)
    },
  }
}
