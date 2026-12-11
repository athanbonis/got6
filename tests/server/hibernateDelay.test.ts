import { expect, test } from "vitest"
import { isActivityEntry } from "../../src/shared/activity.js"
import { cacheTtlMinutes, hibernateDelay, sleepStep } from "../../src/server/engine/hibernate.js"

test("cache lifetime: 1h is 60 minutes, anything else 5", () => {
  expect(cacheTtlMinutes("1h")).toBe(60)
  expect(cacheTtlMinutes("5m")).toBe(5)
  expect(cacheTtlMinutes(undefined)).toBe(5)
  expect(cacheTtlMinutes("2h")).toBe(5)
})

test("delay is the longer of the setting and the cache lifetime", () => {
  expect(hibernateDelay(15, "5m")).toBe(15)
  expect(hibernateDelay(15, "1h")).toBe(60)
  expect(hibernateDelay(90, "1h")).toBe(90)
  expect(hibernateDelay(3, "5m")).toBe(5)
  expect(hibernateDelay(15, undefined)).toBe(15)
})

test("delay: 0, negative or not a number stays off", () => {
  expect(hibernateDelay(0, "1h")).toBe(0)
  expect(hibernateDelay(-1, "1h")).toBe(0)
  expect(hibernateDelay(Number.NaN, "1h")).toBe(0)
})

test("the sleep step has ISO times and the memory freed, and is a valid log step", () => {
  const step = sleepStep(Date.UTC(2026, 11, 8, 10, 0, 0), Date.UTC(2026, 11, 8, 11, 5, 0), 300_000_000)
  expect(step).toEqual({ kind: "sleep", sleptAt: "2026-12-08T10:00:00.000Z", wokeAt: "2026-12-08T11:05:00.000Z", savedBytes: 300_000_000 })
  expect(isActivityEntry({ at: step.wokeAt, step })).toBe(true)
  expect(isActivityEntry({ at: step.wokeAt, step: { ...step, savedBytes: null } })).toBe(true)
  expect(isActivityEntry({ at: step.wokeAt, step: { ...step, sleptAt: 5 } })).toBe(false)
})
