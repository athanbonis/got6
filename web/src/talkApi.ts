import { isRecord } from "../../src/shared/guards.js"
import type { TalkPoll } from "../../src/shared/talk.js"
import { sendErrorFrom, type SendError } from "./api.js"
import { apiFetch } from "./apiFetch.js"

// Talk mode's two calls: send what was said to the lead as a normal message marked talk, and poll for its answer.

// id: the stored message, to poll after; null when it was held (during a handover) and goes later.
export type TalkSendResult = { ok: true; id: string | null } | { ok: false; error: SendError }

export async function sendTalk(paneId: string, text: string): Promise<TalkSendResult> {
  try {
    const response = await apiFetch("/api/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ paneId, text, talk: true }) })
    const body: unknown = await response.json().catch(() => null)
    if (!response.ok) return { ok: false, error: sendErrorFrom(response.status, body) }
    return { ok: true, id: isRecord(body) && typeof body.id === "string" ? body.id : null }
  } catch {
    return { ok: false, error: "network" }
  }
}

export function parseTalkPoll(body: unknown): TalkPoll | null {
  if (!isRecord(body) || typeof body.done !== "boolean") return null
  return { draft: typeof body.draft === "string" ? body.draft : null, reply: typeof body.reply === "string" ? body.reply : null, done: body.done }
}

// null when it could not be read (try again on the next tick).
export async function pollTalk(after: string): Promise<TalkPoll | null> {
  try {
    const response = await apiFetch(`/api/lead/talk?after=${encodeURIComponent(after)}`)
    if (!response.ok) return null
    return parseTalkPoll(await response.json())
  } catch {
    return null
  }
}

// Typing to an agent now, or stopped (null). Best effort: a lost call only leaves the line a few seconds.
export function sendTyping(paneId: string | null): void {
  void apiFetch("/api/presence", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ typing: paneId }) }).catch(() => undefined)
}

// Talk runs on one page at a time. n: this page's hold, to tell an older read of the state.
export type TalkClaimResult = { ok: true; n: number | null } | { ok: false; device: string | null }

async function talkCall(path: "start" | "take"): Promise<TalkClaimResult> {
  try {
    const response = await apiFetch(`/api/lead/talk/${path}`, { method: "POST" })
    const body: unknown = await response.json().catch(() => null)
    if (response.status === 409) return { ok: false, device: isRecord(body) && typeof body.device === "string" ? body.device : null }
    // An older server without the hold: Talk just runs.
    return { ok: true, n: response.ok && isRecord(body) && typeof body.n === "number" ? body.n : null }
  } catch {
    return { ok: true, n: null }
  }
}

export const startTalkHere = (): Promise<TalkClaimResult> => talkCall("start")
export const takeTalkHere = (): Promise<TalkClaimResult> => talkCall("take")

export function endTalkHere(): void {
  void apiFetch("/api/lead/talk/end", { method: "POST" }).catch(() => undefined)
}
