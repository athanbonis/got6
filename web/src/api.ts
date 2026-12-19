import { apiFetch } from "./apiFetch.js"
import { isActivityPage, type ActivityPage } from "../../src/shared/activity.js"
import { isReplyUsage, type ReplyUsage } from "../../src/shared/replyUsage.js"
import { isAppState, isMessage, isMessagePage, isRecord, isTranscriptItem } from "../../src/shared/guards.js"
import type { AppState, Message, MessagePage, ReactionEmoji, TranscriptItem, WorktreeInfo } from "../../src/shared/types.js"
import type { PastedRange } from "../../src/shared/pastedText.js"
import { isWorktreeInfo } from "./worktreeCleanup.js"
import { isStandupBusy } from "./standup.js"
import { accessErrorOf, type AccessError } from "./access.js"
import type { AboutError, SpaceAbout } from "../../src/shared/spaceAbout.js"
import { knownFile } from "./attachments.js"
import { isImageId, type FileKind } from "../../src/shared/imageId.js"
import { isSeenTime } from "../../src/shared/unread.js"
import type { UploadError } from "./attachments.js"
import { isOnHost, onHostFrom, setOnHost } from "./onHost.js"
import { editorFoundFrom, openPathErrorFrom, type OpenApp, type OpenPathError } from "./localPaths.js"
import type { WorktreeSetup, WorktreeSetupView } from "../../src/shared/worktreeSetup.js"
import { isSetupView, setupSaveErrorFrom, type SetupSaveError } from "./worktreeSetup.js"
import type { PermissionMode, PermissionModeView } from "../../src/shared/permissionMode.js"
import { isPermissionModeView } from "./permissionMode.js"
import { isStartInMainView, type StartInMainView } from "../../src/shared/startInMain.js"
import type { ExtraReposView } from "../../src/shared/extraRepos.js"
import { extraReposErrorFrom, isExtraReposView, type ExtraReposSaveResult } from "./extraRepos.js"
import { isAddPreviewView, isSpaceReposView, type AddPreviewView, type SpaceReposView } from "../../src/shared/spaceRepos.js"
import { isDuplicatesView, type DuplicatesView } from "./sharedClones.js"
import { isCloneHealth, type CloneHealth } from "../../src/shared/cloneHealth.js"
import { attachErrorFrom, type AttachResult, type RepoActionError } from "./spaceRepos.js"

export type SendError = "start_refused" | "invalid" | "setting_up" | "image_missing" | "images_unsupported" | "reply_missing" | "not_latest" | "agent_changed" | "switch_pending" | "handover_pending" | "spend_cap" | "got6_command" | "hold_failed" | "gone" | "blocked" | "unsupported" | "engine" | "network" | AccessError
// id: the stored message's id; missing when the server kept the message to type later.
export type SendResult = { ok: true; id?: string } | { ok: false; error: SendError }

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

// "signed_out": the server refused this page's session, so polling again cannot help.
export async function fetchState(): Promise<AppState | "signed_out" | null> {
  try {
    const response = await apiFetch("/api/state", { cache: "no-store" })
    if (accessErrorOf(response.status) === "signed_out") return "signed_out"
    if (!response.ok) return null
    const body = await readJson(response)
    if (!isAppState(body)) return null
    setOnHost(onHostFrom(body))
    return body
  } catch {
    return null
  }
}

// Older messages before `before`, in one space or (spaceId null) across all; null when that failed.
export async function fetchMessagePage(spaceId: string | null, before: string, limit: number): Promise<MessagePage | null> {
  const query = new URLSearchParams({ before, limit: String(limit) })
  if (spaceId !== null) query.set("space", spaceId)
  try {
    const response = await apiFetch(`/api/messages?${query.toString()}`, { cache: "no-store" })
    if (!response.ok) return null
    const body = await readJson(response)
    return isMessagePage(body) ? body : null
  } catch {
    return null
  }
}

// Stored messages matching every word, newest first; null when the search failed.
export async function searchMessages(query: string, limit: number, signal?: AbortSignal): Promise<Message[] | null> {
  try {
    const response = await apiFetch(`/api/search?${new URLSearchParams({ q: query, limit: String(limit) }).toString()}`, { cache: "no-store", signal })
    if (!response.ok) return null
    const body = await readJson(response)
    return isRecord(body) && Array.isArray(body.messages) && body.messages.every(isMessage) ? body.messages : null
  } catch {
    return null
  }
}

