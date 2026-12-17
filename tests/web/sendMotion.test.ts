import { describe, expect, it } from "vitest"
import { bezier, flightAt, newestOwn, sendEase, shouldFly } from "../../web/src/sendMotion.js"

const box = { left: 20, top: 700, width: 200, height: 40 }
const bubble = { left: 150, top: 500, width: 220, height: 44 }

describe("shouldFly", () => {
  it("flies from the box to a bubble", () => {
    expect(shouldFly({ reducedMotion: false, fromComposer: true, from: box, to: bubble })).toBe(true)
  })
  it("skips with reduced motion", () => {
    expect(shouldFly({ reducedMotion: true, fromComposer: true, from: box, to: bubble })).toBe(false)
  })
  it("skips a send that did not come from the box", () => {
    expect(shouldFly({ reducedMotion: false, fromComposer: false, from: box, to: bubble })).toBe(false)
  })
  it("skips when a box is missing or empty", () => {
    expect(shouldFly({ reducedMotion: false, fromComposer: true, from: null, to: bubble })).toBe(false)
    expect(shouldFly({ reducedMotion: false, fromComposer: true, from: box, to: null })).toBe(false)
    expect(shouldFly({ reducedMotion: false, fromComposer: true, from: box, to: { ...bubble, height: 0 } })).toBe(false)
  })
})

describe("flightAt", () => {
  it("starts at the box and ends on the bubble", () => {
    expect(flightAt(box, bubble, 0)).toEqual({ x: 20, y: 700, opacity: 0.55 })
    expect(flightAt(box, bubble, 1)).toEqual({ x: 150, y: 500, opacity: 1 })
  })
  it("follows a bubble that moved", () => {
    expect(flightAt(box, { ...bubble, top: 460 }, 1).y).toBe(460)
  })
  it("eases out: more than half way at half the time", () => {
    expect(flightAt(box, bubble, 0.5).x).toBeGreaterThan(85)
  })
})

describe("bezier", () => {
  it("is linear for a straight line and pinned at the ends", () => {
    const line = bezier(0, 0, 1, 1)
    expect(line(0.5)).toBeCloseTo(0.5, 3)
    expect(sendEase(0)).toBe(0)
    expect(sendEase(1)).toBe(1)
  })
})

describe("newestOwn", () => {
  it("picks the last one that was not there before", () => {
    expect(newestOwn(["a", "b", "c"], new Set(["a", "b"]))).toBe("c")
    expect(newestOwn(["a", "b"], new Set(["a", "b"]))).toBeNull()
    expect(newestOwn([], new Set())).toBeNull()
  })
})
