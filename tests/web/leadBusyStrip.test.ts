import { expect, test } from "vitest"
import { BUSY_HANDED_OFF, clockText, leadBusyStrip } from "../../web/src/leadBusyStrip.js"

const since = "2026-12-19T10:00:00.000Z"
const at = (seconds: number): number => Date.parse(since) + seconds * 1000

test("no strip without a waiting owner message", () => {
  expect(leadBusyStrip({}, at(5))).toBeNull()
})

test("before the nudge: busy, the wait as m:ss and the current step", () => {
  expect(leadBusyStrip({ leadBusy: { step: "gh pr list --label 0.14", since, nudged: false } }, at(38))).toEqual({ tone: "warn", title: "Lead is busy · 0:38", detail: "gh pr list --label 0.14" })
  expect(leadBusyStrip({ leadBusy: { step: null, since, nudged: false } }, at(75))?.title).toBe("Lead is busy · 1:15")
})

test("after the nudge: Got6 asked the lead to hand off and answer", () => {
  expect(leadBusyStrip({ leadBusy: { step: "x", since, nudged: true } }, at(45))).toEqual({ tone: "needs", title: BUSY_HANDED_OFF, detail: "0:45 waiting" })
})

test("the clock never goes negative and rolls over minutes", () => {
  expect(clockText(-5000)).toBe("0:00")
  expect(clockText(59_999)).toBe("0:59")
  expect(clockText(600_000)).toBe("10:00")
})