// Tells the server which spaces were seen; it keeps only moves forward.
export async function saveReadState(seen: Readonly<Record<string, string>>): Promise<boolean> {
  try {
    const response = await apiFetch("/api/read-state", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ seen }) })
    return response.ok
  } catch {
    return false
  }
}

export type UnreadResult ={ ok: true; seen: string | null } | { ok: false }

export function unreadResultFrom(body: unknown): UnreadResult {
  const seen = isRecord(body) ? body.seen : undefined
  return seen === null || isSeenTime(seen) ? { ok: true, seen } : { ok: false }
}

// The one call that moves a space's read point back; seen is where it now stands.
export async function markSpaceUnread(spaceId: string, beforeMessageId?: string): Promise<UnreadResult> {
  try {
    const response = await apiFetch("/api/read-state/unread", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ spaceId, beforeMessageId }) })
    return response.ok ? unreadResultFrom(await readJson(response)) : { ok: false }
  } catch {
    return { ok: false }
  }
}

export function sendErrorFrom(status: number, body: unknown): SendError {
  const access = accessErrorOf(status)
  if (access !== null) return access
  const code = isRecord(body) ? body.error : undefined
  if (code === "bad_reply_to") return "reply_missing"
  if (code === "image_missing") return "image_missing"
  if (code === "images_unsupported") return "images_unsupported"
  if (code === "not_latest") return "not_latest"
  if (code === "agent_changed") return "agent_changed"
  if (code === "switch_pending") return "switch_pending"
  if (code === "handover_pending") return "handover_pending"
  if (code === "spend_cap") return "spend_cap"
  if (code === "got6_command") return "got6_command"
  if (code === "setting_up") return "setting_up"
  if (code === "hold_failed") return "hold_failed"
  if (status === 409 || code === "agent_blocked") return "blocked"
  if (status === 422 || code === "unsupported_agent") return "unsupported"
  if (status === 404) return code === "start_refused" ? "start_refused" : "gone"
  if (status === 400) return "invalid"
  return "engine"
}

export async function sendMessage(paneId: string, text: string, replyTo: string | null, images: readonly string[] = [], pastes: readonly PastedRange[] = []): Promise<SendResult> {
  const sentFiles = images.flatMap((id) => {
    const file = knownFile(id)
    return file === undefined ? [] : [{ id, name: file.name, size: file.size }]
  })
  try {
    const response = await apiFetch("/api/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paneId, text, ...(replyTo === null ? {} : { replyTo }), ...(images.length > 0 ? { images } : {}), ...(sentFiles.length > 0 ? { files: sentFiles } : {}), ...(pastes.length > 0 ? { pastes } : {}) }),
    })
    const body = await readJson(response)
    if (response.ok) return isRecord(body) && typeof body.id === "string" ? { ok: true, id: body.id } : { ok: true }
    return { ok: false, error: sendErrorFrom(response.status, body) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export type UploadResult = { ok: true; id: string } | { ok: false; error: UploadError }

export function uploadErrorFrom(status: number): UploadError {
  const access = accessErrorOf(status)
  if (access !== null) return access
  if (status === 413) return "too_large"
  if (status === 415 || status === 400) return "not_an_image"
  return "failed"
}

// The raw bytes; the server checks the type itself and picks the file name.
// as: the file kind asked for (html, pdf, txt, ...); none for a picture.
export async function uploadImage(file: Blob, as?: FileKind): Promise<UploadResult> {
  try {
    const response = await apiFetch(as === undefined ? "/api/images" : `/api/images?as=${as}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file })
    if (!response.ok) return { ok: false, error: uploadErrorFrom(response.status) }
    const body = await readJson(response)
    const id = isRecord(body) ? body.id : undefined
    return isImageId(id) ? { ok: true, id } : { ok: false, error: "failed" }
  } catch {
    return { ok: false, error: "network" }
  }
}

// 👍 also sends the go-ahead, so it fails the way a message send does.
export async function react(messageId: string, emoji: ReactionEmoji): Promise<SendResult> {
  try {
    const response = await apiFetch(`/api/messages/${encodeURIComponent(messageId)}/reactions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ emoji }),
    })
    if (response.ok) return { ok: true }
    const body = await readJson(response)
    // Already given, maybe from another tab: what was asked for is done.
    if (isRecord(body) && body.error === "already_reacted") return { ok: true }
    return { ok: false, error: sendErrorFrom(response.status, body) }
  } catch {
    return { ok: false, error: "network" }
  }
}

