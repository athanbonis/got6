import { checkEmoji } from "../../src/shared/emoji.js"
import { DEFAULT_PERMISSION_MODE, type PermissionMode } from "../../src/shared/permissionMode.js"
import { parseRepoSpec } from "../../src/shared/repoSpec.js"
import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import { checkSpaceName } from "../../src/shared/spaceName.js"
import type { CloneRepoError, CloneRepoResult, CreateSpaceResult, SpaceError } from "./api.js"
import { STANDUP_BUSY_TEXT } from "./standup.js"

export const SPACE_ERROR_TEXT: Record<SpaceError, string> = {
  bad_name: "Use 1 to 40 letters, digits, spaces, dots, dashes or underscores, starting with a letter or digit.",
  name_taken: "A space with that name already exists.",
  bad_folder: "Got6 could not find the space's folder.",
  project_failed: "Got6 could not make a project folder. Check that git is installed.",
  folder_failed: "Got6 could not make the space's folder.",
  busy: "Something else is being created. Try again in a moment.",
  standup: STANDUP_BUSY_TEXT,
  create_failed: "Got6 could not create the space.",
  bad_grant: "That folder is no longer ready. Try again.",
  network: "Could not reach Got6. Try again.",
  signed_out: SIGNED_OUT_TEXT,
  unknown: "Something went wrong. Check the board before trying again.",
}

export const CLONE_ERROR_TEXT: Record<CloneRepoError, string> = {
  bad_repo: "Use org/repo or https://github.com/org/repo.",
  cloning: "That repo is already being cloned. Try again in a moment.",
  other_remote: "Got6's folder for that repo holds something else. Move it away first.",
  auth: "Could not reach that repo. Sign in with gh or git first.",
  clone_failed: "Could not clone that repo.",
  network: "Could not reach Got6. Try again.",
  signed_out: SIGNED_OUT_TEXT,
  unknown: "Something went wrong while cloning.",
}

export interface NewSpaceForm {
  name: string
  emoji: string
  // Empty for a plain folder.
  repo: string
}

export type CheckedSpace = { ok: true; name: string; emoji: string; repo: string | null } | { ok: false; error: string }

// The form's text checked the way the server will; the error is what to show.
export function checkNewSpace(form: NewSpaceForm, takenLabels: readonly string[]): CheckedSpace {
  const named = checkSpaceName(form.name, takenLabels)
  if (!named.ok) return { ok: false, error: SPACE_ERROR_TEXT[named.error] }
  const picked = checkEmoji(form.emoji)
  if (!picked.ok) return { ok: false, error: "Pick one emoji, or None." }
  const repo = form.repo.trim()
  if (repo !== "" && parseRepoSpec(repo) === null) return { ok: false, error: CLONE_ERROR_TEXT.bad_repo }
  return { ok: true, name: named.name, emoji: picked.emoji, repo: repo === "" ? null : repo }
}

// A space without a repo is a plain folder; repos can be attached later.
export const EMPTY_SPACE_TEXT = { option: "A plain folder, no repo", hint: "Leave empty for a plain folder with SPACE.md. Attach repos later in Settings." } as const

// A name to suggest from a repo, when the name is still empty; "" when there is none.
export function nameFromRepo(repo: string): string {
  return parseRepoSpec(repo)?.repo.slice(0, 40) ?? ""
}

export interface NewSpaceDeps {
  clone: (repo: string) => Promise<CloneRepoResult>
  create: (name: string, folder: string | null) => Promise<CreateSpaceResult>
  setEmoji: (workspaceId: string, emoji: string) => Promise<unknown>
  setMode?: (workspaceId: string, mode: PermissionMode) => Promise<{ ok: boolean }>
}

export type NewSpaceResult = { ok: true; workspaceId: string; modeSaved: boolean } | { ok: false; error: string }

// Clone if a repo is given, create the space, then its emoji and permission mode. The space exists once created;
// a failed emoji or mode save only leaves the default.
export async function createNewSpace(space: Extract<CheckedSpace, { ok: true }>, mode: PermissionMode, deps: NewSpaceDeps, onPhase: (phase: "cloning" | "creating") => void = () => undefined): Promise<NewSpaceResult> {
  let folder: string | null = null
  if (space.repo !== null) {
    onPhase("cloning")
    const cloned = await deps.clone(space.repo)
    if (!cloned.ok) return { ok: false, error: CLONE_ERROR_TEXT[cloned.error] }
    folder = cloned.path
  }
  onPhase("creating")
  const created = await deps.create(space.name, folder)
  if (!created.ok) return { ok: false, error: SPACE_ERROR_TEXT[created.error] }
  if (space.emoji !== "") await deps.setEmoji(created.workspaceId, space.emoji).catch(() => undefined)
  let modeSaved = true
  if (mode !== DEFAULT_PERMISSION_MODE && deps.setMode) modeSaved = (await deps.setMode(created.workspaceId, mode).catch(() => ({ ok: false }))).ok
  return { ok: true, workspaceId: created.workspaceId, modeSaved }
}
