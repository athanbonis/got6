import { isRecord } from "./guards.js"

// Spaces as folders (beta): the repos attached to a plain-folder space, as the Settings tab shows them.
export interface AttachedRepo {
  id: string
  // The name agents and the owner use: the repo part of org/repo, else the folder name.
  name: string
  path: string
  github?: string
  // "" when none.
  setup: string
  // How many other spaces use the same clone; never their names.
  sharedWith?: number
  // When the clone was last fetched (ms).
  fetchedAt?: number
  // The last fetch failed for a missing sign-in; gone once a fetch works.
  needsSignIn?: true
}

export interface SpaceReposView {
  repos: AttachedRepo[]
  // This space's branch prefix for shared repos; null until one is made or set.
  prefix?: string | null
}

// What adding a repo will do, for the card (see POST .../repos/preview).
export type AddPreviewView = { kind: "shared"; others: number; path: string } | { kind: "first_time" } | { kind: "other_remote" }

export function isAddPreviewView(value: unknown): value is AddPreviewView {
  if (!isRecord(value)) return false
  if (value.kind === "shared") return typeof value.others === "number" && typeof value.path === "string"
  return value.kind === "first_time" || value.kind === "other_remote"
}

export type AttachError =
  | "bad_repo"
  | "not_folder_space"
  | "missing"
  | "not_repo_top"
  | "confirm_outside"
  | "outside_on_pc"
  | "too_many"
  | "no_managed"
  | "other_remote"
  | "auth"
  | "clone_failed"
  | "cloning"
  | "in_use"
  | "not_attached"
  | "not_found"
  | "busy"
  | "bad_prefix"
  | "prefix_taken"
  | "no_git"
  | "bad_name"
  | "exists"
  | "exists_repo"
  | "init_failed"
  | "failed"

export const ATTACH_ERRORS: readonly AttachError[] = ["bad_prefix", "prefix_taken", "bad_repo", "not_folder_space", "missing", "not_repo_top", "confirm_outside", "outside_on_pc", "too_many", "no_managed", "other_remote", "auth", "clone_failed", "cloning", "in_use", "not_attached", "not_found", "busy", "no_git", "bad_name", "exists", "exists_repo", "init_failed"]

function isAttachedRepo(value: unknown): value is AttachedRepo {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string" && typeof value.path === "string" && typeof value.setup === "string" && (value.github === undefined || typeof value.github === "string")
}

export function isSpaceReposView(value: unknown): value is SpaceReposView {
  return isRecord(value) && Array.isArray(value.repos) && value.repos.every(isAttachedRepo)
}
