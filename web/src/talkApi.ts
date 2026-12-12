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
  if (!isRecord(body) || typeof body.busy !== "boolean") return null
  const draft = typeof body.draft === "string" ? body.draft : null
  const reply = isRecord(body.reply) && typeof body.reply.id === "string" && typeof body.reply.text === "string" ? { id: body.reply.id, text: body.reply.text } : null
  return { draft, reply, busy: body.busy }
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
