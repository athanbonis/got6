import { expect, test } from "vitest"
import { nextAfter, parseCron, shortestGap } from "../../src/shared/cron.js"

const at = (y: number, mo: number, d: number, h: number, mi: number): number => new Date(y, mo - 1, d, h, mi).getTime()
const cron = (text: string) => {
  const parsed = parseCron(text)
  if (!parsed) throw new Error(`bad cron ${text}`)
  return parsed
}

test("rejects bad cron", () => {
  for (const bad of ["", "* * * *", "60 * * * *", "* 24 * * *", "* * 0 * *", "*/0 * * * *", "a b c d e", "1-2-3 * * * *", "5-1 * * * *", "* * * 13 *"]) expect(parseCron(bad), bad).toBeNull()
})

test("weekdays at 08:30 skip the weekend", () => {
  const c = cron("30 8 * * 1-5")
  // Fri 4 Dec 2026, after 08:30: next is Mon 7 Dec.
  expect(nextAfter(c, at(2026, 12, 4, 9, 0))).toBe(at(2026, 12, 7, 8, 30))
  expect(nextAfter(c, at(2026, 12, 4, 8, 0))).toBe(at(2026, 12, 4, 8, 30))
  // Strictly after.
  expect(nextAfter(c, at(2026, 12, 4, 8, 30))).toBe(at(2026, 12, 7, 8, 30))
})

test("steps, lists and 7 as Sunday", () => {
  expect(nextAfter(cron("*/15 * * * *"), at(2026, 12, 4, 9, 1))).toBe(at(2026, 12, 4, 9, 15))
  expect(nextAfter(cron("0 9,17 * * 7"), at(2026, 12, 4, 9, 0))).toBe(at(2026, 12, 6, 9, 0))
  expect(nextAfter(cron("0 10 1 * *"), at(2026, 12, 4, 9, 0))).toBe(at(2027, 1, 1, 10, 0))
})

test("day of month and weekday both set: either matches", () => {
  const c = cron("0 9 15 * 1")
  expect(nextAfter(c, at(2026, 12, 4, 10, 0))).toBe(at(2026, 12, 7, 9, 0))
})

test("a date that never comes returns null", () => {
  expect(nextAfter(cron("0 0 31 2 *"), at(2026, 1, 1, 0, 0))).toBeNull()
})

test("shortest gap", () => {
  expect(shortestGap(cron("*/10 * * * *"), at(2026, 12, 4, 9, 0))).toBe(10 * 60_000)
  expect(shortestGap(cron("0,10 8 * * *"), at(2026, 12, 4, 9, 0))).toBe(10 * 60_000)
  expect(shortestGap(cron("30 8 * * *"), at(2026, 12, 4, 9, 0))).toBe(24 * 3_600_000)
})
