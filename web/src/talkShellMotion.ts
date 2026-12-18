// The Talk shell's reaction to the voice: mic level (rms) in, scale and opacity out. Pure; TalkShell.tsx applies it.
// Breathing itself is a CSS cycle; this only adds the level on top, smoothed so it swells fast and settles slowly.

const QUIET = 0.012 // below this the mic is room noise (same floor as the pause detector)
const LOUD = 0.12 // about as loud as speech gets close to a phone

// 0 for quiet, up to 1 for loud speech; a square root so ordinary speech still shows.
export function levelTarget(rms: number): number {
  if (!Number.isFinite(rms) || rms <= QUIET) return 0
  return Math.min(1, Math.sqrt((rms - QUIET) / (LOUD - QUIET)))
}

// One frame of smoothing: rise in about 80 ms, fall in about 400 ms.
export function smoothLevel(previous: number, target: number, dtMs: number): number {
  const time = target > previous ? 80 : 400
  const mix = 1 - Math.exp(-Math.max(0, dtMs) / time)
  return previous + (target - previous) * mix
}

export interface ShellLook {
  scale: number
  opacity: number
}

// Rest is 1 and 1 (the breathing cycle sits on top); full level swells the shell and brightens it.
export function shellLook(level: number): ShellLook {
  const at = Math.min(1, Math.max(0, Number.isFinite(level) ? level : 0))
  return { scale: 1 + 0.12 * at, opacity: 0.85 + 0.15 * at }
}
