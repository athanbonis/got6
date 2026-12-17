// Pure math for zooming a picture. The picture sits centred in its frame and is drawn with
// translate(x, y) scale(scale) around its centre; every point below is measured from the frame's centre.

export type View = { scale: number; x: number; y: number }
export type Size = { w: number; h: number }
export type Point = { x: number; y: number }

export const MIN_SCALE = 1
export const MAX_SCALE = 5
export const DOUBLE_TAP_SCALE = 2.5
export const DOUBLE_TAP_MS = 300
export const DOUBLE_TAP_DISTANCE = 30
export const TAP_SLOP = 10
export const IDENTITY: View = { scale: 1, x: 0, y: 0 }

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return MIN_SCALE
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
}

export function isZoomed(scale: number): boolean {
  return scale > MIN_SCALE + 0.01
}

// How far the picture may move from the centre on each axis: none while it fits, else up to its edges.
export function panLimit(scale: number, fit: Size, frame: Size): Point {
  return { x: Math.max(0, (fit.w * scale - frame.w) / 2), y: Math.max(0, (fit.h * scale - frame.h) / 2) }
}

// The view with its scale clamped and its position kept so the picture never leaves empty space beside it.
export function clampView(view: View, fit: Size, frame: Size): View {
  const scale = clampScale(view.scale)
  if (!isZoomed(scale)) return IDENTITY
  const limit = panLimit(scale, fit, frame)
  return { scale, x: Math.min(limit.x, Math.max(-limit.x, view.x)), y: Math.min(limit.y, Math.max(-limit.y, view.y)) }
}

// Zoom to `scale` so the picture point under `at` stays under it.
export function zoomAround(view: View, scale: number, at: Point, fit: Size, frame: Size): View {
  const next = clampScale(scale)
  const ratio = next / view.scale
  return clampView({ scale: next, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio }, fit, frame)
}

export function panBy(view: View, dx: number, dy: number, fit: Size, frame: Size): View {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy }, fit, frame)
}

// Wheel: a step of the wheel zooms by a smooth factor; a trackpad pinch (ctrl) sends smaller deltas, so it counts more.
export function wheelScale(scale: number, deltaY: number, pinch: boolean): number {
  return clampScale(scale * Math.exp(-deltaY * (pinch ? 0.01 : 0.002)))
}

// A click on a PC: back to fit, or to the picture's real pixel size.
// A picture no bigger than its fit has no 100% to show, so it goes to 2x.
export function clickScale(scale: number, natural: Size, fit: Size): number {
  if (isZoomed(scale)) return MIN_SCALE
  const real = fit.w > 0 ? natural.w / fit.w : 1
  return clampScale(real > 1.05 ? real : 2)
}

// A double tap: back to fit, or in.
export function doubleTapScale(scale: number): number {
  return isZoomed(scale) ? MIN_SCALE : DOUBLE_TAP_SCALE
}

export type Tap = { at: number; x: number; y: number }

export function isDoubleTap(previous: Tap | null, now: Tap): boolean {
  if (previous === null) return false
  return now.at - previous.at <= DOUBLE_TAP_MS && Math.hypot(now.x - previous.x, now.y - previous.y) <= DOUBLE_TAP_DISTANCE
}

// A touch that barely moved and was short is a tap.
export function isTap(moved: number, ms: number): boolean {
  return moved <= TAP_SLOP && ms <= DOUBLE_TAP_MS
}

// Two fingers: scale follows the distance between them, and the picture point first between them stays between them.
export function pinchView(start: View, startMid: Point, startDistance: number, mid: Point, distance: number, fit: Size, frame: Size): View {
  const scale = clampScale(start.scale * (startDistance > 0 ? distance / startDistance : 1))
  const ratio = scale / start.scale
  return clampView({ scale, x: mid.x - (startMid.x - start.x) * ratio, y: mid.y - (startMid.y - start.y) * ratio }, fit, frame)
}

// Swiping to another picture, or down to close, is only for a picture at fit, from the start of the touch to its end.
export function swipeAllowed(scaleAtStart: number, scaleNow: number): boolean {
  return !isZoomed(scaleAtStart) && !isZoomed(scaleNow)
}

export function viewTransform(view: View): string {
  return `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
}
