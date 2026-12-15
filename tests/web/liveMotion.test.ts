import { expect, test } from "vitest"
import { AMBIENT_MS, BACKGROUND_FPS, AMBIENT_SMALL_MS, ambientDue, ambientPeriod, clusterMotion, flowingPanes, frameDue, motionRunning } from "../../web/src/liveMotion.js"

test("motion runs only when moving, shown and not reduced", () => {
  expect(motionRunning({ moving: true, hidden: false, reduceMotion: false })).toBe(true)
  expect(motionRunning({ moving: false, hidden: false, reduceMotion: false })).toBe(false)
  expect(motionRunning({ moving: true, hidden: true, reduceMotion: false })).toBe(false)
  expect(motionRunning({ moving: true, hidden: false, reduceMotion: true })).toBe(false)
})

test("only working and coordinating agents flow", () => {
  const agents = [
    { paneId: "a", state: "working" as const },
    { paneId: "b", state: "idle" as const },
    { paneId: "c", state: "waiting" as const },
    { paneId: "d", state: "coordinating" as const },
  ]
  expect(flowingPanes(agents)).toEqual(["a", "d"])
})

test("ambient dots come once per period, offset per pane", () => {
  const last = new Map<string, number>()
  expect(ambientDue(["a", "b"], last, 1000)).toEqual([])
  expect(last.get("a")).not.toBe(last.get("b"))
  let count = 0
  for (let t = 1000; t < 1000 + AMBIENT_MS * 3; t += 100) count += ambientDue(["a"], last, t).length
  expect(count).toBeGreaterThanOrEqual(2)
  expect(count).toBeLessThanOrEqual(4)
})

test("ambient state forgets panes that stopped", () => {
  const last = new Map<string, number>()
  ambientDue(["a", "b"], last, 0)
  ambientDue(["a"], last, 10)
  expect([...last.keys()]).toEqual(["a"])
})

test("cluster drift is small, slow and stable per space", () => {
  const m = clusterMotion("space-1")
  expect(clusterMotion("space-1")).toEqual(m)
  expect(m.duration).toBeGreaterThanOrEqual(22)
  expect(m.dx).toBeGreaterThanOrEqual(6)
  expect(m.dx).toBeLessThanOrEqual(12)
  expect(m.dy).toBeGreaterThanOrEqual(6)
  expect(m.dy).toBeLessThanOrEqual(12)
  expect(m.delay).toBeLessThanOrEqual(0)
  expect(clusterMotion("space-2")).not.toEqual(m)
})

test("ambientPeriod: the small graphs trickle more often than the full one", () => {
  expect(ambientPeriod("full")).toBe(AMBIENT_MS)
  expect(ambientPeriod("background")).toBe(AMBIENT_SMALL_MS)
  expect(ambientPeriod("mini")).toBe(AMBIENT_SMALL_MS)
  expect(AMBIENT_SMALL_MS).toBeLessThan(AMBIENT_MS)
})

test("only the background is held to about 24 frames a second", () => {
  expect(frameDue("full", 10, 9)).toBe(true)
  expect(frameDue("mini", 10, 9)).toBe(true)
  expect(frameDue("background", 1016.7, 1000)).toBe(false)
  expect(frameDue("background", 1039, 1000)).toBe(false)
  expect(frameDue("background", 1040, 1000)).toBe(true)
  expect(frameDue("background", 5, -Infinity)).toBe(true)
  expect(BACKGROUND_FPS).toBe(24)
})
