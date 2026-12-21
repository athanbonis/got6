import { isRecord } from "../../src/shared/guards.js"
import { ACCESS_TEXT, type AccessError } from "./access.js"
import { ATTACH_ERRORS, type AttachError } from "../../src/shared/spaceRepos.js"

// Spaces as folders: attach and detach answers as the Settings tab shows them. Display only.

export type RepoActionError = AttachError | "network" | AccessError
export type AttachResult = { ok: true } | { ok: false; error: RepoActionError; path?: string; agents?: string[] }

export function attachErrorFrom(status: number, body: unknown): { error: AttachError; path?: string; agents?: string[] } {
  const code = isRecord(body) ? body.error : undefined
  const path = isRecord(body) && typeof body.path === "string" ? body.path : undefined
  const agents = isRecord(body) && Array.isArray(body.agents) ? body.agents.filter((name): name is string => typeof name === "string") : undefined
  if (typeof code === "string" && (ATTACH_ERRORS as readonly string[]).includes(code)) return { error: code as AttachError, ...(path === undefined ? {} : { path }), ...(agents === undefined ? {} : { agents }) }
  return { error: status === 409 ? "busy" : "failed" }
}

export function repoActionText(error: RepoActionError, agents: readonly string[] = []): string {
  switch (error) {
    case "bad_repo":
      return "Use a GitHub org/repo, or the full path of a local clone."
    case "not_folder_space":
      return "Only a plain-folder project can have repos attached."
    case "missing":
      return "That folder does not exist."
    case "not_repo_top":
      return "That folder is not the top of a git repository's main checkout."
    case "outside_on_pc":
      return "That folder is outside Got6's own. Add it on the PC."
    case "confirm_outside":
      return "That clone is outside Got6's folder."
    case "too_many":
      return "This project has as many repos as it can hold."
    case "no_managed":
      return "GitHub repos need Got6's workspace folder. Use a local path instead."
    case "other_remote":
      return "Another repo is already in the folder it would be cloned to."
    case "auth":
      return "git could not sign in to GitHub, or the repo does not exist."
    case "clone_failed":
      return "The clone failed. Try again."
    case "cloning":
      return "It is still being cloned. Try again when it is done."
    case "in_use":
      return agents.length > 1 ? `${agents.join(", ")} still have worktrees there and keep them until they end.` : `${agents[0] ?? "An agent"} still has a worktree there and keeps it until it ends.`
    case "not_attached":
      return "That repo is no longer attached."
    case "not_found":
      return "This project is gone."
    case "busy":
      return "Got6 is busy. Try again in a moment."
    case "bad_prefix":
      return "A prefix is 1 to 12 lowercase letters, digits or dashes."
    case "prefix_taken":
      return "Another project already uses that prefix."
    case "no_git":
      return "Creating a repo needs git. Install git (git-scm.com), then try again."
    case "bad_name":
      return "Give the repo a name, up to 80 characters."
    case "exists":
      return "A folder with that name is already in Got6's repos folder and is not a git repo. Pick another name."
    case "exists_repo":
      return "A repo with that name is already in Got6's folder."
    case "init_failed":
      return "git could not create the repo. Nothing was kept."
    case "network":
      return "Could not reach Got6. Try again."
    case "signed_out":
    case "refused":
      return ACCESS_TEXT[error]
    case "failed":
      return "Could not save. Try again."
  }
}
