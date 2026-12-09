// When the Live graph may show on Lead: pure rules, so the component only reads the clock and the events.

// How long the owner must be idle before the landing graph fades back in.
export const BACK_AFTER_MS = 3 * 60_000
// Fade out, in ms.
export const FADE_MS = 400
// The background graph stands still this long after a key press.
export const TYPING_PAUSE_MS = 2500

// The landing's graph: gone for a few idle minutes after typing or scrolling. It stays while a card waits; "Needs you" sits above it.
export function landingGraphShown(input: { lastActive: number | null; now: number }): boolean {
  return input.lastActive === null || input.now - input.lastActive >= BACK_AFTER_MS
}

// The background graph: only when switched on, with motion allowed and not on battery (unless the owner allows it).
export function backgroundAllowed(input: { on: boolean; reduceMotion: boolean; onBattery: boolean; showOnBattery?: boolean }): boolean {
  return input.on && !input.reduceMotion && (!input.onBattery || input.showOnBattery === true)
}

// The line under the Live background switch while it is on but paused; null when it runs or is off.
export function pausedNote(input: { on: boolean; reduceMotion: boolean; onBattery: boolean; showOnBattery: boolean; windows: boolean }): string | null {
  if (!input.on) return null
  if (input.reduceMotion) return `Paused: animations off in ${input.windows ? "Windows" : "your system settings"}`
  return input.onBattery && !input.showOnBattery ? "Paused on battery" : null
}

export function backgroundMoving(input: { lastKey: number | null; now: number; hidden: boolean }): boolean {
  if (input.hidden) return false
  return input.lastKey === null || input.now - input.lastKey >= TYPING_PAUSE_MS
}
