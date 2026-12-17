// The send animation: the text lifts from the message box and settles into its new bubble.
// Pure rules and maths; Composer.tsx only measures and plays it (see sendFlight.ts).

export const SEND_MS = 280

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

// A CSS cubic-bezier(x1, y1, x2, y2) as a function of time 0..1.
export function bezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const at = (a: number, b: number, u: number): number => 3 * a * (1 - u) * (1 - u) * u + 3 * b * (1 - u) * u * u + u * u * u
  return (t) => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    let lo = 0
    let hi = 1
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2
      if (at(x1, x2, mid) < t) lo = mid
      else hi = mid
    }
    return at(y1, y2, (lo + hi) / 2)
  }
}

export const sendEase = bezier(0.2, 0.8, 0.2, 1)

// Where the copy is at progress 0..1 (before easing): from the box's text to the bubble, measured again each frame so it lands on the bubble wherever that has moved.
export function flightAt(from: Box, to: Box, progress: number): { x: number; y: number; opacity: number } {
  const e = sendEase(progress)
  return { x: from.left + (to.left - from.left) * e, y: from.top + (to.top - from.top) * e, opacity: 0.55 + 0.45 * e }
}

// The newest own bubble that was not there before the send.
export function newestOwn<T>(now: readonly T[], before: ReadonlySet<T>): T | null {
  for (let i = now.length - 1; i >= 0; i -= 1) if (!before.has(now[i])) return now[i]
  return null
}
