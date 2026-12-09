import type { AvatarChoice } from "../../src/shared/avatars.js"
import { apiFetch } from "./apiFetch.js"

export type AvatarError = "changed" | "gone" | "failed"
export type AvatarResult = { ok: true } | { ok: false; error: AvatarError }

export function avatarErrorFrom(status: number): AvatarError {
  if (status === 409) return "changed"
  if (status === 404) return "gone"
  return "failed"
}

export function avatarErrorText(name: string, error: AvatarError): string {
  if (error === "changed") return `That pane no longer holds ${name}.`
  if (error === "gone") return `${name} is no longer running.`
  return "Could not change the avatar. Try again."
}

async function put(url: string, body: unknown): Promise<AvatarResult> {
  try {
    const response = await apiFetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    return response.ok ? { ok: true } : { ok: false, error: avatarErrorFrom(response.status) }
  } catch {
    return { ok: false, error: "failed" }
  }
}

// expectName is the name the owner saw; the server refuses if the pane now holds another agent.
export function setAgentAvatar(paneId: string, avatar: AvatarChoice | null, expectName: string): Promise<AvatarResult> {
  return put(`/api/agents/${encodeURIComponent(paneId)}/avatar`, { avatar, expectName })
}

export function setMyAvatar(avatar: AvatarChoice | null): Promise<AvatarResult> {
  return put("/api/profile/avatar", { avatar })
}