// Update when idle, or stop waiting for it; false when the server refused or could not be reached.
export async function requestUpdate(cancel = false): Promise<boolean> {
  try {
    const response = await apiFetch(cancel ? "/api/update/cancel" : "/api/update", { method: "POST" })
    return response.ok
  } catch {
    return false
  }
}

// Checks for an update now. The update view, or false when the check failed or could not be reached.
export async function checkForUpdate(): Promise<unknown> {
  try {
    const response = await apiFetch("/api/update/check", { method: "POST" })
    return response.ok ? await response.json() : false
  } catch {
    return false
  }
}

// False when the request is no longer waiting (answered, timed out or its agent stopped) or the call failed.
// "always": allow, and save the card's rule for the agent's space ("Don't ask again").
export async function answerPermission(id: string, decision: "allow" | "deny" | "always"): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/permissions/${encodeURIComponent(id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision }) })
    return response.ok
  } catch {
    return false
  }
}

export type StartError =
  | "bad_name"
  | "name_taken"
  | "bad_folder"
  | "no_folder"
  | "not_a_repo"
  | "no_worktree_support"
  | "busy"
  | "standup"
  | "unsupported_agent"
  | "not_found"
  | "create_failed"
  | "start_failed"
  | "worktree_failed"
  | "bad_model"
  | "bad_effort"
  | "bad_provider"
  | "bad_grant"
  | "grant_space"
  | "integration_args_refused"
  | "no_resume_support"
  | "bad_resume"
  | "session_in_use"
  | "session_not_found"
  | "resume_needs_folder"
  | "folder_changed"
  | "network"
  | AccessError
  | "unknown"
// paneId is null when the server did not say. argsDropped: an integration's start arguments were left out, as this agent kind cannot take them.
export type StartResult = { ok: true; paneId: string | null; argsDropped?: boolean } | { ok: false; error: StartError }

const START_ERRORS: readonly StartError[] = [
  "bad_name",
  "name_taken",
  "bad_folder",
  "no_folder",
  "not_a_repo",
  "no_worktree_support",
  "busy",
  "unsupported_agent",
  "not_found",
  "create_failed",
  "start_failed",
  "worktree_failed",
  "bad_model",
  "bad_effort",
  "bad_provider",
  "bad_grant",
  "grant_space",
  "integration_args_refused",
  "no_resume_support",
  "bad_resume",
  "session_in_use",
  "session_not_found",
  "resume_needs_folder",
  "folder_changed",
]

export function startErrorFrom(body: unknown): StartError {
  if (isStandupBusy(body)) return "standup"
  const code = isRecord(body) ? body.error : undefined
  return START_ERRORS.find((error) => error === code) ?? "unknown"
}

