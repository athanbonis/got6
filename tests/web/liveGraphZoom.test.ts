import { expect, test } from "vitest"
import { clusterBox, detailsAt, fitBox, graphBox, isZoomed, labelScale, lerpView, limits, MAX_K, panBy, pinchStep, unionBox, wheelFactor, zoomAt, type View } from "../../web/src/liveGraphZoom.js"

const id: View = { k: 1, x: 0, y: 0 }
const range = { min: 0.2, max: 4 }

test("zoom keeps the point under the pointer still", () => {
  const view = { k: 1, x: 40, y: 10 }
  const at = { x: 300, y: 200 }
  const next = zoomAt(view, 2, at, range)
  const world = { x: (at.x - view.x) / view.k, y: (at.y - view.y) / view.k }
  expect(next.k).toBe(2)
  expect(world.x * next.k + next.x).toBeCloseTo(at.x)
  expect(world.y * next.k + next.y).toBeCloseTo(at.y)
})

test("zoom is clamped to the range, and no drift at the clamp", () => {
  const top = zoomAt(id, 100, { x: 50, y: 50 }, range)
  expect(top.k).toBe(4)
  expect(zoomAt(top, 2, { x: 50, y: 50 }, range)).toEqual(top)
  expect(zoomAt(id, 0.001, { x: 0, y: 0 }, range).k).toBe(0.2)
})

test("fit centres a box and keeps room", () => {
  const view = fitBox({ x: 0, y: 0, w: 1200, h: 760 }, { w: 1000, h: 1000 }, 0)
  expect(view.k).toBeCloseTo(1000 / 1200)
  expect(view.x).toBeCloseTo(0)
  expect(view.y).toBeCloseTo((1000 - 760 * view.k) / 2)
  const padded = fitBox({ x: 0, y: 0, w: 100, h: 100 }, { w: 200, h: 200 }, 50, MAX_K)
  expect(padded.k).toBe(1)
  // A small box is not blown up past the maximum.
  expect(fitBox({ x: 0, y: 0, w: 1, h: 1 }, { w: 500, h: 500 }, 0).k).toBe(MAX_K)
  // Boxes away from the origin map to the middle of the frame.
  const away = fitBox({ x: -1000, y: -500, w: 400, h: 200 }, { w: 400, h: 200 }, 0)
  expect(-800 * away.k + away.x).toBeCloseTo(200)
  expect(-400 * away.k + away.y).toBeCloseTo(100)
})

test("limits reach a little further out than the fit, and in to the maximum", () => {
  const fit = { k: 0.5, x: 0, y: 0 }
  expect(limits(fit).min).toBeCloseTo(0.3)
  expect(limits(fit).max).toBe(MAX_K)
})

test("wheel: up zooms in, down zooms out, pinch is stronger, huge turns are capped", () => {
  expect(wheelFactor(-100, false)).toBeGreaterThan(1)
  expect(wheelFactor(100, false)).toBeLessThan(1)
  expect(wheelFactor(-5, true)).toBeGreaterThan(wheelFactor(-5, false))
  expect(wheelFactor(-100000, false)).toBeCloseTo(wheelFactor(-240, false))
  expect(wheelFactor(0, false)).toBe(1)
  // Line mode counts for more than pixel mode.
  expect(wheelFactor(-3, false, 1)).toBeGreaterThan(wheelFactor(-3, false, 0))
})

test("pinch zooms by the distance ratio and pans with the middle", () => {
  const before: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 100, y: 100 }, { x: 200, y: 100 }]
  const after: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 90, y: 110 }, { x: 290, y: 110 }]
  const next = pinchStep(id, before, after, range)
  expect(next.k).toBeCloseTo(2)
  // The world point that was under the old middle is under the new middle.
  expect(150 * next.k + next.x).toBeCloseTo(190)
  expect(100 * next.k + next.y).toBeCloseTo(110)
  expect(pinchStep(id, [before[0], before[0]], after, range).k).toBe(1)
})

test("pan moves the view and keeps the zoom", () => {
  expect(panBy({ k: 2, x: 1, y: 2 }, 5, -3)).toEqual({ k: 2, x: 6, y: -1 })
})

test("Esc counts only when zoomed in past the fit", () => {
  const fit = { k: 0.8, x: 0, y: 0 }
  expect(isZoomed({ ...fit }, fit)).toBe(false)
  expect(isZoomed({ k: 0.82, x: 5, y: 5 }, fit)).toBe(false)
  expect(isZoomed({ k: 1.2, x: 0, y: 0 }, fit)).toBe(true)
})

test("labels stay between the minimum and maximum size on screen", () => {
  const px = (k: number): number => 11 * k * labelScale(k)
  expect(px(0.2)).toBeCloseTo(11)
  expect(px(1)).toBeCloseTo(11)
  expect(px(1.2)).toBeCloseTo(13.2)
  expect(px(4)).toBeCloseTo(16)
  expect(labelScale(0)).toBe(1)
})

test("details show only past the zoom threshold", () => {
  expect(detailsAt(0.5)).toEqual({ topic: false, helperLabels: false })
  expect(detailsAt(1.5)).toEqual({ topic: true, helperLabels: true })
})

test("cluster and graph boxes cover their parts", () => {
  const box = clusterBox({ label: { x: 300, y: 100 }, agents: [{ x: 200, y: 140 }, { x: 408, y: 140 }] }, { w: 200, h: 54 })
  expect(box.x).toBeLessThanOrEqual(170)
  expect(box.y).toBeLessThanOrEqual(100)
  expect(box.x + box.w).toBeGreaterThanOrEqual(608)
  expect(box.y + box.h).toBeGreaterThanOrEqual(194)
  const all = graphBox([{ x: -500, y: 0, w: 100, h: 100 }, { x: 1800, y: 900, w: 50, h: 50 }], { x: 600, y: 360 })
  expect(all.x).toBe(-500)
  expect(all.x + all.w).toBe(1850)
  expect(all.y + all.h).toBe(950)
  expect(unionBox([])).toBeNull()
})

test("tween: log zoom, linear centre, ends exact", () => {
  const a = { k: 1, x: 0, y: 0 }
  const b = { k: 4, x: 100, y: -50 }
  expect(lerpView(a, b, 0)).toEqual(a)
  expect(lerpView(a, b, 1)).toEqual(b)
  expect(lerpView(a, b, 0.5).k).toBeCloseTo(2)
})
