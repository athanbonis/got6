import { isRecord } from "./guards.js"
import { parseRepoSpec } from "./repoSpec.js"

// Other repos a space's agents work in besides its own: local folders, or GitHub repos cloned into the managed folder. Each new agent gets a worktree in each, on its own branch.
export const MAX_EXTRA_REPOS = 5
export const MAX_EXTRA_REPO_PATH = 400

export interface ExtraReposView {
  repos: string[]
}

export type ExtraReposError = "bad_body" | "too_many" | "bad_path" | "duplicate"
export type ExtraReposCheck = { ok: true; repos: string[] } | { ok: false; error: ExtraReposError; index?: number }

// A drive path or a POSIX path; never a network share, which the agent may not be able to open.
const ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\/)/
// Two slashes of either kind at the start: Windows reads it as a network share.
const NETWORK = /^[\\/]{2}/
const CONTROL = /[\u0000-\u001f\u007f]/

export function checkExtraRepoPath(value: string): string | null {
  const trimmed = value.trim()
  if (trimmed === "" || trimmed.length > MAX_EXTRA_REPO_PATH || CONTROL.test(trimmed) || NETWORK.test(trimmed) || !ABSOLUTE.test(trimmed)) return null
  return trimmed
}

// A GitHub org/repo or URL rather than a local path; the server clones it into the managed folder.
export function isRepoSpecEntry(value: string): boolean {
  return checkExtraRepoPath(value) === null && parseRepoSpec(value) !== null
}

function checkEntry(value: string): string | null {
  return checkExtraRepoPath(value) ?? (parseRepoSpec(value) === null ? null : value.trim())
}

// The shape only; the server clones what is a GitHub repo and checks each folder on disk.
export function checkExtraRepos(input: unknown): ExtraReposCheck {
  if (!isRecord(input) || !Array.isArray(input.repos)) return { ok: false, error: "bad_body" }
  if (input.repos.length > MAX_EXTRA_REPOS) return { ok: false, error: "too_many" }
  const repos: string[] = []
  for (const [index, value] of input.repos.entries()) {
    const checked = typeof value === "string" ? checkEntry(value) : null
    if (checked === null) return { ok: false, error: "bad_path", index }
    if (repos.some((repo) => samePath(repo, checked))) return { ok: false, error: "duplicate", index }
    repos.push(checked)
  }
  return { ok: true, repos }
}

// One more folder on the list: a repeat is left out, and a full list is refused.
export function appendExtraRepo(current: readonly string[], entry: string): { ok: true; repos: string[]; added: boolean } | { ok: false; error: "too_many" } {
  if (current.some((repo) => samePath(repo, entry))) return { ok: true, repos: [...current], added: false }
  if (current.length >= MAX_EXTRA_REPOS) return { ok: false, error: "too_many" }
  return { ok: true, repos: [...current, entry], added: true }
}

function samePath(a: string, b: string): boolean {
  const norm = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()
  return norm(a) === norm(b)
}
