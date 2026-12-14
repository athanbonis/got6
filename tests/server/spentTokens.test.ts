import { describe, expect, it } from "vitest"
import { stepRun, newRunState } from "../../src/server/engine/headless.js"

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
