import { mkdir, stat } from "node:fs/promises"
import path from "node:path"
import { isGitCheckout } from "../core/folders.js"
import type { GitRunner } from "../core/git.js"
import { projectSlug, removeProjectFolder } from "../core/projectFolder.js"
import { findOnPath } from "../settings/setupChecks.js"

// A new local repo for a space: <root>/repos/<slug> with git init and one empty commit. Opt-in; git stays optional.
// Never writes into a folder that is already there: one with a .git is offered to attach instead. Agent-neutral.

const REPOS_DIR = "repos"
export const NEW_REPO_NAME_MAX = 80
const FIRST_COMMIT = "First commit"
// Used only when the owner has no git identity, so the first commit still works.
const FALLBACK_IDENTITY = ["-c", "user.name=Got6", "-c", "user.email=got6@localhost"]

export type NewRepoError = "no_git" | "bad_name" | "exists" | "init_failed"
export type NewRepoResult = { ok: true; path: string } | { ok: false; error: "exists_repo"; path: string } | { ok: false; error: NewRepoError }

export interface NewRepoDeps {
  root: string
  git: GitRunner
  // Whether git is on PATH; checked first, so a machine without git gets one plain answer.
  gitFound: () => Promise<boolean>
}

const FAILURE_STATUS: Record<Exclude<NewRepoResult, { ok: true }>["error"], number> = { no_git: 400, bad_name: 400, exists: 409, exists_repo: 409, init_failed: 500 }

// The HTTP answer for a failed create; an existing repo comes back with its path, to add instead.
export function newRepoFailure(made: Exclude<NewRepoResult, { ok: true }>): { status: number; body: { error: string; path?: string } } {
  return { status: FAILURE_STATUS[made.error], body: made.error === "exists_repo" ? { error: made.error, path: made.path } : { error: made.error } }
}

export const gitOnPath = async (): Promise<boolean> => (await findOnPath("git", process.env, process.platform)) !== null

export function newRepoTarget(root: string, name: string): string {
  return path.join(root, REPOS_DIR, projectSlug(name))
}

export function checkNewRepoName(value: unknown): string | null {
  if (typeof value !== "string") return null
  const name = value.trim()
  return name === "" || name.length > NEW_REPO_NAME_MAX || /[\u0000-\u001f\u007f]/.test(name) ? null : name
}

function isExists(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST"
}

async function hasIdentity(folder: string, git: GitRunner): Promise<boolean> {
  const [name, email] = await Promise.all([git(folder, ["config", "user.name"]), git(folder, ["config", "user.email"])])
  return name.code === 0 && name.stdout.trim() !== "" && email.code === 0 && email.stdout.trim() !== ""
}

export async function createLocalRepo(deps: NewRepoDeps, rawName: unknown): Promise<NewRepoResult> {
  const name = checkNewRepoName(rawName)
  if (name === null) return { ok: false, error: "bad_name" }
  if (!(await deps.gitFound().catch(() => false))) return { ok: false, error: "no_git" }
  const target = newRepoTarget(deps.root, name)
  const existing = await stat(target).catch(() => null)
  if (existing !== null) {
    if (existing.isDirectory() && (await isGitCheckout(target))) return { ok: false, error: "exists_repo", path: target }
    return { ok: false, error: "exists" }
  }
  try {
    await mkdir(path.dirname(target), { recursive: true })
    // Not recursive: a folder that appeared meanwhile is never reused.
    await mkdir(target)
  } catch (error) {
    return { ok: false, error: isExists(error) ? "exists" : "init_failed" }
  }
  // From here the folder is ours; any failure removes it again.
  const fail = async (): Promise<NewRepoResult> => {
    await removeProjectFolder(target)
    return { ok: false, error: "init_failed" }
  }
  try {
    const init = await deps.git(target, ["init"])
    if (init.code !== 0) return await fail()
    const identity = (await hasIdentity(target, deps.git)) ? [] : FALLBACK_IDENTITY
    const commit = await deps.git(target, [...identity, "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", FIRST_COMMIT])
    if (commit.code !== 0) return await fail()
  } catch {
    return await fail()
  }
  return { ok: true, path: target }
}
