import { describe, expect, it } from "vitest"
import { followBehavior, SEND_MS, SEND_RISE_PX, SEND_SCALE, SEND_WINDOW_MS, SendWindow, slideSpec } from "../../web/src/sendMotion.js"

describe("slideSpec", () => {
  it("slides the real bubble a short way, quickly, with transform and opacity only", () => {
    const spec = slideSpec(false)
    expect(spec).not.toBeNull()
    expect(SEND_MS).toBeGreaterThanOrEqual(200)
    expect(SEND_MS).toBeLessThanOrEqual(250)
    expect(SEND_RISE_PX).toBeGreaterThanOrEqual(12)
    expect(SEND_RISE_PX).toBeLessThanOrEqual(24)
    expect(SEND_SCALE).toBeGreaterThanOrEqual(0.96)
    for (const frame of spec!.keyframes) expect(Object.keys(frame).filter((key) => key !== "offset").sort()).toEqual(["opacity", "transform"])
    expect(spec!.keyframes[1]).toEqual({ transform: "none", opacity: 1 })
    expect(spec!.options.duration).toBe(SEND_MS)
  })
  it("does nothing with reduced motion", () => {
    expect(slideSpec(true)).toBeNull()
  })
})

describe("followBehavior", () => {
  it("glides for the user's own send and is instant with reduced motion", () => {
    expect(followBehavior(true, false)).toBe("smooth")
    expect(followBehavior(true, true)).toBe("auto")
  })
  it("leaves other arrivals as they were", () => {
    expect(followBehavior(false, false)).toBe("auto")
  })
})

describe("SendWindow", () => {
  it("lets the first bubble after Send animate, once", () => {
    const send = new SendWindow()
    send.open(1000)
    expect(send.active(1100)).toBe(true)
    expect(send.claim(1200)).toBe(true)
    expect(send.claim(1210)).toBe(false)
    expect(send.active(1300)).toBe(false)
  })
  it("does not animate a bubble that was not asked for", () => {
    expect(new SendWindow().claim(5)).toBe(false)
  })
  it("a failed send or a late arrival animates nothing", () => {
    const failed = new SendWindow()
    failed.open(0)
    failed.close()
    expect(failed.claim(10)).toBe(false)
    const late = new SendWindow()
    late.open(0)
    expect(late.claim(SEND_WINDOW_MS + 1)).toBe(false)
  })
})