// resumeSession: an id to start on, only in a space on an outside folder; the server checks it again.
// The server picks the folder: the space's home, and in Got6's own spaces a worktree of it. A null model or effort starts with the agent's default.
// integration: the folder an integration prepared, and the server's grant for it.
export async function startAgent(workspaceId: string, name: string, kind: string, worktree: boolean, model: string | null = null, lead = true, integration: { cwd: string; grant: string } | null = null, effort: string | null = null, provider: string | null = null, resumeSession: string | null = null): Promise<StartResult> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/agents`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, kind, worktree, lead, ...(model === null ? {} : { model }), ...(effort === null ? {} : { effort }), ...(provider === null ? {} : { provider }), ...(resumeSession === null ? {} : { resume: { sessionId: resumeSession } }), ...(integration ?? {}) }),
    })
    if (response.ok) {
      const body = await readJson(response)
      const paneId = isRecord(body) && typeof body.paneId === "string" ? body.paneId : null
      return isRecord(body) && body.integrationArgs === "dropped" ? { ok: true, paneId, argsDropped: true } : { ok: true, paneId }
    }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, error: startErrorFrom(await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export type SpaceError = "bad_name" | "name_taken" | "bad_folder" | "project_failed" | "folder_failed" | "busy" | "standup" | "create_failed" | "bad_grant" | "folder_refused" | "not_a_repo" | "list_full" | "save_failed" | "needs_approval" | "network" | AccessError | "unknown"
export type CreateSpaceResult = { ok: true; workspaceId: string } | { ok: false; error: SpaceError }

const SPACE_ERRORS: readonly SpaceError[] = ["bad_name", "name_taken", "bad_folder", "project_failed", "folder_failed", "busy", "create_failed", "bad_grant", "folder_refused", "not_a_repo", "list_full", "save_failed", "needs_approval"]

export function spaceErrorFrom(body: unknown): SpaceError {
  if (isStandupBusy(body)) return "standup"
  const code = isRecord(body) ? body.error : undefined
  return SPACE_ERRORS.find((error) => error === code) ?? "unknown"
}

// A null cwd asks Got6 to make a new plain folder (with SPACE.md) for the space. A grant names a folder an integration prepared.
// approve: the owner approves this git folder outside Got6's folder, and the space is made on it.
export async function createSpace(name: string, cwd: string | null, grant: string | null = null, approve = false): Promise<CreateSpaceResult> {
  try {
    const response = await apiFetch("/api/spaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(cwd === null ? { name } : { name, cwd, ...(grant === null ? {} : { grant }), ...(approve ? { approve: true } : {}) }),
    })
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    const body = await readJson(response)
    if (!response.ok) return { ok: false, error: spaceErrorFrom(body) }
    return isRecord(body) && typeof body.workspaceId === "string" ? { ok: true, workspaceId: body.workspaceId } : { ok: false, error: "unknown" }
  } catch {
    return { ok: false, error: "network" }
  }
}

export type CloneRepoError = "bad_repo" | "cloning" | "other_remote" | "auth" | "clone_failed" | "network" | AccessError | "unknown"
export type CloneRepoResult = { ok: true; path: string } | { ok: false; error: CloneRepoError }
const CLONE_ERRORS: readonly CloneRepoError[] = ["bad_repo", "cloning", "other_remote", "auth", "clone_failed"]

export function cloneErrorFrom(body: unknown): CloneRepoError {
  const code = isRecord(body) ? body.error : undefined
  return CLONE_ERRORS.find((error) => error === code) ?? "unknown"
}

// Clones into Got6's folder, or finds the earlier clone; can take minutes.
export async function cloneRepo(repo: string): Promise<CloneRepoResult> {
  try {
    const response = await apiFetch("/api/repos/clone", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repo }),
    })
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    const body = await readJson(response)
    if (!response.ok) return { ok: false, error: cloneErrorFrom(body) }
    return isRecord(body) && typeof body.path === "string" ? { ok: true, path: body.path } : { ok: false, error: "unknown" }
  } catch {
    return { ok: false, error: "network" }
  }
}

export type EndError = "not_found" | "changed" | "busy" | "standup" | "engine" | "network" | AccessError
export type EndResult = { ok: true } | { ok: false; error: EndError }

// expectName is the name the user confirmed; the server refuses if the pane now holds another agent.
// Worktrees Got6 made for these agents; empty when there are none or the check failed.
async function fetchWorktrees(url: string, key: string): Promise<WorktreeInfo[]> {
  try {
    const response = await apiFetch(url, { cache: "no-store" })
    if (!response.ok) return []
    const body = await readJson(response)
    const value = isRecord(body) ? body[key] : undefined
    const list = Array.isArray(value) ? value : [value]
    return list.filter(isWorktreeInfo)
  } catch {
    return []
  }
}

export function fetchAgentWorktree(paneId: string): Promise<WorktreeInfo[]> {
  return fetchWorktrees(`/api/agents/${encodeURIComponent(paneId)}/worktree`, "worktree")
}

export function fetchSpaceWorktrees(workspaceId: string): Promise<WorktreeInfo[]> {
  return fetchWorktrees(`/api/spaces/${encodeURIComponent(workspaceId)}/worktrees`, "worktrees")
}

export async function endAgent(paneId: string, expectName: string, worktree = { remove: false, anyway: false }): Promise<EndResult> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectName, removeWorktree: worktree.remove, removeAnyway: worktree.anyway }),
    })
    if (response.ok) return { ok: true }
    return { ok: false, error: endErrorFrom(response.status, await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export function endErrorFrom(status: number, body: unknown): EndError {
  const access = accessErrorOf(status)
  if (access !== null) return access
  if (status === 404) return "not_found"
  if (isStandupBusy(body)) return "standup"
  const code = isRecord(body) ? body.error : undefined
  return code === "changed" || code === "busy" ? code : "engine"
}

export type RenameError = "bad_name" | "name_taken" | "not_found" | "busy" | "standup" | "rename_failed" | "network" | AccessError | "unknown"
export type RenameResult = { ok: true } | { ok: false; error: RenameError }
const RENAME_ERRORS: readonly RenameError[] = ["bad_name", "name_taken", "not_found", "busy", "rename_failed"]

export function renameErrorFrom(body: unknown): RenameError {
  if (isStandupBusy(body)) return "standup"
  const code = isRecord(body) ? body.error : undefined
  return RENAME_ERRORS.find((error) => error === code) ?? "unknown"
}

export async function renameSpace(workspaceId: string, name: string): Promise<RenameResult> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    })
    if (response.ok) return { ok: true }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, error: renameErrorFrom(await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export type AgentRenameError = "bad_name" | "name_taken" | "not_found" | "busy" | "standup" | "rename_failed" | "network" | AccessError | "unknown"
export type AgentRenameResult = { ok: true } | { ok: false; error: AgentRenameError }
const AGENT_RENAME_ERRORS: readonly AgentRenameError[] = ["bad_name", "name_taken", "not_found", "busy", "rename_failed"]

export function agentRenameErrorFrom(body: unknown): AgentRenameError {
  if (isStandupBusy(body)) return "standup"
  const code = isRecord(body) ? body.error : undefined
  return AGENT_RENAME_ERRORS.find((error) => error === code) ?? "unknown"
}

export async function renameAgent(paneId: string, name: string): Promise<AgentRenameResult> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    })
    if (response.ok) return { ok: true }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, error: agentRenameErrorFrom(await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export type CloseSpaceError = "confirm_mismatch" | "busy" | "standup" | "not_found" | "close_failed" | "network" | AccessError | "unknown"
export type CloseSpaceResult = { ok: true } | { ok: false; error: CloseSpaceError }
const CLOSE_SPACE_ERRORS: readonly CloseSpaceError[] = ["confirm_mismatch", "busy", "not_found", "close_failed"]

export function closeSpaceErrorFrom(body: unknown): CloseSpaceError {
  if (isStandupBusy(body)) return "standup"
  const code = isRecord(body) ? body.error : undefined
  return CLOSE_SPACE_ERRORS.find((error) => error === code) ?? "unknown"
}

export async function closeSpace(workspaceId: string, confirmName: string, worktrees: { remove: string[]; anyway: string[] } = { remove: [], anyway: [] }): Promise<CloseSpaceResult> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmName, removeWorktrees: worktrees.remove, removeAnyway: worktrees.anyway }),
    })
    if (response.ok) return { ok: true }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, error: closeSpaceErrorFrom(await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export type AboutSaveError = AboutError | "not_found" | "busy" | "standup" | "save_failed" | "network" | AccessError | "unknown"
export type AboutSaveResult = { ok: true } | { ok: false; error: AboutSaveError; index?: number }
const ABOUT_SAVE_ERRORS: readonly AboutSaveError[] = ["bad_body", "bad_topic", "too_many_links", "bad_label", "bad_url", "not_found", "busy", "save_failed"]

export function aboutSaveErrorFrom(body: unknown): { error: AboutSaveError; index?: number } {
  if (isStandupBusy(body)) return { error: "standup" }
  const code = isRecord(body) ? body.error : undefined
  const error = ABOUT_SAVE_ERRORS.find((known) => known === code) ?? "unknown"
  const index = isRecord(body) && typeof body.index === "number" ? body.index : undefined
  return index === undefined ? { error } : { error, index }
}

// auto: the auto link ids this page showed and kept; one it showed and dropped is removed for good.
export async function saveSpaceAbout(workspaceId: string, about: SpaceAbout, auto?: { seen: string[]; kept: string[] }): Promise<AboutSaveResult> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/about`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(auto === undefined ? about : { ...about, autoSeen: auto.seen, autoKept: auto.kept }),
    })
    if (response.ok) return { ok: true }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, ...aboutSaveErrorFrom(await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

// Puts back an earlier topic version.
export async function restoreSpaceTopic(workspaceId: string, index: number): Promise<AboutSaveResult> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/about/restore`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ index }),
    })
    if (response.ok) return { ok: true }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, ...aboutSaveErrorFrom(await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export async function fetchTranscript(messageId: string): Promise<TranscriptItem[] | null> {
  try {
    const response = await apiFetch(`/api/messages/${encodeURIComponent(messageId)}/transcript`, { cache: "no-store" })
    if (!response.ok) return null
    const body = await readJson(response)
    return Array.isArray(body) && body.every(isTranscriptItem) ? body : null
  } catch {
    return null
  }
}

// One page of a reply's "What it did" log; null when it could not be loaded.
export async function fetchActivity(messageId: string, from: number): Promise<ActivityPage | null> {
  try {
    const response = await apiFetch(`/api/messages/${encodeURIComponent(messageId)}/activity?from=${from}`, { cache: "no-store" })
    if (!response.ok) return null
    const body = await readJson(response)
    return isActivityPage(body) ? body : null
  } catch {
    return null
  }
}

// What a reply cost, measured; null when nothing was measured or it could not be loaded.
export async function fetchReplyUsage(messageId: string): Promise<ReplyUsage | null> {
  try {
    const response = await apiFetch(`/api/messages/${encodeURIComponent(messageId)}/usage`, { cache: "no-store" })
    if (!response.ok) return null
    const body = await readJson(response)
    return isReplyUsage(body) ? body : null
  } catch {
    return null
  }
}

export type ProfileError = "bad_name" | "network" | AccessError | "unknown"
export type ProfileResult = { ok: true } | { ok: false; error: ProfileError }

export function profileErrorFrom(body: unknown): ProfileError {
  return isRecord(body) && body.error === "bad_name" ? "bad_name" : "unknown"
}

// An empty name resets to the default.
export async function saveDisplayName(displayName: string): Promise<ProfileResult> {
  try {
    const response = await apiFetch("/api/profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName }),
    })
    if (response.ok) return { ok: true }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, error: profileErrorFrom(await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

// Shows a local folder, or a file inside its folder, in the file manager on the server's machine, or opens it in VS Code.
export async function openLocalPath(path: string, app: OpenApp = "files"): Promise<{ ok: true } | { ok: false; error: OpenPathError }> {
  try {
    const response = await apiFetch("/api/open-path", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, app }) })
    if (response.ok) return { ok: true }
    return { ok: false, error: openPathErrorFrom(response.status, await readJson(response)) }
  } catch {
    return { ok: false, error: "failed" }
  }
}

let codeCheck: Promise<boolean> | null = null

// Asked once per page load; a network failure is asked again next time.
export function vsCodeFound(): Promise<boolean> {
  if (!isOnHost()) return Promise.resolve(false)
  codeCheck ??= apiFetch("/api/open-path/editor").then(
    async (response) => response.ok && editorFoundFrom(await readJson(response)),
    () => {
      codeCheck = null
      return false
    },
  )
  return codeCheck
}

export async function fetchWorktreeSetup(workspaceId: string): Promise<WorktreeSetupView | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/worktree-setup`, { cache: "no-store" })
    if (!response.ok) return null
    const body = await readJson(response)
    return isSetupView(body) ? body : null
  } catch {
    return null
  }
}

