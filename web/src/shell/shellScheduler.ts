// One loop draws every shell. These are its pure rules; the loop itself is in shellLoop.ts.

export const BIG_FPS = 30
export const TINY_FPS = 12
// A frame longer than this is clipped, so a long pause does not make a jump.
export const MAX_DT = 0.08
// Frames closer than this are skipped.
export const MIN_DT = 0.012

export interface Drawable {
  // On screen (an offscreen canvas is skipped).
  visible: boolean
  fps: number
  // Seconds since it last drew.
  waited: number
  // Something changed that needs one more frame.
  dirty: boolean
  // It moves by itself.
  animated: boolean
}

export function fpsOf(size: "tiny" | "big"): number {
  return size === "tiny" ? TINY_FPS : BIG_FPS
}

// Whether to draw now: never offscreen; a moving one at its pace; a changed still one at once.
export function drawDue(item: Drawable): boolean {
  if (!item.visible) return false
  const paced = item.waited >= 1 / item.fps - 0.004
  if (item.dirty) return paced || !item.animated
  return item.animated && paced
}

// The step the loop took this frame, in seconds; null when the page is hidden (nothing runs, nothing is owed).
export function frameStep(input: { now: number; last: number; hidden: boolean }): number | null {
  if (input.hidden) return null
  return Math.min(MAX_DT, Math.max(0, (input.now - input.last) / 1000))
}

// Whether the loop needs to keep asking for frames.
export function loopNeeded(count: number, hidden: boolean): boolean {
  return count > 0 && !hidden
}
