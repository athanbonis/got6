import { expect, test } from "vitest"
import { agentViews, GRACE_MS, IDLE_LIMIT_MS, keepRecord, markOrphans, mergeFound, noticeText, planStops, updateIdle, without, type AgentView, type Tracked } from "../../src/server/processes/leftoverState.js"
import type { ProcInfo } from "../../src/server/processes/processList.js"

const info = (pid: number, startMs = 1000): ProcInfo => ({ pid, ppid: 1, startMs, name: "node", command: "node vite.js" })
const rec = (pid: number, over: Partial<Tracked> = {}): Tracked => ({ pid, ppid: 1, startMs: 1000, command: "node vite.js", folder: "/w", ports: [5173], agentId: "p1", agentName: "Ann", firstSeen: 0, kept: false, stopAt: null, stopReason: null, orphan: false, ...over })
const busy = new Map<string, AgentView>([["p1", { name: "Ann", running: true, idleMs: null }]])
const idle = new Map<string, AgentView>([["p1", { name: "Ann", running: true, idleMs: IDLE_LIMIT_MS }]])
const ended = new Map<string, AgentView>()

test("merge adds finds, refreshes ports, and drops records whose process is gone or was reused", () => {
  const records = [rec(1), rec(2), rec(3)]
  const list = [info(1), info(2, 9999), info(4)]
  const merged = mergeFound(records, [{ proc: info(4), agentId: "p1", agentName: "Ann", folder: "/w" }], list, [{ pid: 1, port: 3000 }], 50)
  expect(merged.map((r) => [r.pid, r.ports])).toEqual([[1, [3000]], [4, []]])
  expect(merged[1].firstSeen).toBe(50)
})

test("an idle agent's process is first announced, then stopped once the grace has passed", () => {
  const first = planStops([rec(1)], idle, 100)
  expect(first.stop).toEqual([])
  expect(first.records[0]).toMatchObject({ stopAt: 100 + GRACE_MS, stopReason: "idle" })
  expect(noticeText(first.records[0], 100)).toBe("Stopping vite :5173 in 60 s")
  expect(planStops(first.records, idle, 100 + GRACE_MS - 1).stop).toEqual([])
  expect(planStops(first.records, idle, 100 + GRACE_MS).stop).toHaveLength(1)
})

test("a plan is cleared when the agent turns busy again", () => {
  const planned = planStops([rec(1)], idle, 100).records
  expect(planStops(planned, busy, 200).records[0]).toMatchObject({ stopAt: null, stopReason: null })
})

test("Keep stops the idle plan and it is never asked again while the agent runs", () => {
  const planned = planStops([rec(1)], idle, 100).records
  const kept = keepRecord(planned, { pid: 1, startMs: 1000 })
  expect(kept[0]).toMatchObject({ kept: true, stopAt: null })
  expect(planStops(kept, idle, 10 * IDLE_LIMIT_MS)).toMatchObject({ stop: [] })
  expect(planStops(kept, idle, 10 * IDLE_LIMIT_MS).records[0].stopAt).toBeNull()
})

test("an ended agent's process, kept or not, is announced and stopped; Keep is then refused", () => {
  const first = planStops([rec(1), rec(2, { kept: true })], ended, 100)
  expect(first.records.map((r) => r.stopReason)).toEqual(["ended", "ended"])
  expect(keepRecord(first.records, { pid: 1, startMs: 1000 })[0].kept).toBe(false)
  expect(planStops(first.records, ended, 100 + GRACE_MS).stop.map((r) => r.pid)).toEqual([1, 2])
})

test("a reused pane id with another name counts as an ended agent", () => {
  const views = agentViews([{ paneId: "p1", name: "Bo" }], new Set(["p1"]), new Map(), 0)
  expect(planStops([rec(1)], views, 100).records[0].stopReason).toBe("ended")
})

test("orphans are never planned for a stop", () => {
  const orphan = rec(1, { orphan: true })
  expect(planStops([orphan], ended, 10 * IDLE_LIMIT_MS)).toEqual({ records: [orphan], stop: [] })
})

test("at start only the same pid and start time stay, marked orphan", () => {
  const out = markOrphans([rec(1, { stopAt: 5, stopReason: "idle" }), rec(2), rec(3)], [info(1), info(2, 7)])
  expect(out.map((r) => [r.pid, r.orphan, r.stopAt])).toEqual([[1, true, null]])
})

test("idle clock starts when idle and resets when not", () => {
  let since = updateIdle(new Map(), [{ paneId: "p1", status: "idle" }, { paneId: "p2", status: "working" }], 10)
  expect([...since]).toEqual([["p1", 10]])
  since = updateIdle(since, [{ paneId: "p1", status: "idle" }], 99)
  expect(since.get("p1")).toBe(10)
  expect(updateIdle(since, [{ paneId: "p1", status: "working" }], 100).size).toBe(0)
})

test("without removes by key", () => {
  expect(without([rec(1), rec(2)], [{ pid: 1, startMs: 1000 }]).map((r) => r.pid)).toEqual([2])
})

test("an agent whose engine is not running is idle from then on, not ended", () => {
  const since = updateIdle(new Map(), [{ paneId: "p1", status: "unknown" }], 10, new Set())
  expect(since.get("p1")).toBe(10)
  const views = agentViews([{ paneId: "p1", name: "Ann" }], new Set(), since, 10)
  expect(planStops([rec(1)], views, 10).records[0].stopReason).toBeNull()
})

test("Keep on a root keeps its tracked children too", () => {
  const kept = keepRecord([rec(2), rec(3, { ppid: 2, startMs: 1001 }), rec(4, { ppid: 9 })], { pid: 2, startMs: 1000 })
  expect(kept.map((r) => [r.pid, r.kept])).toEqual([[2, true], [3, true], [4, false]])
})
