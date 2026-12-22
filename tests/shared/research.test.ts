import { describe, expect, it } from "vitest"
import { priceOfAlias } from "../../src/shared/prices.js"
import { DEFAULT_BUDGET, MAX_NOTES_INLINE, builderTask, capReached, capText, decideResearch, notesFile, parseBudget, presetResearch, researchModes, resumeResearchPrompt, settleTurn, tokensPerUsd } from "../../src/shared/research.js"

const budget = { ...DEFAULT_BUDGET, model: "sonnet" }

describe("decideResearch per preset", () => {
  const decide = (preset: string, newFeature: boolean, armed: typeof budget | null = null) => decideResearch({ armed, setting: presetResearch(preset, undefined, budget), newFeature }).kind

  it("never suggests in Thrifty or an own preset", () => {
    expect(decide("thrifty", true)).toBe("none")
    expect(decide("my-own", true)).toBe("none")
  })

  it("asks in Standard and runs in Deep, for new features only", () => {
    expect(decide("standard", true)).toBe("ask")
    expect(decide("deep", true)).toBe("run")
    expect(decide("standard", false)).toBe("none")
    expect(decide("deep", false)).toBe("none")
  })

  it("runs whenever the owner's switch is on, in any preset", () => {
    expect(decide("thrifty", false, budget)).toBe("run")
    expect(decideResearch({ armed: budget, setting: presetResearch("thrifty", undefined, budget), newFeature: false })).toEqual({ kind: "run", budget, by: "owner" })
  })

  it("Deep runs with a $2 / 20 min cap", () => {
    expect(presetResearch("deep", undefined, budget).budget).toEqual({ usd: 2, minutes: 20, model: "sonnet" })
  })
})

describe("the cap", () => {
  it("stops at the dollar cap on an API key", () => {
    expect(capReached({ usd: 0.99, tokens: 0 }, 1, "sonnet", false, 0, 10, 60_000)).toBeNull()
    expect(capReached({ usd: 1, tokens: 0 }, 1, "sonnet", false, 0, 10, 60_000)).toBe("cap")
  })

  it("stops at the same dollars as tokens on a login", () => {
    const rate = tokensPerUsd(priceOfAlias("sonnet")) ?? 0
    expect(rate).toBeGreaterThan(0)
    expect(capReached({ usd: 0, tokens: rate - 1 }, 1, "sonnet", true, 0, 10, 0)).toBeNull()
    expect(capReached({ usd: 0, tokens: rate }, 1, "sonnet", true, 0, 10, 0)).toBe("cap")
    expect(capText(1, "sonnet", true)).toMatch(/tokens$/)
    expect(capText(1, "sonnet", false)).toBe("$1.00")
  })

  it("stops at the time limit", () => {
    expect(capReached({ usd: 0, tokens: 0 }, 1, "sonnet", false, 0, 10, 10 * 60_000)).toBe("time")
  })

  it("a turn's reported cost replaces its estimate", () => {
    expect(settleTurn({ usd: 0.2, tokens: 100 }, { usd: 0.5, tokens: 900 }, { costUsd: 0.3, tokens: 1000 }, null)).toEqual({ usd: 0.5, tokens: 1100 })
  })
})

describe("the notes handoff", () => {
  it("names the notes file under research/", () => {
    expect(notesFile("Saved carts!")).toBe("research/saved-carts.md")
  })

  it("puts the notes in the builder's task, marked partial at the cap", () => {
    const task = builderTask("Add saved carts", { path: "/w/research/saved-carts.md", text: "- keep carts 30 days", partial: true })
    expect(task).toContain("Add saved carts")
    expect(task).toContain("partial")
    expect(task).toContain("- keep carts 30 days")
    expect(task).toContain("/w/research/saved-carts.md")
  })

  it("cuts long notes and goes on without empty ones", () => {
    const long = builderTask("t", { path: "/w/research/x.md", text: "a".repeat(MAX_NOTES_INLINE + 50), partial: false })
    expect(long).toContain("(cut;")
    expect(builderTask("t", { path: "/w/research/x.md", text: "  ", partial: false })).toContain("left no notes")
  })
})

describe("parseBudget", () => {
  it("takes a sane cap and refuses the rest", () => {
    expect(parseBudget({ usd: 2, minutes: 20, model: "haiku" })).toEqual({ usd: 2, minutes: 20, model: "haiku" })
    expect(parseBudget({ usd: 0, minutes: 20, model: null })).toBeNull()
    expect(parseBudget({ usd: 1, minutes: 1.5, model: null })).toBeNull()
    expect(parseBudget({ usd: 1, minutes: 10, model: "bad name with spaces" })).toBeNull()
  })
})

describe("a preset's own research setting", () => {
  const own = { mode: "suggest" as const, budget: { usd: 5, minutes: 5, model: "haiku" } }

  it("wins over the built-in default", () => {
    expect(presetResearch("deep", own, budget)).toEqual(own)
    expect(presetResearch("my-own", { ...own, mode: "on" }, budget).mode).toBe("on")
  })

  it("never suggests in Thrifty", () => {
    expect(researchModes("thrifty")).toEqual(["off", "on"])
    expect(researchModes("standard")).toEqual(["off", "suggest", "on"])
    expect(presetResearch("thrifty", own, budget).mode).toBe("off")
    expect(presetResearch("thrifty", { ...own, mode: "on" }, budget).mode).toBe("on")
  })

  it("a fresh researcher reads the notes and extends them", () => {
    const prompt = resumeResearchPrompt("Add saved carts", "saved carts", budget, "$1", "- keep 30 days")
    expect(prompt).toContain("- keep 30 days")
    expect(prompt).toContain(notesFile("saved carts"))
  })
})
