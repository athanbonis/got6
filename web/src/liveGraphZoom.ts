// Zoom and pan maths for the Live graph: pure, so the component only applies the result.
// A view maps the graph's own coordinates to the frame: screen = world * k + (x, y).

export interface View {
  k: number
  x: number
  y: number
}
export interface Box {
  x: number
  y: number
  w: number
  h: number
}
export interface Point {
  x: number
  y: number
}

export const MAX_K = 4
// Room kept round a fitted box, in frame pixels.
export const FIT_PAD = 24
// Labels keep between these sizes on screen, whatever the zoom.
export const LABEL_PX = { base: 11, min: 11, max: 16 }
// Past these zooms the small details show.
export const TOPIC_K = 0.9
export const HELPER_LABEL_K = 0.9
// How much of the way out counts as "zoomed" for Esc.
const ZOOMED_RATIO = 1.05

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

// The box round some boxes; null for none.
export function unionBox(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null
  const x1 = Math.min(...boxes.map((b) => b.x))
  const y1 = Math.min(...boxes.map((b) => b.y))
  const x2 = Math.max(...boxes.map((b) => b.x + b.w))
  const y2 = Math.max(...boxes.map((b) => b.y + b.h))
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

export function padBox(box: Box, pad: number): Box {
  return { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 }
}

// The view that shows a box centred, as large as fits (never past maxK, so one small cluster is not blown up).
export function fitBox(box: Box, frame: { w: number; h: number }, pad = FIT_PAD, maxK = MAX_K): View {
  const availW = Math.max(1, frame.w - pad * 2)
  const availH = Math.max(1, frame.h - pad * 2)
  const k = clamp(Math.min(availW / Math.max(1, box.w), availH / Math.max(1, box.h)), 0.01, maxK)
  return { k, x: (frame.w - box.w * k) / 2 - box.x * k, y: (frame.h - box.h * k) / 2 - box.y * k }
}

// The zoom range: a little further out than the fit, in to MAX_K.
export function limits(fit: View): { min: number; max: number } {
  return { min: Math.min(fit.k * 0.6, MAX_K), max: Math.max(MAX_K, fit.k) }
}

// Zoom by a factor, keeping the world point under the pointer where it is.
export function zoomAt(view: View, factor: number, at: Point, range: { min: number; max: number }): View {
  const k = clamp(view.k * factor, range.min, range.max)
  const real = k / view.k
  return { k, x: at.x - (at.x - view.x) * real, y: at.y - (at.y - view.y) * real }
}

export function panBy(view: View, dx: number, dy: number): View {
  return { k: view.k, x: view.x + dx, y: view.y + dy }
}

// A wheel turn as a zoom factor. Trackpad pinch arrives as ctrl+wheel with small deltas, so it is stronger per unit.
export function wheelFactor(deltaY: number, ctrl: boolean, deltaMode = 0): number {
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1
  const delta = clamp(deltaY * unit, -240, 240)
  return Math.exp(-delta * (ctrl ? 0.01 : 0.0018))
}

// Two fingers moved: zoom by how their distance changed, pan by how their middle moved.
export function pinchStep(view: View, before: [Point, Point], after: [Point, Point], range: { min: number; max: number }): View {
  const d0 = Math.hypot(before[0].x - before[1].x, before[0].y - before[1].y)
  const d1 = Math.hypot(after[0].x - after[1].x, after[0].y - after[1].y)
  const mid0 = { x: (before[0].x + before[1].x) / 2, y: (before[0].y + before[1].y) / 2 }
  const mid1 = { x: (after[0].x + after[1].x) / 2, y: (after[0].y + after[1].y) / 2 }
  const zoomed = zoomAt(view, d0 > 0 && d1 > 0 ? d1 / d0 : 1, mid0, range)
  return panBy(zoomed, mid1.x - mid0.x, mid1.y - mid0.y)
}

// True when the view is meaningfully closer in than the fit; Esc only acts then.
export function isZoomed(view: View, fit: View): boolean {
  return view.k > fit.k * ZOOMED_RATIO
}

export function sameView(a: View, b: View): boolean {
  return Math.abs(a.k - b.k) < 1e-4 && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5
}

export function lerpView(a: View, b: View, t: number): View {
  // Zoom moves in log space, so it feels even; the centre point follows.
  const k = a.k * Math.pow(b.k / a.k, t)
  return { k, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

// A label's counter-scale: its text size on screen stays between min and max px, however far in or out.
export function labelScale(k: number, px = LABEL_PX): number {
  const onScreen = px.base * k
  if (onScreen <= 0) return 1
  return clamp(onScreen, px.min, px.max) / onScreen
}

export interface Details {
  topic: boolean
  helperLabels: boolean
}
export function detailsAt(k: number): Details {
  return { topic: k >= TOPIC_K, helperLabels: k >= HELPER_LABEL_K }
}

// The box of one cluster (its label and cards, helpers' room included) in graph coordinates.
export function clusterBox(space: { label: Point; agents: readonly { x: number; y: number }[] }, card: { w: number; h: number }, labelBox = { w: 260, h: 34 }, helperRoom = 70): Box {
  const boxes: Box[] = [{ x: space.label.x - labelBox.w / 2, y: space.label.y, w: labelBox.w, h: labelBox.h }]
  for (const agent of space.agents) boxes.push({ x: agent.x, y: agent.y, w: card.w, h: card.h })
  const all = unionBox(boxes) as Box
  return padBox(all, helperRoom / 2)
}

// The box round the whole graph: the centre mark, every cluster and the ends of the helper nodes.
export function graphBox(clusters: readonly Box[], centre: Point, centreRadius = 70): Box {
  const core: Box = { x: centre.x - centreRadius, y: centre.y - centreRadius, w: centreRadius * 2, h: centreRadius * 2 }
  return unionBox([core, ...clusters]) as Box
}
