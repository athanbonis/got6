import { describe, expect, it } from "vitest"
import { claudeModelLabel } from "../../src/server/engine/adapters.js"

describe("claudeModelLabel", () => {
  it("shows the family and version", () => {
    expect(claudeModelLabel("claude-opus-5-5")).toBe("Opus 5.5")
    expect(claudeModelLabel("claude-sonnet-4-5-20250929")).toBe("Sonnet 4.5")
    expect(claudeModelLabel("claude-opus-4-20250514")).toBe("Opus 4")
    expect(claudeModelLabel("claude-fable-5-2")).toBe("Fable 5.2")
  })
  it("marks the 1M context variant", () => {
    expect(claudeModelLabel("claude-opus-5-5[1m]")).toBe("Opus 5.5 (1M)")
  })
  it("falls back to the family alone, or null when unknown", () => {
    expect(claudeModelLabel("claude-haiku")).toBe("Haiku")
    expect(claudeModelLabel("gpt-5")).toBeNull()
  })
})
