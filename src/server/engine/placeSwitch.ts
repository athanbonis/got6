// The rules for switching where an agent runs. Pure; agent-neutral (a kind and a provider are names here).
// Same place (kind and provider): the model or effort changes in the same session. Another place: a fresh session with a
// handover note, or, when the agent ran there before and the kind resumes, that earlier session again with a gap note.
// The lead always starts fresh (its own handover). Mid-turn, a switch waits for the turn to end, when asked to.

import { samePlace, type PlacePick } from "../../shared/place.js"
import type { Shift } from "./engineSessions.js"

export type SwitchPlan = { step: "none" } | { step: "same" } | { step: "fresh" } | { step: "resume"; sessionId: string; endedAt: number }

export interface SwitchInput {
  current: PlacePick
  target: PlacePick
  // The agent's earlier sessions, oldest first.
  shifts: readonly Shift[]
  // The target kind can resume a session.
  targetResumes: boolean
  lead: boolean
}

export function planSwitch(input: SwitchInput): SwitchPlan {
  const { current, target } = input
  if (samePlace(current, target)) return current.model === target.model && current.effort === target.effort ? { step: "none" } : { step: "same" }
  if (input.lead || !input.targetResumes) return { step: "fresh" }
  // Only a shift that says where it ran: older ones (before switching) are never guessed.
  const back = input.shifts.findLast((shift) => shift.kind !== undefined && samePlace({ kind: shift.kind, provider: shift.provider ?? null }, target))
  return back === undefined ? { step: "fresh" } : { step: "resume", sessionId: back.sessionId, endedAt: back.endedAt }
}

export type SwitchWhen = "now" | "after-turn"

// What to do now: go, wait for the turn (when asked), or refuse as busy.
export function switchGate(plan: SwitchPlan, idle: boolean, when: SwitchWhen): "go" | "queue" | "busy" {
  if (plan.step === "none" || idle) return "go"
  return when === "after-turn" ? "queue" : "busy"
}

// A pick from a request body; null when it is not one. Model and effort are checked by the caller against the kind.
export function checkPick(value: unknown): PlacePick | null {
  if (typeof value !== "object" || value === null) return null
  const body = value as Record<string, unknown>
  const text = (v: unknown): string | null | undefined => (v === undefined || v === null || v === "" ? null : typeof v === "string" && v.length <= 200 ? v : undefined)
  const kind = typeof body.kind === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(body.kind) ? body.kind : null
  const provider = text(body.provider)
  const model = text(body.model)
  const effort = text(body.effort)
  if (kind === null || provider === undefined || model === undefined || effort === undefined) return null
  return { kind, provider, model, effort }
}

const minutes = (ms: number): string => {
  const m = Math.max(1, Math.round(ms / 60_000))
  return m < 90 ? `${m} min` : `${Math.round(m / 60)} h`
}

export const placeQueuedNoteText = (name: string, to: string): string => `${name} switches to ${to} after this turn.`
export const placeFreshNoteText = (name: string, from: string, to: string): string => `${name} moved from ${from} to ${to}: a fresh session with a handover note, same folder and branch. The old session is kept.`
export const placeResumeNoteText = (name: string, to: string): string => `${name} is back on ${to} in its earlier session, with a note on what happened since.`
export const placeFailedNoteText = (name: string, from: string, to: string): string => `${name} could not start on ${to}, so it stays on ${from}. Nothing was lost.`

// The first message to an earlier session the agent goes back to: how long it was away and Got6's note on what happened.
export function gapFirstMessage(awayFrom: string, awayMs: number, note: string): string {
  const head = `You are back in this session after ${minutes(awayMs)} on ${awayFrom}. Meanwhile another session did the work; Got6's note on where it stands is below. Read it, check the branch, then carry on.`
  return note.trim() === "" ? head : `${head}\n\n${note.trim()}`
}