export async function saveWorktreeSetup(workspaceId: string, setup: WorktreeSetup): Promise<{ ok: true } | { ok: false; error: SetupSaveError }> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/worktree-setup`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(setup),
    })
    if (response.ok) return { ok: true }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, error: setupSaveErrorFrom(response.status, await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export async function fetchPermissionMode(workspaceId: string): Promise<PermissionModeView | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/permission-mode`, { cache: "no-store" })
    if (!response.ok) return null
    const body = await readJson(response)
    return isPermissionModeView(body) ? body : null
  } catch {
    return null
  }
}

// The space's "Don't ask again" rules; null when they cannot be read.
export async function fetchAllowRules(workspaceId: string): Promise<string[] | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/allow-rules`, { cache: "no-store" })
    if (!response.ok) return null
    const body = await readJson(response)
    return isRecord(body) && Array.isArray(body.rules) && body.rules.every((rule) => typeof rule === "string") ? (body.rules as string[]) : null
  } catch {
    return null
  }
}

export async function removeAllowRule(workspaceId: string, rule: string): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/allow-rules`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ rule }) })
    return response.ok
  } catch {
    return false
  }
}

// Errors read like the worktree setup's: busy, gone, signed out, network or failed.
export async function savePermissionMode(workspaceId: string, mode: PermissionMode): Promise<{ ok: true } | { ok: false; error: SetupSaveError }> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/permission-mode`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode }),
    })
    if (response.ok) return { ok: true }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, error: setupSaveErrorFrom(response.status, await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

// Removes the start limits an integration left on the space.
export async function clearSpaceLimits(workspaceId: string): Promise<{ ok: true } | { ok: false; error: SetupSaveError }> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/limits`, { method: "DELETE" })
    if (response.ok) return { ok: true }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, error: setupSaveErrorFrom(response.status, await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export async function fetchStartInMain(workspaceId: string): Promise<StartInMainView | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/start-in-main`, { cache: "no-store" })
    if (!response.ok) return null
    const body = await readJson(response)
    return isStartInMainView(body) ? body : null
  } catch {
    return null
  }
}

export async function saveStartInMain(workspaceId: string, on: boolean): Promise<{ ok: true } | { ok: false; error: SetupSaveError }> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/start-in-main`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ on }),
    })
    if (response.ok) return { ok: true }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, error: setupSaveErrorFrom(response.status, await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

// Spaces as folders: a plain-folder space's attached repos, and each repo's own worktree settings.
export async function fetchSpaceRepos(workspaceId: string): Promise<SpaceReposView | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/repos`, { cache: "no-store" })
    if (!response.ok) return null
    const body = await readJson(response)
    return isSpaceReposView(body) ? body : null
  } catch {
    return null
  }
}

async function repoAction(url: string, method: "POST" | "DELETE", payload: Record<string, unknown>): Promise<AttachResult> {
  try {
    const response = await apiFetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(payload) })
    if (response.ok) return { ok: true }
    const failed = attachErrorFrom(response.status, await readJson(response))
    // Its own 403: the folder must be approved on the PC, and the text says so.
    if (failed.error === "outside_on_pc") return { ok: false, ...failed }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, ...failed }
  } catch {
    return { ok: false, error: "network" }
  }
}

export function attachRepo(workspaceId: string, repo: string, confirm: boolean): Promise<AttachResult> {
  return repoAction(`/api/spaces/${encodeURIComponent(workspaceId)}/repos`, "POST", { repo, ...(confirm ? { confirm: true } : {}) })
}

export function detachRepo(workspaceId: string, repoId: string, confirm: boolean): Promise<AttachResult> {
  return repoAction(`/api/spaces/${encodeURIComponent(workspaceId)}/repos/${encodeURIComponent(repoId)}`, "DELETE", confirm ? { confirm: true } : {})
}

export async function fetchRepoSettings(repoId: string): Promise<WorktreeSetupView | null> {
  try {
    const response = await apiFetch(`/api/repos/${encodeURIComponent(repoId)}/settings`, { cache: "no-store" })
    if (!response.ok) return null
    const body = await readJson(response)
    return isSetupView(body) ? body : null
  } catch {
    return null
  }
}

export async function saveRepoSettings(repoId: string, setup: WorktreeSetup): Promise<{ ok: true } | { ok: false; error: SetupSaveError }> {
  try {
    const response = await apiFetch(`/api/repos/${encodeURIComponent(repoId)}/settings`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(setup) })
    if (response.ok) return { ok: true }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, error: setupSaveErrorFrom(response.status, await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export async function fetchExtraRepos(workspaceId: string): Promise<ExtraReposView | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/extra-repos`, { cache: "no-store" })
    if (!response.ok) return null
    const body = await readJson(response)
    return isExtraReposView(body) ? body : null
  } catch {
    return null
  }
}

