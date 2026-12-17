// The send animation: the text lifts from the message box and settles into its new bubble.
// Pure rules and maths; Composer.tsx only measures and plays it (see sendFlight.ts).

export const SEND_MS = 280
export const SEND_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)"

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

// Only the message box's own Send flies. Cards and chips send through other paths and never ask.
export function shouldFly(input: { reducedMotion: boolean; fromComposer: boolean; from: Box | null; to: Box | null }): boolean {
  if (input.reducedMotion || !input.fromComposer) return false
  return usable(input.from) && usable(input.to)
}

function usable(box: Box | null): box is Box {
  return box !== null && box.width > 0 && box.height > 0
}

// Where the bubble starts, as a move from its final place to the box's text; the ghost is already drawn at the bubble.
export function flightFrom(from: Box, to: Box): { dx: number; dy: number } {
  return { dx: Math.round(from.left - to.left), dy: Math.round(from.top - to.top) }
}

// The newest own bubble that was not there before the send.
export function newestOwn<T>(now: readonly T[], before: ReadonlySet<T>): T | null {
  for (let i = now.length - 1; i >= 0; i -= 1) if (!before.has(now[i])) return now[i]
  return null
}
