import { isRecord } from "../../src/shared/guards.js"
import type { SpaceFinish } from "../../src/shared/types.js"
import type { CapChoice } from "../../src/shared/spendCap.js"
import { apiFetch } from "./apiFetch.js"
import { parseDoneEntry, type DoneEntry } from "../../src/shared/leadDone.js"

// Lead desk. Every call answers ok or a short error code; leadDesk.ts turns codes into text.
// device: on "answered", the device the card was answered on.
export type LeadDeskResult<T = object> = ({ ok: true } & T) | { ok: false; error: string; device?: string }

async function call<T>(url: string, method: string, body: unknown, read: (body: unknown) => T | null): Promise<LeadDeskResult<T>> {
  try {
    const response = await apiFetch(url, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
    const parsed: unknown = response.status === 204 ? null : await response.json().catch(() => null)
    if (!response.ok) return { ok: false, error: isRecord(parsed) && typeof parsed.error === "string" ? parsed.error : "unknown", ...(isRecord(parsed) && typeof parsed.device === "string" ? { device: parsed.device } : {}) }
    const value = read(parsed)
    return value === null ? { ok: false, error: "unknown" } : { ok: true, ...value }
  } catch {
    return { ok: false, error: "network" }
  }
}

// The owner's choice on a spend-cap card; the server decides on a fresh snapshot and acts once, on the same agent.
export function answerCap(id: string, choice: CapChoice): Promise<LeadDeskResult> {
  return call(`/api/spend-caps/${encodeURIComponent(id)}`, "POST", { choice }, nothing)
}

const nothing = (): object => ({})

export function startLead(): Promise<LeadDeskResult<{ workspaceId: string }>> {
  return call("/api/lead-desk/start", "POST", undefined, (body) => (isRecord(body) && typeof body.workspaceId === "string" ? { workspaceId: body.workspaceId } : null))
}

// The owner's job for the lead; saved on the server first, then sent once the lead is there and idle.
export function sendJob(text: string, workspaceId: string | null): Promise<LeadDeskResult<{ held: boolean; paused: boolean; startError: string | null }>> {
  return call("/api/lead-desk/job", "POST", { text, workspaceId }, (body) =>
    isRecord(body) && typeof body.held === "boolean" && typeof body.paused === "boolean" ? { held: body.held, paused: body.paused, startError: typeof body.startError === "string" ? body.startError : null } : null,
  )
}

// Takes back a job still held for the lead.
export function removeHeldJob(id: string): Promise<LeadDeskResult> {
  return call(`/api/lead-desk/held/${encodeURIComponent(id)}`, "DELETE", undefined, nothing)
}

export function pauseLead(paused: boolean): Promise<LeadDeskResult> {
  return call("/api/lead-desk/paused", "PUT", { paused }, nothing)
}

// The option text goes along, so a card the lead changed since it was shown is refused, not answered.
export function answerDecision(id: string, option: number, text: string): Promise<LeadDeskResult> {
  return call(`/api/lead-desk/decisions/${encodeURIComponent(id)}/answer`, "POST", { option, text }, nothing)
}

// A typed answer, on a card with no options.
export function answerTyped(id: string, text: string): Promise<LeadDeskResult> {
  return call(`/api/lead-desk/decisions/${encodeURIComponent(id)}/answer`, "POST", { text }, nothing)
}

// An answer that didn't reach its agent goes to the lead instead.
export function answerToLead(id: string): Promise<LeadDeskResult> {
  return call(`/api/lead-desk/decisions/${encodeURIComponent(id)}/to-lead`, "POST", undefined, nothing)
}

// An answer that surely didn't reach its agent tries again once the agent takes messages.
export function retryDelivery(id: string): Promise<LeadDeskResult> {
  return call(`/api/lead-desk/decisions/${encodeURIComponent(id)}/retry`, "POST", undefined, nothing)
}

// Closes the card without an option; only the lead is told.
export function dismissDecision(id: string): Promise<LeadDeskResult> {
  return call(`/api/lead-desk/decisions/${encodeURIComponent(id)}/dismiss`, "POST", undefined, nothing)
}

// A space's "Let the lead message agents here" switch.
export function fetchLeadMessages(workspaceId: string): Promise<LeadDeskResult<{ on: boolean }>> {
  return call(`/api/spaces/${encodeURIComponent(workspaceId)}/lead-messages`, "GET", undefined, (body) => (isRecord(body) && typeof body.on === "boolean" ? { on: body.on } : null))
}

// The newest things the lead did.
export function fetchDone(): Promise<LeadDeskResult<{ entries: DoneEntry[] }>> {
  return call("/api/lead-desk/done", "GET", undefined, (body) => (isRecord(body) && Array.isArray(body.entries) ? { entries: body.entries.flatMap((entry) => parseDoneEntry(entry) ?? []) } : null))
}

export function saveLeadMessages(workspaceId: string, on: boolean): Promise<LeadDeskResult> {
  return call(`/api/spaces/${encodeURIComponent(workspaceId)}/lead-messages`, "PUT", { on }, nothing)
}

// The owner acts on a step of a space's plan (found by its text); the lead is told by the server.
export function planAction(spaceId: string, action: "approve" | "skip", text: string): Promise<LeadDeskResult> {
  return call(`/api/lead-desk/plan/${encodeURIComponent(spaceId)}/${action}`, "POST", { text }, nothing)
}

// "Finished" or "Keep" on a project with nothing running; seen: the PRs the panel showed.
export function saveFinish(spaceId: string, finish: SpaceFinish): Promise<LeadDeskResult> {
  return call(`/api/spaces/${encodeURIComponent(spaceId)}/finish`, "PUT", finish, nothing)
}

// The owner's pick on a question of a set: kept as a draft, nothing is sent. option null: typed text.
export function saveDraft(setId: string, cardId: string, option: number | null, text: string): Promise<LeadDeskResult> {
  return call(`/api/lead-desk/sets/${encodeURIComponent(setId)}/draft`, "POST", { cardId, ...(option === null ? {} : { option }), text }, nothing)
}

// The owner emptied the typed answer: the draft is taken off (the question counts as unanswered again).
export function clearDraft(setId: string, cardId: string): Promise<LeadDeskResult> {
  return call(`/api/lead-desk/sets/${encodeURIComponent(setId)}/draft`, "POST", { cardId, clear: true }, nothing)
}

// Sends the set: every draft becomes an answer; early: even with questions left (they go as unanswered).
export function sendSet(setId: string, early: boolean): Promise<LeadDeskResult> {
  return call(`/api/lead-desk/sets/${encodeURIComponent(setId)}/send`, "POST", early ? { early: true } : {}, nothing)
}