export async function saveExtraRepos(workspaceId: string, repos: readonly string[]): Promise<ExtraReposSaveResult> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/extra-repos`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repos }),
    })
    if (response.ok) return { ok: true }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, ...extraReposErrorFrom(response.status, await readJson(response)) }
  } catch {
    return { ok: false, error: "network" }
  }
}

// Shared clones: what adding a repo will do, a fetch for the clone, the space's branch prefix, duplicate clones.
export async function previewAttach(workspaceId: string, repo: string): Promise<AddPreviewView | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/repos/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ repo }) })
    if (!response.ok) return null
    const body = await readJson(response)
    return isAddPreviewView(body) ? body : null
  } catch {
    return null
  }
}

export async function fetchRepoClone(repoId: string): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/repos/${encodeURIComponent(repoId)}/fetch`, { method: "POST" })
    if (!response.ok) return false
    const body = await readJson(response)
    return isRecord(body) && body.ok === true
  } catch {
    return false
  }
}

export async function saveBranchPrefix(workspaceId: string, prefix: string): Promise<{ ok: true; prefix: string } | { ok: false; error: RepoActionError }> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/branch-prefix`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefix }) })
    const body = await readJson(response)
    if (response.ok) return { ok: true, prefix: isRecord(body) && typeof body.prefix === "string" ? body.prefix : prefix }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, error: attachErrorFrom(response.status, body).error }
  } catch {
    return { ok: false, error: "network" }
  }
}

export async function fetchDuplicates(): Promise<DuplicatesView | null> {
  try {
    const response = await apiFetch("/api/repos/duplicates", { cache: "no-store" })
    if (!response.ok) return null
    const body = await readJson(response)
    return isDuplicatesView(body) ? body : null
  } catch {
    return null
  }
}

export type MergeDuplicatesResult = { ok: true; moved: string[]; failed: string[]; blocked: Array<{ path: string; why: string }> } | { ok: false; error: RepoActionError }

export async function mergeDuplicates(github: string): Promise<MergeDuplicatesResult> {
  try {
    const response = await apiFetch("/api/repos/duplicates/merge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ github }) })
    const body = await readJson(response)
    if (response.ok && isRecord(body)) {
      const names = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [])
      const blocked = Array.isArray(body.blocked) ? body.blocked.flatMap((item) => (isRecord(item) && typeof item.path === "string" && typeof item.why === "string" ? [{ path: item.path, why: item.why }] : [])) : []
      return { ok: true, moved: names(body.moved), failed: names(body.failed), blocked }
    }
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    return { ok: false, error: attachErrorFrom(response.status, body).error }
  } catch {
    return { ok: false, error: "network" }
  }
}

export interface SharedCloneItem {
  id: string
  name: string
  github: string
  path: string
  spaces: number
}

export async function fetchSharedClones(): Promise<SharedCloneItem[] | null> {
  try {
    const response = await apiFetch("/api/repos/clones", { cache: "no-store" })
    const body = response.ok ? await readJson(response) : null
    if (!isRecord(body) || !Array.isArray(body.clones)) return null
    return body.clones.flatMap((item) => (isRecord(item) && typeof item.id === "string" && typeof item.name === "string" && typeof item.github === "string" && typeof item.path === "string" && typeof item.spaces === "number" ? [{ id: item.id, name: item.name, github: item.github, path: item.path, spaces: item.spaces }] : []))
  } catch {
    return null
  }
}

export async function checkSharedClone(id: string): Promise<CloneHealth | null> {
  try {
    const response = await apiFetch(`/api/repos/${encodeURIComponent(id)}/health`, { cache: "no-store" })
    const body = response.ok ? await readJson(response) : null
    return isCloneHealth(body) ? body : null
  } catch {
    return null
  }
}

// The server's refusal body (null when there was none) when not removed.
export async function removeSharedClone(id: string): Promise<{ removed: true } | { removed: false; body: unknown }> {
  try {
    const response = await apiFetch(`/api/repos/${encodeURIComponent(id)}/clone`, { method: "DELETE" })
    return response.ok ? { removed: true } : { removed: false, body: await readJson(response) }
  } catch {
    return { removed: false, body: null }
  }
}

export async function dismissOldCopy(path: string): Promise<boolean> {
  try {
    const response = await apiFetch("/api/repos/old-copies", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) })
    return response.ok
  } catch {
    return false
  }
}
