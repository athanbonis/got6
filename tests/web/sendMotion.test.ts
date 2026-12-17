import { describe, expect, it } from "vitest"
import { flightFrom, newestOwn, shouldFly } from "../../web/src/sendMotion.js"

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

describe("flightFrom", () => {
  it("moves from the bubble up to the box", () => {
    expect(flightFrom(box, bubble)).toEqual({ dx: -130, dy: 200 })
  })
})

describe("newestOwn", () => {
  it("picks the last one that was not there before", () => {
    expect(newestOwn(["a", "b", "c"], new Set(["a", "b"]))).toBe("c")
    expect(newestOwn(["a", "b"], new Set(["a", "b"]))).toBeNull()
    expect(newestOwn([], new Set())).toBeNull()
  })
})
