import { describe, expect, it } from "vitest"
import { createDailyTokens } from "../../src/server/usage/dailyTokens.js"
import { stepRun, newRunState } from "../../src/server/engine/headless.js"

const at = (h: number, d = 5) => new Date(2026, 11, d, h, 0, 0).getTime()

describe("dailyTokens", () => {
  it("adds up within a day", () => {
    const t = createDailyTokens()
    t.add(100, at(9))
    t.add(50, at(23))
    expect(t.today(at(23))).toBe(150)
  })
  it("starts again at local midnight", () => {
    const t = createDailyTokens()
    t.add(100, at(23))
    expect(t.today(at(0, 6))).toBe(0)
    t.add(7, at(1, 6))
    expect(t.today(at(2, 6))).toBe(7)
  })
  it("ignores bad numbers", () => {
    const t = createDailyTokens()
    t.add(-5, at(9))
    t.add(Number.NaN, at(9))
    expect(t.today(at(9))).toBe(0)
  })
})

describe("spentTokens on a turn end", () => {
  const turn = (spentTokens?: number | null) => ({ kind: "turnEnd" as const, replyId: "r", sessionId: null, ok: true, text: "hi", denied: [], costUsd: null, contextWindows: {}, ...(spentTokens === undefined ? {} : { spentTokens }) })
  const usageOf = (spent?: number | null) => stepRun(newRunState(), turn(spent)).out.find((o) => o.kind === "usage")
  it("is passed on when known", () => {
    expect(usageOf(42)).toMatchObject({ spentTokens: 42 })
  })
  it("is left off when unknown", () => {
    expect(usageOf(null)).not.toHaveProperty("spentTokens")
    expect(usageOf()).not.toHaveProperty("spentTokens")
  })
})
