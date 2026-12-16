import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { expect, test, vi } from "vitest"
import { formatClock, formatWorked, withDeviceClock } from "../../web/src/format.js"

test("formatWorked reads like a person would say it", () => {
  expect(formatWorked(30_000)).toBe("under a minute")
  expect(formatWorked(4 * 60_000 + 59_000)).toBe("4 min")
  expect(formatWorked(87 * 60_000)).toBe("1 h 27 min")
  expect(formatWorked(120 * 60_000)).toBe("2 h")
})

// The device's words for the time, whatever this computer's language is.
function onDevice(locale: string, check: () => void): void {
  const real = Date.prototype.toLocaleTimeString
  const spy = vi.spyOn(Date.prototype, "toLocaleTimeString").mockImplementation(function (this: Date, _, options) {
    return real.call(this, locale, options)
  })
  try {
    check()
  } finally {
    spy.mockRestore()
  }
}

test("the time at the end of Got6's own lines follows the device; a time in a job's name stays", () => {
  onDevice("en-US", () => {
    expect(withDeviceClock('Got6 scheduled a message to itself: "Check at 09:00", every weekday, 14:35.')).toBe('Got6 scheduled a message to itself: "Check at 09:00", every weekday, 02:35\u00a0PM.')
    expect(withDeviceClock("Once, 2026-12-18 16:20")).toBe("Once, 2026-12-18 04:20\u00a0PM")
    expect(withDeviceClock("Every 5 minutes")).toBe("Every 5 minutes")
    expect(withDeviceClock("Cron 5 4 * * 1")).toBe("Cron 5 4 * * 1")
  })
})

test("a Greek time already ends with a dot, so no second one follows", () => {
  onDevice("el-GR", () => expect(withDeviceClock("Usage limit reached. Goes on by itself at 03:10.")).toMatch(/ at 03:10\u00a0[^.]+\.[^.]+\.$/))
})

test("no page file picks its own clock format: every time goes through format.ts", () => {
  const dir = path.resolve("web/src")
  const own = readdirSync(dir).filter((file) => /\.tsx?$/.test(file) && file !== "format.ts" && /toLocaleTimeString|"en-GB"|getMinutes\(\)/.test(readFileSync(path.join(dir, file), "utf8")))
  // The scheduler's form fills a time field, which takes 24-hour text only.
  expect(own.filter((file) => file !== "schedulerForm.ts")).toEqual([])
  expect(formatClock("2026-12-17T10:00:00Z")).toMatch(/\d/)
})
