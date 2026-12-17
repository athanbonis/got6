import { expect, test } from "vitest"
import { bucketTokens, CLOSED_GROUP_LABEL, spaceUsage } from "../../src/server/usage/spaceUsage.js"
import { tokenReadout, type UsageRecord } from "../../src/server/usage/tokenReadout.js"
import type { DetailRecord } from "../../src/server/usage/costReadout.js"

const NOW = new Date(2026, 11, 7, 15, 0, 0).getTime()
const at = (day: number, hour = 10): number => new Date(2026, 11, day, hour, 0, 0).getTime()
const rec = (paneId: string, when: number, fresh: number): UsageRecord => ({ paneId, at: when, fresh, cacheRead: 0 })
const detail = (paneId: string, when: number, input: number): DetailRecord => ({ paneId, at: when, input, output: 0, cacheRead: 0, cacheWrite: 0 })

test("today is 24 hourly buckets by local hour; records outside the day are left out", () => {
  const out = bucketTokens([rec("a", at(7, 0), 5), rec("a", at(7, 0) + 59 * 60_000, 2), rec("a", at(7, 14), 9), rec("a", at(6, 14), 100), rec("a", NOW + 1000, 50)], "today", NOW)
  expect(out).toHaveLength(24)
  expect(out[0]).toBe(7)
  expect(out[14]).toBe(9)
  expect(out.reduce((sum, value) => sum + value, 0)).toBe(16)
})

test("7 days is 7 daily buckets, oldest first, today last", () => {
  const out = bucketTokens([rec("a", at(1, 0), 1), rec("a", at(1, 0) - 1, 99), rec("a", at(4, 12), 4), rec("a", at(7, 9), 7)], "week", NOW)
  expect(out).toEqual([1, 0, 0, 4, 0, 0, 7])
})

test("no records: all zero buckets", () => {
  expect(bucketTokens([], "today", NOW).every((value) => value === 0)).toBe(true)
  expect(bucketTokens([], "week", NOW)).toEqual([0, 0, 0, 0, 0, 0, 0])
})

const labels = new Map([["pw-1", "orderify"], ["pw-2", "got6"]])
const spaces = new Map([["a", "pw-1"], ["b", "pw-1"], ["c", "pw-2"], ["d", "pw-gone"]])
const names = new Map([["a", "alpha"], ["b", "beta"], ["c", "gamma"]])

function build(records: UsageRecord[], details: DetailRecord[] = []) {
  const readout = tokenReadout({ records, leadPaneId: "a", names, now: NOW })
  return spaceUsage({ records, details, readout, spaceOf: (paneId) => spaces.get(paneId) ?? null, labelOf: (id) => labels.get(id) ?? null, modelOf: () => "claude-sonnet-4-5", cacheTtl: "1h", now: NOW })
}

test("agents are grouped under their space, biggest space first; unknown or gone spaces fall into Closed agents, last", () => {
  const out = build([rec("a", at(7, 9), 100), rec("b", at(7, 9), 50), rec("c", at(7, 10), 120), rec("d", at(7, 10), 900), rec("x", at(7, 10), 30)])
  expect(out.today.map((group) => [group.label, group.spaceId, group.tokens])).toEqual([
    ["orderify", "pw-1", 150],
    ["got6", "pw-2", 120],
    [CLOSED_GROUP_LABEL, null, 930],
  ])
  expect(out.today[0]?.agents.map((agent) => agent.paneId)).toEqual(["a", "b"])
  expect(out.today[2]?.agents.map((agent) => agent.paneId)).toEqual(["d", "x"])
  expect(out.today[0]?.buckets[9]).toBe(150)
})

test("the week keeps earlier days; today leaves them out; cost is per group and estimated", () => {
  const out = build([rec("c", at(5, 10), 1000), rec("a", at(7, 9), 10)], [detail("c", at(5, 10), 1_000_000), detail("a", at(7, 9), 1_000_000)])
  expect(out.today.map((group) => group.label)).toEqual(["orderify"])
  expect(out.week.map((group) => group.label)).toEqual(["got6", "orderify"])
  expect(out.week[0]?.buckets).toEqual([0, 0, 0, 0, 1000, 0, 0])
  expect(out.week[0]?.usd).toBeGreaterThan(0)
})

test("a group whose model has no price says partial and has no dollars", () => {
  const records = [rec("a", at(7, 9), 10)]
  const readout = tokenReadout({ records, leadPaneId: null, names, now: NOW })
  const out = spaceUsage({ records, details: [detail("a", at(7, 9), 10)], readout, spaceOf: () => "pw-1", labelOf: (id) => labels.get(id) ?? null, modelOf: () => null, cacheTtl: "1h", now: NOW })
  expect(out.today[0]).toMatchObject({ usd: null, partial: true })
})
