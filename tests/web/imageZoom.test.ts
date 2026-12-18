import { expect, test } from "vitest"
import { clampScale, clampView, clickScale, doubleTapScale, IDENTITY, isDoubleTap, isTap, panBy, panLimit, pinchView, swipeAllowed, viewTransform, wheelScale, zoomAround } from "../../web/src/imageZoom.js"

const fit = { w: 300, h: 200 }
const frame = { w: 390, h: 700 }

test("scale stays between 1x and 5x", () => {
  expect(clampScale(0.3)).toBe(1)
  expect(clampScale(3)).toBe(3)
  expect(clampScale(9)).toBe(5)
  expect(clampScale(Number.NaN)).toBe(1)
})

test("pan limits: none while the picture fits, up to its edges when it is bigger than the frame", () => {
  expect(panLimit(1, fit, frame)).toEqual({ x: 0, y: 0 })
  expect(panLimit(2, fit, frame)).toEqual({ x: 105, y: 0 })
  expect(panLimit(5, fit, frame)).toEqual({ x: 555, y: 150 })
})

test("a view is clamped so the picture cannot leave empty space, and 1x is always centred", () => {
  expect(clampView({ scale: 5, x: 9999, y: -9999 }, fit, frame)).toEqual({ scale: 5, x: 555, y: -150 })
  expect(clampView({ scale: 1, x: 40, y: 40 }, fit, frame)).toEqual(IDENTITY)
  expect(clampView({ scale: 8, x: 0, y: 0 }, fit, frame).scale).toBe(5)
})

test("zooming around a point keeps the picture point under it", () => {
  const at = { x: 60, y: 10 }
  const next = zoomAround(IDENTITY, 3, at, { w: 600, h: 600 }, { w: 400, h: 400 })
  const under = (view: typeof next) => ({ x: (at.x - view.x) / view.scale, y: (at.y - view.y) / view.scale })
  expect(under(next).x).toBeCloseTo(60)
  expect(under(next).y).toBeCloseTo(10)
  const more = zoomAround(next, 4, at, { w: 600, h: 600 }, { w: 400, h: 400 })
  expect(under(more).x).toBeCloseTo(60)
  expect(under(more).y).toBeCloseTo(10)
})

test("zooming back to 1x resets the position", () => {
  const zoomed = zoomAround(IDENTITY, 3, { x: 50, y: 0 }, fit, frame)
  expect(zoomAround(zoomed, 1, { x: 0, y: 0 }, fit, frame)).toEqual(IDENTITY)
})

test("panning moves the picture and stops at its edges", () => {
  const view = { scale: 2, x: 0, y: 0 }
  expect(panBy(view, 40, 30, fit, frame)).toEqual({ scale: 2, x: 40, y: 0 })
  expect(panBy(view, 500, 0, fit, frame).x).toBe(105)
  expect(panBy(view, -500, 0, fit, frame).x).toBe(-105)
})

test("wheel zooms in on a negative delta, out on a positive one, and a trackpad pinch moves faster", () => {
  expect(wheelScale(2, -100, false)).toBeGreaterThan(2)
  expect(wheelScale(2, 100, false)).toBeLessThan(2)
  expect(wheelScale(2, -10, true)).toBeGreaterThan(wheelScale(2, -10, false))
  expect(wheelScale(1, 500, false)).toBe(1)
  expect(wheelScale(4.9, -5000, true)).toBe(5)
})

test("a click goes to the real size, or to 2x when there is nothing bigger, and a click again goes back", () => {
  expect(clickScale(1, { w: 900, h: 600 }, { w: 300, h: 200 })).toBe(3)
  expect(clickScale(1, { w: 4000, h: 3000 }, { w: 300, h: 225 })).toBe(5)
  expect(clickScale(1, { w: 200, h: 100 }, { w: 200, h: 100 })).toBe(2)
  expect(clickScale(3, { w: 900, h: 600 }, { w: 300, h: 200 })).toBe(1)
})

test("a double tap zooms in to 2.5x, or back out", () => {
  expect(doubleTapScale(1)).toBe(2.5)
  expect(doubleTapScale(2.5)).toBe(1)
})

test("a double tap is two taps close in time and place", () => {
  const first = { at: 1000, x: 100, y: 100 }
  expect(isDoubleTap(null, first)).toBe(false)
  expect(isDoubleTap(first, { at: 1200, x: 110, y: 105 })).toBe(true)
  expect(isDoubleTap(first, { at: 1500, x: 100, y: 100 })).toBe(false)
  expect(isDoubleTap(first, { at: 1100, x: 200, y: 100 })).toBe(false)
})

test("a tap is short and barely moves", () => {
  expect(isTap(3, 120)).toBe(true)
  expect(isTap(40, 120)).toBe(false)
  expect(isTap(3, 900)).toBe(false)
})

test("a pinch scales with the fingers' distance and keeps the point between them", () => {
  const mid = { x: 20, y: -30 }
  const big = { w: 600, h: 600 }
  const small = { w: 300, h: 300 }
  const view = pinchView(IDENTITY, mid, 100, mid, 250, big, small)
  expect(view.scale).toBe(2.5)
  expect((mid.x - view.x) / view.scale).toBeCloseTo(20)
  expect((mid.y - view.y) / view.scale).toBeCloseTo(-30)
  expect(pinchView(IDENTITY, mid, 100, mid, 5000, big, small).scale).toBe(5)
  expect(pinchView(IDENTITY, mid, 100, mid, 40, big, small)).toEqual(IDENTITY)
})

test("swipes to another picture or down to close are only for 1x", () => {
  expect(swipeAllowed(1, 1)).toBe(true)
  expect(swipeAllowed(2.5, 2.5)).toBe(false)
  expect(swipeAllowed(1, 2)).toBe(false)
  expect(swipeAllowed(2, 1)).toBe(false)
})

test("the transform string", () => {
  expect(viewTransform({ scale: 2, x: 10, y: -4 })).toBe("translate(10px, -4px) scale(2)")
})
