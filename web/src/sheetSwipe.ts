import type { Point } from "./sideDrawer.js"

const CLOSE_MIN_PX = 90
const FLICK_MIN_PX = 30
// Pixels per millisecond.
const FLICK_SPEED = 0.5

// How far the sheet follows the finger: only down, and only when the finger moves more down than sideways.
export function dragDown(from: Point, to: Point): number {
  const down = to.y - from.y
  return down > 0 && down > Math.abs(to.x - from.x) ? down : 0
}

// Let go: far enough down, or a short quick flick.
export function swipedDown(from: Point, to: Point, ms: number): boolean {
  const down = dragDown(from, to)
  return down >= CLOSE_MIN_PX || (down >= FLICK_MIN_PX && down / Math.max(ms, 1) >= FLICK_SPEED)
}
