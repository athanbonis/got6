// When the Shell comes back to the middle of Lead, and the Settings note for the Live background switch: pure rules.

// How long the owner must be idle before the shell comes back to the middle.
export const BACK_AFTER_MS = 3 * 60_000
// The shell stays away this long after a key press.
export const TYPING_PAUSE_MS = 2500

// The line under the Live background switch while it is on but paused; null when it runs or is off.
export function pausedNote(input: { on: boolean; reduceMotion: boolean; onBattery: boolean; showOnBattery: boolean; windows: boolean }): string | null {
  if (!input.on) return null
  if (input.reduceMotion) return `Paused: animations off in ${input.windows ? "Windows" : "your system settings"}`
  return input.onBattery && !input.showOnBattery ? "Paused on battery" : null
}
