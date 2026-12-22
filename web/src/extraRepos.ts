import { isRecord } from "../../src/shared/guards.js"
import { MAX_EXTRA_REPOS, type ExtraReposView } from "../../src/shared/extraRepos.js"
import { ACCESS_TEXT, type AccessError } from "./access.js"

export type ExtraReposSaveError =
  | "bad_path"
  | "duplicate"
  | "too_many"
  | "missing"
  | "not_a_repo"
  | "same_repo"
  | "no_managed"
  | "other_remote"
  | "auth"
  | "clone_failed"
  | "cloning"
  | "busy"
  | "not_found"
  | "failed"
  | "network"
  | AccessError
export type ExtraReposSaveResult = { ok: true } | { ok: false; error: ExtraReposSaveError; index?: number }

const KNOWN: readonly string[] = ["bad_path", "duplicate", "too_many", "missing", "not_a_repo", "same_repo", "no_managed", "other_remote", "auth", "clone_failed", "cloning", "busy", "not_found"]

export function isExtraReposView(value: unknown): value is ExtraReposView {
  return isRecord(value) && Array.isArray(value.repos) && value.repos.every((repo) => typeof repo === "string")
}

export function extraReposErrorFrom(status: number, body: unknown): { error: ExtraReposSaveError; index?: number } {
  const code = isRecord(body) ? body.error : undefined
  const index = isRecord(body) && typeof body.index === "number" ? body.index : undefined
  if (typeof code === "string" && KNOWN.includes(code)) return { error: code as ExtraReposSaveError, ...(index === undefined ? {} : { index }) }
  return { error: status === 409 ? "busy" : "failed" }
}

// One folder per line; blank lines are dropped.
export function reposFromText(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "")
}

export function extraReposText(error: ExtraReposSaveError, repo?: string): string {
  const which = repo === undefined ? "A folder" : repo
  switch (error) {
    case "bad_path":
      return `${which}: use a full local path, like C:\\code\\api, or a GitHub org/repo.`
    case "no_managed":
      return `${which}: GitHub repos need Got6's workspace folder. Use a local path instead.`
    case "other_remote":
      return `${which}: another repo is already in the folder it would be cloned to.`
    case "auth":
      return `${which}: git could not sign in to GitHub, or the repo does not exist.`
    case "clone_failed":
      return `${which}: the clone failed. Try again.`
    case "cloning":
      return `${which} is still being cloned. Try again when it is done.`
    case "duplicate":
      return `${which} is listed twice.`
    case "too_many":
      return `At most ${MAX_EXTRA_REPOS} repos.`
    case "missing":
      return `${which} does not exist.`
    case "not_a_repo":
      return `${which} is not a git repository.`
    case "same_repo":
      return `${which} is this project's own repo.`
    case "busy":
      return "Got6 is busy. Try again in a moment."
    case "not_found":
      return "This project is gone."
    case "network":
      return "Could not reach Got6. Try again."
    case "signed_out":
    case "refused":
      return ACCESS_TEXT[error]
    case "failed":
      return "Could not save. Try again."
  }
}
