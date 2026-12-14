import { describe, expect, it } from "vitest"
import { createSpending, spendingNotice, spentFromLog, spentTodayFromLogs } from "../../src/server/usage/spending.js"

const at = (h: number, d = 5) => new Date(2026, 11, d, h, 0, 0).getTime()
const agents = [
  { paneId: "p1", name: "Ann", workspaceId: "w1", spaceLabel: "Alpha" },
  { paneId: "p2", name: "Bo", workspaceId: "w1", spaceLabel: "Alpha" },
]
const on = { on: true, perAgent: 1000, perSpace: 1500 }
const agentOnly = { ...on, perSpace: 0 }

describe("spending", () => {
  it("says nothing while off or under 80%", () => {
    const s = createSpending()
    s.add("p1", 900, at(9))
    expect(s.check(agents, { ...on, on: false }, at(9))).toEqual([])
    expect(s.check(agents, { on: true, perAgent: 2000, perSpace: 0 }, at(9))).toEqual([])
  })
  it("ignores bad token counts", () => {
    const s = createSpending()
    s.add("p1", -5, at(9))
    s.add("p1", Number.NaN, at(9))
    expect(s.check(agents, { on: true, perAgent: 1, perSpace: 0 }, at(9))).toEqual([])
  })
  it("warns once at 80% and once at 100%, per agent", () => {
    const s = createSpending()
    s.add("p1", 800, at(9))
    expect(s.check(agents, agentOnly, at(9))).toEqual([spendingNotice("agent", "Ann", 800, 1000, "near")])
    expect(s.check(agents, agentOnly, at(10))).toEqual([])
    s.add("p1", 300, at(11))
    expect(s.check(agents, agentOnly, at(11))).toEqual([spendingNotice("agent", "Ann", 1100, 1000, "over")])
    expect(s.check(agents, agentOnly, at(12))).toEqual([])
  })
  it("counts a space across its agents", () => {
    const s = createSpending()
    s.add("p1", 700, at(9))
    s.add("p2", 600, at(9))
    expect(s.check(agents, { ...on, perAgent: 0 }, at(9))).toEqual([spendingNotice("space", "Alpha", 1300, 1500, "near")])
  })
  it("a jump past 100% gives only the 100% note", () => {
    const s = createSpending()
    s.add("p1", 5000, at(9))
    expect(s.check(agents, agentOnly, at(9))).toEqual([spendingNotice("agent", "Ann", 5000, 1000, "over")])
    expect(s.check(agents, agentOnly, at(10))).toEqual([])
  })
  it("starts again the next day", () => {
    const s = createSpending()
    s.add("p1", 900, at(9))
    s.check(agents, agentOnly, at(9))
    expect(s.check(agents, agentOnly, at(1, 6))).toEqual([])
    s.add("p1", 900, at(2, 6))
    expect(s.check(agents, agentOnly, at(2, 6))).toHaveLength(1)
  })
  it("the note tells the lead to tell the owner and stops nothing", () => {
    expect(spendingNotice("space", "Alpha", 1300, 1500, "near")).toMatch(/tell the owner/i)
  })
})

describe("spending, per-space override", () => {
  const overrideOf = (map: Record<string, number>) => (id: string): number | null => map[id] ?? null
  it("uses the space own limit instead of the global one", () => {
    const s = createSpending()
    s.add("p1", 900, at(9))
    s.add("p2", 900, at(9))
    const limits = { on: true, perAgent: 0, perSpace: 100_000, spaceLimitOf: overrideOf({ w1: 2000 }) }
    expect(s.check(agents, limits, at(9))).toEqual([spendingNotice("space", "Alpha", 1800, 2000, "near")])
  })
  it("falls back to the global limit when the space has none", () => {
    const s = createSpending()
    s.add("p1", 1600, at(9))
    const limits = { on: true, perAgent: 0, perSpace: 1500, spaceLimitOf: overrideOf({ other: 10 }) }
    expect(s.check(agents, limits, at(9))).toEqual([spendingNotice("space", "Alpha", 1600, 1500, "over")])
  })
  it("a raised override silences a global warning, and nothing fires while off", () => {
    const s = createSpending()
    s.add("p1", 1600, at(9))
    expect(s.check(agents, { on: true, perAgent: 0, perSpace: 1500, spaceLimitOf: overrideOf({ w1: 9000 }) }, at(9))).toEqual([])
    expect(s.check(agents, { on: false, perAgent: 0, perSpace: 1500, spaceLimitOf: overrideOf({ w1: 10 }) }, at(9))).toEqual([])
  })
})

describe("spending, after a restart", () => {
  it("adds up today's tokens across agents", () => {
    const s = createSpending()
    s.seed(new Map([["p1", 100]]), at(9))
    s.add("p2", 50, at(10))
    expect(s.today(at(10))).toBe(150)
    expect(s.today(at(1, 6))).toBe(0)
  })
  it("does not repeat a heads-up given before the restart", () => {
    const s = createSpending()
    s.seed(new Map([["p1", 900]]), at(9))
    expect(s.check(agents, agentOnly, at(9))).toEqual([])
    s.add("p1", 200, at(10))
    expect(s.check(agents, agentOnly, at(10))).toEqual([spendingNotice("agent", "Ann", 1100, 1000, "over")])
  })
  it("still warns when spending was off at the first check", () => {
    const s = createSpending()
    s.seed(new Map([["p1", 900]]), at(9))
    expect(s.check(agents, { ...agentOnly, on: false }, at(9))).toEqual([])
    expect(s.check(agents, agentOnly, at(10))).toEqual([spendingNotice("agent", "Ann", 900, 1000, "near")])
  })
  it("ignores bad seed counts", () => {
    const s = createSpending()
    s.seed(new Map([["p1", -5], ["p2", Number.NaN]]), at(9))
    expect(s.today(at(9))).toBe(0)
  })
})

describe("spentFromLog", () => {
  const usage = (hour: number, step: Record<string, unknown>) => JSON.stringify({ t: "step", turn: "t1", at: new Date(at(hour)).toISOString(), step: { kind: "usage", ok: true, costUsd: null, durationMs: null, ...step } })
  const full = { inputTokens: 10, outputTokens: 20, cacheReadTokens: 1000, cacheWriteTokens: 30 }
  it("counts input, output and cache writes of turns in the window, not cache reads", () => {
    const lines = [usage(8, full), usage(9, full), usage(12, full)]
    expect(spentFromLog(lines, at(9), at(12))).toBe(60)
  })
  it("skips turns without cache writes, other steps and bad lines", () => {
    const lines = [usage(9, { inputTokens: 10, outputTokens: 20 }), "not json", JSON.stringify({ t: "step", turn: "t1", at: new Date(at(9)).toISOString(), step: { kind: "text", text: "usage" } })]
    expect(spentFromLog(lines, at(0), at(23))).toBe(0)
  })
  it("reads every agent's log from the start of the day", async () => {
    const logs: Record<string, string[]> = { p1: [usage(9, full)], p2: [usage(9, full), usage(10, full)], p3: [] }
    const log = { summaries: async () => Object.keys(logs).map((paneId) => ({ paneId })), lines: async (paneId: string) => logs[paneId] ?? [] }
    expect(await spentTodayFromLogs(log, at(11))).toEqual(new Map([["p1", 60], ["p2", 120]]))
    expect(await spentTodayFromLogs(log, at(1, 6))).toEqual(new Map())
  })
})
