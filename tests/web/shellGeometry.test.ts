import { expect, test } from "vitest"
import { approach, backingScale, bigSize, blendWeights, ease, explodeLook, finishedFlash, lineLook, shellPoint, weightsOf, BIG_SHAPE, showsLabels } from "../../web/src/shell/shellGeometry.js"
import { tinyShellState } from "../../web/src/shell/shellState.js"

const base = { r: 1, q: 0.2, layer: 3, t: 4, weights: weightsOf("idle"), busy: 0, hot: 0, age: 0, reduce: false, guilloche: 0 }

test("weights glide to the state and settle exactly", () => {
  let w = weightsOf("idle")
  let moving = true
  for (let i = 0; i < 200 && moving; i++) ({ weights: w, moving } = blendWeights(w, "working", 1 / 30, false))
  expect(w).toEqual(weightsOf("working"))
  expect(moving).toBe(false)
})

test("reduced motion jumps to the state", () => {
  expect(blendWeights(weightsOf("idle"), "needs", 0.01, true).weights).toEqual(weightsOf("needs"))
})

test("thinking contracts the shell", () => {
  const radius = (p: { x: number; y: number }) => Math.hypot(p.x, p.y)
  expect(radius(shellPoint({ ...base, weights: weightsOf("thinking") }))).toBeLessThan(radius(shellPoint(base)))
})

test("a needs-you layer swells", () => {
  const radius = (p: { x: number; y: number }) => Math.hypot(p.x, p.y)
  expect(radius(shellPoint({ ...base, hot: 1, weights: weightsOf("needs") }))).toBeGreaterThan(radius(shellPoint(base)))
})

test("points are finite and the ring closes", () => {
  const a = shellPoint({ ...base, r: 0, guilloche: BIG_SHAPE.guilloche })
  const b = shellPoint({ ...base, r: Math.PI * 2, guilloche: BIG_SHAPE.guilloche, t: base.t })
  expect(Number.isFinite(a.x + a.y)).toBe(true)
  expect(b.x).toBeCloseTo(a.x, 6)
  expect(b.y).toBeCloseTo(a.y, 6)
})

test("busy layers draw heavier; reduced motion shows state by stroke", () => {
  const calm = lineLook({ hair: 0.6, weights: weightsOf("idle"), busy: 0, hot: 0, q: 0, layer: 0, faint: false, reduce: true, flash: 0 })
  const busy = lineLook({ hair: 0.6, weights: weightsOf("working"), busy: 1, hot: 0, q: 0, layer: 0, faint: false, reduce: true, flash: 0 })
  expect(busy.width).toBeGreaterThan(calm.width)
  expect(busy.alpha).toBeGreaterThan(calm.alpha)
  expect(lineLook({ hair: 0.6, weights: weightsOf("idle"), busy: 0, hot: 0, q: 0, layer: 0, faint: true, reduce: false, flash: 0 }).alpha).toBeLessThan(calm.alpha)
})

test("the finished flash is one fade, only in reduced motion", () => {
  expect(finishedFlash(false, true, 0)).toBe(0)
  expect(finishedFlash(true, false, 0)).toBe(0)
  expect(finishedFlash(true, true, 0)).toBe(1)
  expect(finishedFlash(true, true, 5)).toBeLessThan(0.02)
})

test("ease, approach and the exploded look", () => {
  expect(ease(0)).toBe(0)
  expect(ease(1)).toBe(1)
  expect(approach(0, 1, 0.5, 1)).toBe(0.5)
  expect(approach(0.9, 1, 0.5, 1)).toBe(1)
  expect(approach(0.2, 0, 0.5, 1)).toBe(0)
  expect(explodeLook(0)).toEqual({ scale: 1, flatten: 1, shift: -0, gap: 0 })
  expect(explodeLook(1).gap).toBe(56)
})

test("sizes and backing scale", () => {
  expect(bigSize(1000)).toEqual({ w: 560, h: 392 })
  expect(bigSize(100).w).toBe(160)
  expect(bigSize(900, 760).w).toBe(760)
  expect(backingScale(undefined)).toBe(1)
  expect(backingScale(2)).toBe(2)
  expect(backingScale(4)).toBe(2.5)
})

test("the tiny shell thinks when only the lead works, asks when something waits", () => {
  const lead = { status: "working" as const, gone: false, deskLead: true }
  const other = { status: "working" as const, gone: false }
  expect(tinyShellState([lead], false)).toBe("thinking")
  expect(tinyShellState([lead, other], false)).toBe("working")
  expect(tinyShellState([other], true)).toBe("needs")
})

test("labels default on for the big shell only, and can be turned off", () => {
  expect(showsLabels("big", undefined)).toBe(true)
  expect(showsLabels("tiny", undefined)).toBe(false)
  expect(showsLabels("big", false)).toBe(false)
})
