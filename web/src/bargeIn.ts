// Talk mode: has the owner started talking over the lead's voice? Pure, fed the mic's loudness about every 50 ms
// while the voice plays. Stricter than pauseDetect.ts, since some of the voice can still reach the mic after echo
// cancellation: louder, and held longer.

export interface BargeOptions {
  floor: number
  ratio: number
  // Loud speech held this long interrupts.
  holdMs: number
  // First, this long only learns how loud the voice is on the mic (its loudest reading), so it never interrupts itself.
  learnMs: number
}

export const BARGE_OPTIONS: BargeOptions = { floor: 0.03, ratio: 4, holdMs: 350, learnMs: 600 }

export interface BargeState {
  noise: number
  loudMs: number
  sinceMs: number
  lastAt: number | null
}

export const BARGE_START: BargeState = { noise: 0, loudMs: 0, sinceMs: 0, lastAt: null }

export function bargeStep(state: BargeState, rms: number, at: number, options: BargeOptions = BARGE_OPTIONS): { state: BargeState; interrupt: boolean } {
  const dt = state.lastAt === null ? 0 : Math.min(200, Math.max(0, at - state.lastAt))
  const level = Number.isFinite(rms) ? Math.max(0, rms) : 0
  const sinceMs = state.sinceMs + dt
  if (sinceMs < options.learnMs) return { state: { noise: Math.max(state.noise, level), loudMs: 0, sinceMs, lastAt: at }, interrupt: false }
  const before = state.noise
  const loud = level > Math.max(options.floor, before * options.ratio)
  const noise = loud ? before : Math.max(before * 0.98, level)
  // Short gaps between syllables do not reset it; longer quiet does.
  const loudMs = loud ? state.loudMs + dt : Math.max(0, state.loudMs - dt * 2)
  return { state: { noise, loudMs, sinceMs, lastAt: at }, interrupt: loudMs >= options.holdMs }
}
