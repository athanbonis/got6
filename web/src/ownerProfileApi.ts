import { isRecord } from "../../src/shared/guards.js"
import { isReplyLength, parseOwnerProfile, type OwnerProfile, type OwnerProfilePatch } from "../../src/shared/ownerProfile.js"
import { apiFetch } from "./apiFetch.js"

export interface OwnerView {
  profile: OwnerProfile
  greetingSeen: boolean
  empty: boolean
}

function viewOf(body: unknown): OwnerView | null {
  if (!isRecord(body) || !isRecord(body.profile)) return null
  const raw = body.profile
  const profile = parseOwnerProfile({ ...raw, length: isReplyLength(raw.length) ? raw.length : "" })
  return { profile, greetingSeen: body.greetingSeen === true, empty: body.empty === true }
}

// null when it could not be loaded.
export async function fetchOwnerProfile(): Promise<OwnerView | null> {
  try {
    const response = await apiFetch("/api/owner-profile", { cache: "no-store" })
    return response.ok ? viewOf(await response.json().catch(() => null)) : null
  } catch {
    return null
  }
}

export async function saveOwnerProfile(patch: OwnerProfilePatch): Promise<{ ok: true; view: OwnerView } | { ok: false; error: string }> {
  try {
    const response = await apiFetch("/api/owner-profile", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) })
    const body: unknown = await response.json().catch(() => null)
    const view = response.ok ? viewOf(body) : null
    if (view !== null) return { ok: true, view }
    return { ok: false, error: isRecord(body) && typeof body.error === "string" ? body.error : "Could not save. Try again." }
  } catch {
    return { ok: false, error: "Could not save. Try again." }
  }
}

export async function markGreetingSeen(): Promise<OwnerView | null> {
  try {
    const response = await apiFetch("/api/owner-profile/greeting-seen", { method: "POST" })
    return response.ok ? viewOf(await response.json().catch(() => null)) : null
  } catch {
    return null
  }
}
