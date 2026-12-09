import { expect, test } from "vitest"
import { cardUsageLine, memText, readResources, sleptText, usageText } from "../../web/src/resourceView.js"

test("memory and usage read as short text", () => {
  expect(memText(812 * 1024 * 1024)).toBe("812 MB")
  expect(memText(1.5 * 1024 * 1024 * 1024)).toBe("1.5 GB")
  expect(usageText({ memBytes: 1024 * 1024, cpuPercent: 3, processes: 1 })).toBe("1 MB · 3% CPU · 1 process")
})

test("a reply is read only when well formed", () => {
  const usage = { memBytes: 1, cpuPercent: 0, processes: 2 }
  expect(readResources({ report: { total: usage, agents: [{ paneId: "p", name: "Ann", ...usage }] } })?.agents).toHaveLength(1)
  expect(readResources({ report: null })).toBeNull()
  expect(readResources({ report: { total: usage, agents: [{ paneId: "p" }] } })).toBeNull()
  expect(readResources({ report: { total: { ...usage, memBytes: -1 }, agents: [] } })).toBeNull()
})

test("card line shows CPU and memory for one agent, or nothing", () => {
  const usage = { memBytes: 340 * 1024 * 1024, cpuPercent: 12, processes: 2 }
  const report = { total: usage, agents: [{ paneId: "p1", name: "Ann", ...usage }] }
  expect(cardUsageLine(report, "p1")).toBe("CPU 12% · 340 MB")
  expect(cardUsageLine(report, "p2")).toBeNull()
  expect(cardUsageLine(null, "p1")).toBeNull()
})

test("sleptText says how many sleep and what stopping them freed; readResources keeps it", () => {
  expect(sleptText(undefined)).toBeNull()
  expect(sleptText({ count: 2, savedBytes: 600 * 1024 * 1024, unknown: 0 })).toBe("2 asleep, about 600 MB freed")
  expect(sleptText({ count: 2, savedBytes: 300 * 1024 * 1024, unknown: 1 })).toBe("2 asleep, about 300 MB freed, 1 not measured")
  expect(sleptText({ count: 1, savedBytes: 0, unknown: 1 })).toBe("1 asleep, memory not measured")
  const usage = { memBytes: 1, cpuPercent: 0, processes: 1 }
  const report = readResources({ report: { total: usage, agents: [] }, hibernated: { count: 1, savedBytes: 5, unknown: 0 } })
  expect(report?.hibernated).toEqual({ count: 1, savedBytes: 5, unknown: 0 })
  expect(readResources({ report: { total: usage, agents: [] }, hibernated: "x" })).not.toHaveProperty("hibernated")
})
