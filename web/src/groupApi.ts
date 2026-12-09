import { isRecord } from "../../src/shared/guards.js"
import { SIGNED_OUT_STATUS } from "../../src/shared/signedOut.js"
import { apiFetch } from "./apiFetch.js"
import { isStandupBusy } from "./standup.js"
import type { GroupErrorCode } from "./spaceGroups.js"

export type GroupResult = { ok: true } | { ok: false; error: GroupErrorCode }
// before: the group it goes in front of, or null for last.
export type GroupPatch = { name: string; emoji?: string } | { emoji: string } | { collapsed: boolean } | { move: "up" | "down" } | { before: string | null }

const GROUP_ERRORS: readonly GroupErrorCode[] = ["bad_name", "bad_emoji", "name_taken", "too_many", "not_found", "busy", "save_failed"]

export function groupErrorFrom(status: number, body: unknown): GroupErrorCode {
  if (status === SIGNED_OUT_STATUS) return "signed_out"
  if (isStandupBusy(body)) return "standup"
  const code = isRecord(body) ? body.error : undefined
  return GROUP_ERRORS.find((error) => error === code) ?? "unknown"
}

async function send(url: string, method: string, body?: unknown): Promise<GroupResult> {
  try {
    const response = await apiFetch(url, {
      method,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    })
    if (response.ok) return { ok: true }
    const json: unknown = await response.json().catch(() => null)
    return { ok: false, error: groupErrorFrom(response.status, json) }
  } catch {
    return { ok: false, error: "network" }
  }
}

export type CreateGroupResult = { ok: true; id: string } | { ok: false; error: GroupErrorCode }

export async function createGroup(name: string, emoji = ""): Promise<CreateGroupResult> {
  try {
    const response = await apiFetch("/api/groups", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, emoji }) })
    const json: unknown = await response.json().catch(() => null)
    if (!response.ok) return { ok: false, error: groupErrorFrom(response.status, json) }
    return isRecord(json) && typeof json.id === "string" ? { ok: true, id: json.id } : { ok: false, error: "unknown" }
  } catch {
    return { ok: false, error: "network" }
  }
}

export function updateGroup(id: string, patch: GroupPatch): Promise<GroupResult> {
  return send(`/api/groups/${encodeURIComponent(id)}`, "PATCH", patch)
}

export function deleteGroup(id: string): Promise<GroupResult> {
  return send(`/api/groups/${encodeURIComponent(id)}`, "DELETE")
}

// groupId null moves the space back to ungrouped.
export function moveSpaceToGroup(workspaceId: string, groupId: string | null): Promise<GroupResult> {
  return send(`/api/spaces/${encodeURIComponent(workspaceId)}/group`, "PUT", { groupId })
}

// Puts the space in a section (groupId null is Spaces), before another space or last.
export function placeSpace(workspaceId: string, groupId: string | null, before: string | null): Promise<GroupResult> {
  return send(`/api/spaces/${encodeURIComponent(workspaceId)}/place`, "PUT", { groupId, before })
}

// "" clears it.
export function setSpaceEmoji(workspaceId: string, emoji: string): Promise<GroupResult> {
  return send(`/api/spaces/${encodeURIComponent(workspaceId)}/emoji`, "PUT", { emoji })
}
