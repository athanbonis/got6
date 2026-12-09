import { expect, test } from "vitest"
import { sleepSummary, timelineOf } from "../../web/src/activityTimeline.js"

const at = (h: number, m: number): string => new Date(2026, 11, 8, h, m).toISOString()

test("sleep summary: local slept and woke times and the memory freed", () => {
  expect(sleepSummary({ sleptAt: at(10, 0), wokeAt: at(11, 5), savedBytes: 300 * 1024 * 1024 })).toBe("Slept 10:00, woke 11:05 · freed about 300 MB")
  expect(sleepSummary({ sleptAt: at(9, 7), wokeAt: at(9, 59), savedBytes: null })).toBe("Slept 09:07, woke 09:59 · memory not measured")
})

test("a sleep step is one timeline item", () => {
  const items = timelineOf([{ at: at(11, 5), step: { kind: "sleep", sleptAt: at(10, 0), wokeAt: at(11, 5), savedBytes: null } }])
  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({ icon: "sleep", title: "Slept while idle", error: false })
})
