import { expect, test } from "vitest"
import { createResources, MIN_GAP_MS } from "../../src/server/usage/resources.js"
import { cpuPercent, parseCpuTime, parseUnixResources, parseWindowsResources, readUsage, treePids, type ResProc } from "../../src/server/usage/resourceUsage.js"

const MB = 1024 * 1024
const p = (pid: number, ppid: number, mb: number, cpuMs: number): ResProc => ({ pid, ppid, rssBytes: mb * MB, cpuMs })

test("windows lines parse; junk is skipped", () => {
  expect(parseWindowsResources("4\t0\t1048576\t1500\nbad\n\n10\t4\t2048\t7")).toEqual([p(4, 0, 1, 1500), { pid: 10, ppid: 4, rssBytes: 2048, cpuMs: 7 }])
})

test("ps lines parse: rss in KB, CPU time in its formats", () => {
  expect(parseCpuTime("1:02.50")).toBe(62_500)
  expect(parseCpuTime("01:02:03")).toBe(3_723_000)
  expect(parseCpuTime("2-00:00:01")).toBe(172_801_000)
  expect(parseCpuTime("x")).toBeNull()
  expect(parseUnixResources("  12   1  2048  0:01.00\nnope\n 13 12 1 00:00:02")).toEqual([
    { pid: 12, ppid: 1, rssBytes: 2048 * 1024, cpuMs: 1000 },
    { pid: 13, ppid: 12, rssBytes: 1024, cpuMs: 2000 },
  ])
})

test("a tree is the root and everything under it, once, even with a loop", () => {
  const list = [p(1, 0, 1, 0), p(2, 1, 1, 0), p(3, 2, 1, 0), p(4, 9, 1, 0), p(9, 4, 1, 0)]
  expect([...treePids(list, 1)].sort()).toEqual([1, 2, 3])
  expect([...treePids(list, 4)].sort()).toEqual([4, 9])
  expect(treePids(list, 77).size).toBe(0)
})

test("cpu is the change over the time between readings; a drop counts as 0", () => {
  expect(cpuPercent(1000, 2000, 2000)).toBe(50)
  expect(cpuPercent(undefined, 2000, 2000)).toBe(0)
  expect(cpuPercent(5000, 2000, 2000)).toBe(0)
})

test("agents include their children; the total covers Got6 and the agents' trees, nothing else", () => {
  const list = [p(1, 0, 100, 0), p(2, 1, 50, 0), p(20, 0, 300, 0), p(21, 20, 200, 0), p(22, 21, 100, 0), p(99, 0, 999, 0)]
  const first = readUsage(list, { self: 1, agents: [{ paneId: "a", pid: 20 }] }, {}, 0)
  expect(first.agents.a).toEqual({ memBytes: 600 * MB, cpuPercent: 0, processes: 3 })
  expect(first.total).toEqual({ memBytes: 750 * MB, cpuPercent: 0, processes: 5 })
  const later = list.map((proc) => (proc.pid === 22 ? { ...proc, cpuMs: 1000 } : proc))
  expect(readUsage(later, { self: 1, agents: [{ paneId: "a", pid: 20 }] }, first.totals, 2000).agents.a.cpuPercent).toBe(50)
})

test("the service reads at most once per gap and keeps the last good report", async () => {
  let clock = 1000
  let calls = 0
  let list: ResProc[] | null = [p(1, 0, 10, 0), p(2, 1, 20, 0)]
  const resources = createResources({
    sample: async () => (calls++, list),
    self: 1,
    runs: () => [{ paneId: "a", pid: 2 }, { paneId: "gone", pid: 55 }],
    names: () => [{ paneId: "a", name: "Ann" }],
    now: () => clock,
  })
  const first = await resources.read()
  expect(first?.agents).toEqual([{ paneId: "a", name: "Ann", memBytes: 20 * MB, cpuPercent: 0, processes: 1 }])
  expect(first?.total.memBytes).toBe(30 * MB)
  await resources.read()
  expect(calls).toBe(1)
  clock += MIN_GAP_MS
  list = null
  expect(await resources.read()).toEqual(first)
  expect(calls).toBe(2)
})
