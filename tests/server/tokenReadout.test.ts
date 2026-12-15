import { expect, test } from "vitest"
import { cacheHitPercent, tokenReadout, usageRecordsOf, type UsageRecord } from "../../src/server/usage/tokenReadout.js"

const NOW = new Date(2026, 11, 7, 15, 0, 0).getTime()
const at = (day: number, hour = 10): number => new Date(2026, 11, day, hour, 0, 0).getTime()
const rec = (paneId: string, when: number, fresh: number, cacheRead = 0): UsageRecord => ({ paneId, at: when, fresh, cacheRead })
const names = new Map([
  ["lead", "Got6"],
  ["a", "jacky"],
])

test("today counts local-day records: total, the lead's share and each agent, biggest first", () => {
  const out = tokenReadout({ records: [rec("lead", at(7), 25), rec("a", at(7), 75), rec("a", at(6), 1000)], leadPaneId: "lead", names, now: NOW })
  expect(out.today.total).toBe(100)
  expect(out.today.lead).toEqual({ tokens: 25, percent: 25 })
  expect(out.today.agents).toEqual([
    { paneId: "a", label: "jacky", tokens: 75, percent: 75, lead: false, cachePercent: null },
    { paneId: "lead", label: "Got6", tokens: 25, percent: 25, lead: true, cachePercent: null },
  ])
})

test("the day starts at local midnight", () => {
  const out = tokenReadout({ records: [rec("a", at(7, 0), 5), rec("a", new Date(2026, 11, 6, 23, 59, 59).getTime(), 9)], leadPaneId: null, names, now: NOW })
  expect(out.today.total).toBe(5)
  expect(out.week.total).toBe(14)
})

test("7 days is today and the six days before; older and future records are left out", () => {
  const out = tokenReadout({ records: [rec("a", at(1, 0), 10), rec("a", at(1, 0) - 1, 99), rec("a", NOW + 60_000, 77)], leadPaneId: "lead", names, now: NOW })
  expect(out.week.total).toBe(10)
})

test("cache reads are summed apart and never change the total or the percentages", () => {
  const out = tokenReadout({ records: [rec("lead", at(7), 50, 9_000), rec("a", at(7), 50, 1_000)], leadPaneId: "lead", names, now: NOW })
  expect(out.today.cacheReads).toBe(10_000)
  expect(out.today.total).toBe(100)
  expect(out.today.lead?.percent).toBe(50)
})

test("no usage gives zeros, no agents and a lead of 0%", () => {
  const out = tokenReadout({ records: [], leadPaneId: "lead", names, now: NOW })
  expect(out.today).toEqual({ total: 0, lead: { tokens: 0, percent: 0 }, agents: [], cacheReads: 0 })
  expect(out.week.agents).toEqual([])
})

test("no lead gives lead null", () => {
  expect(tokenReadout({ records: [rec("a", at(7), 5)], leadPaneId: null, names, now: NOW }).today.lead).toBeNull()
})

test("closed agents get a stable numbered label, never a raw pane id; a closed lead is labelled Lead", () => {
  const records = [rec("pp-9", at(7), 5), rec("pp-2", at(7), 8), rec("old-lead", at(7), 1)]
  const out = tokenReadout({ records, leadPaneId: "old-lead", names, now: NOW })
  expect(out.today.agents.map((agent) => agent.label)).toEqual(["Closed agent 1", "Closed agent 2", "Lead"])
  expect(out.week.agents.map((agent) => agent.label)).toEqual(["Closed agent 1", "Closed agent 2", "Lead"])
  // The numbering follows pane ids over all records, so it does not change between today and the week.
  const later = tokenReadout({ records: [...records, rec("pp-1", at(1), 3)], leadPaneId: "old-lead", names, now: NOW })
  expect(later.today.agents.find((agent) => agent.paneId === "pp-2")?.label).toBe("Closed agent 2")
  expect(later.week.agents.find((agent) => agent.paneId === "pp-9")?.label).toBe("Closed agent 3")
})

test("a name known now is used for the same pane id", () => {
  const out = tokenReadout({ records: [rec("a", at(7), 5)], leadPaneId: null, names, now: NOW })
  expect(out.today.agents[0]?.label).toBe("jacky")
})

test("usage records come from log lines: input plus output is fresh, old records read cache as 0, other lines are skipped", () => {
  const when = new Date(2026, 11, 7, 9, 0, 0).toISOString()
  const step = (usage: object) => JSON.stringify({ t: "step", turn: "t1", at: when, step: { kind: "usage", ok: true, costUsd: null, durationMs: null, ...usage } })
  const lines = [
    step({ inputTokens: 10, outputTokens: 5 }),
    step({ inputTokens: 1, outputTokens: null, cacheReadTokens: 400, cacheWriteTokens: 50 }),
    step({ inputTokens: null, outputTokens: null }),
    JSON.stringify({ t: "turn", turn: "t1", at: when }),
    "not json",
  ]
  expect(usageRecordsOf("a", lines)).toEqual([
    { paneId: "a", at: Date.parse(when), fresh: 15, cacheRead: 0, input: 10, cacheWrite: 0, cacheKnown: false },
    { paneId: "a", at: Date.parse(when), fresh: 1, cacheRead: 400, input: 1, cacheWrite: 50, cacheKnown: true },
    { paneId: "a", at: Date.parse(when), fresh: 0, cacheRead: 0, input: 0, cacheWrite: 0, cacheKnown: false },
  ])
})

test("cache hit rate is read over read, write and uncached input, rounded down; null without cache figures or input", () => {
  expect(cacheHitPercent({ read: 920, write: 50, input: 30, known: true })).toBe(92)
  expect(cacheHitPercent({ read: 996, write: 4, input: 0, known: true })).toBe(99)
  expect(cacheHitPercent({ read: 0, write: 0, input: 0, known: true })).toBeNull()
  expect(cacheHitPercent({ read: 0, write: 0, input: 10, known: false })).toBeNull()
})

test("each agent gets its cache hit rate over the period; an engine without cache figures gets none", () => {
  const cached = (paneId: string, when: number, input: number, read: number, write: number): UsageRecord => ({ paneId, at: when, fresh: input, cacheRead: read, input, cacheWrite: write, cacheKnown: true })
  const records = [cached("lead", at(7), 10, 900, 90), cached("lead", at(7, 11), 0, 1000, 0), cached("lead", at(6), 1000, 0, 0), { paneId: "a", at: at(7), fresh: 500, cacheRead: 0, input: 400, cacheWrite: 0, cacheKnown: false }]
  const out = tokenReadout({ records, leadPaneId: "lead", names, now: NOW })
  expect(out.today.agents.find((agent) => agent.paneId === "lead")?.cachePercent).toBe(95)
  expect(out.week.agents.find((agent) => agent.paneId === "lead")?.cachePercent).toBe(63)
  expect(out.today.agents.find((agent) => agent.paneId === "a")?.cachePercent).toBeNull()
})

test("each agent carries the account it runs on, when one is given", () => {
  const account = { label: "orderify", folder: "~/.claude-orderify", isDefault: false, differs: false, expected: null }
  const out = tokenReadout({ records: [rec("a", at(7), 75), rec("lead", at(7), 25)], leadPaneId: "lead", names, now: NOW, accounts: new Map([["a", account]]) })
  expect(out.today.agents.find((agent) => agent.paneId === "a")?.account).toEqual(account)
  expect(out.today.agents.find((agent) => agent.paneId === "lead")).not.toHaveProperty("account")
})
