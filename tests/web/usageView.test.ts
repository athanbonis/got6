import { expect, test } from "vitest"
import { agentBarPercent, chartHeights, chartLabel, chartTicks, readLowResources, readSpaceUsage, resourceRows, rowText } from "../../web/src/usageView.js"

const agent = { paneId: "a", label: "jacky", tokens: 150, percent: 75, lead: false, cachePercent: null }
const group = { spaceId: "s1", label: "Got6", tokens: 150, usd: 1.5, partial: false, buckets: [0, 150], agents: [agent] }

test("the per-space part is read when well formed and null otherwise", () => {
  expect(readSpaceUsage({ spaces: { today: [group], week: [] } })).toEqual({ today: [group], week: [] })
  expect(readSpaceUsage({})).toBeNull()
  expect(readSpaceUsage({ spaces: { today: [{ ...group, buckets: ["x"] }], week: [] } })).toBeNull()
  expect(readSpaceUsage({ spaces: { today: [{ ...group, agents: [{}] }], week: [] } })).toBeNull()
})

test("chart bars scale to the tallest; small values stay visible; empty is flat", () => {
  expect(chartHeights([0, 50, 100])).toEqual([0, 50, 100])
  expect(chartHeights([1, 1000])).toEqual([4, 100])
  expect(chartHeights([0, 0])).toEqual([0, 0])
  expect(chartLabel("today")).toBe("Per hour, today")
  expect(chartLabel("week")).toBe("Per day, 7 days")
})

test("agent bars are measured against the biggest agent of the space", () => {
  const two = { agents: [agent, { ...agent, paneId: "b", tokens: 50 }] }
  expect(agentBarPercent(two, 150)).toBe(100)
  expect(agentBarPercent(two, 50)).toBe(33)
  expect(agentBarPercent({ agents: [] }, 0)).toBe(0)
})

const MB = 1024 * 1024
const report = {
  total: { memBytes: 1000 * MB, cpuPercent: 50, processes: 10 },
  agents: [
    { paneId: "a", name: "a", memBytes: 300 * MB, cpuPercent: 10, processes: 2 },
    { paneId: "b", name: "b", memBytes: 200 * MB, cpuPercent: 5, processes: 3 },
    { paneId: "c", name: "c", memBytes: 100 * MB, cpuPercent: 5, processes: 1 },
  ],
}

test("resources add up per space; the rest of the total is Got6; unknown agents are closed", () => {
  const of = new Map([
    ["a", { id: "s1", label: "Got6" }],
    ["b", { id: "s1", label: "Got6" }],
  ])
  const rows = resourceRows(report, of, "Closed agents")
  expect(rows.map((row) => [row.label, row.memBytes / MB, row.cpuPercent, row.processes])).toEqual([
    ["Got6", 500, 15, 5],
    ["Closed agents", 100, 5, 1],
    ["Got6", 400, 30, 4],
  ])
  expect(rows.map((row) => row.key)).toEqual(["s1", "closed", "got6"])
})

test("the Got6 row never goes below zero", () => {
  const rows = resourceRows({ ...report, total: { memBytes: 0, cpuPercent: 0, processes: 0 } }, new Map(), "Closed agents")
  expect(rows[rows.length - 1]).toMatchObject({ memBytes: 0, cpuPercent: 0, processes: 0 })
  expect(rowText({ memBytes: 812 * MB, cpuPercent: 35, processes: 1 })).toBe("812 MB · 35% CPU · 1 process")
})

test("the low-memory line is read only when it is text", () => {
  expect(readLowResources({ line: "Memory is low." })).toBe("Memory is low.")
  expect(readLowResources({ line: null })).toBeNull()
  expect(readLowResources({ line: "" })).toBeNull()
  expect(readLowResources(null)).toBeNull()
})

test("the hourly chart gets four hour labels; the daily one none", () => {
  expect(chartTicks("today", 24)).toEqual([
    { left: 0, label: "00" },
    { left: 25, label: "06" },
    { left: 50, label: "12" },
    { left: 75, label: "18" },
  ])
  expect(chartTicks("week", 7)).toEqual([])
  expect(chartTicks("today", 3)).toEqual([])
})
