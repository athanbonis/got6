import { modeId, toneChangeNote } from "../../shared/leadModes.js"

// Tells a running lead once when the owner changes its character mode. The mode the lead last got (in its role text
// or in a note) is kept; the note itself goes through the lead wake. Agent-neutral.

export type LeadState = "running" | "paused" | "off"

export interface ToneWatch {
  // The mode for a lead that starts now; its role text carries it.
  forStart(current: unknown): string
  // The note to give the lead now, or null. A paused lead is told after it resumes; no lead running is told nothing.
  check(current: unknown, state: LeadState): string | null
}

export function createToneWatch(initial: unknown): ToneWatch {
  let told = modeId(initial)
  return {
    forStart(current) {
      told = modeId(current)
      return told
    },
    check(current, state) {
      const now = modeId(current)
      if (state === "paused" || now === told) return null
      told = now
      return state === "running" ? toneChangeNote(now) : null
    },
  }
}
