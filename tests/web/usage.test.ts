import { expect, test } from "vitest"
import type { UsageAlert, UsageLimits } from "../../src/shared/types.js"
import { formatTime } from "../../web/src/format.js"
import { activityIsEmpty, alertText, contextLabel, contextLevel, contextLimitFor, contextTip, tokenWords, interleaveAlerts, isStale, limitParts, resetsInWords, shouldNotifyAlert } from "../../web/src/usage.js"

const MIN = 60_000
const HOUR = 60 * MIN
const NOW = Date.UTC(2026, 10, 26, 12, 0, 0)

test("context levels: quiet below 70, amber from 70, red from 90", () => {
  expect(contextLevel(0)).toBe("quiet")
  expect(contextLevel(69.9)).toBe("quiet")
  expect(contextLevel(70)).toBe("amber")
  expect(contextLevel(89.9)).toBe("amber")
  expect(contextLevel(90)).toBe("red")
  expect(contextLevel(100)).toBe("red")
})

test("the context label rounds the percentage", () => {
  expect(contextLabel(61.6)).toBe("Context 62%")
  expect(contextLabel(0)).toBe("Context 0%")
})

test("token counts read short", () => {
  expect(tokenWords(950)).toBe("950")
  expect(tokenWords(552_400)).toBe("552k")
  expect(tokenWords(1_000_000)).toBe("1M")
  expect(tokenWords(1_250_000)).toBe("1.3M")
})

test("the context tip gives the percent, the compaction point when known, and when it was reported", () => {
  const base = { contextPercent: 55.4, contextSize: 1_000_000, contextCompactAt: 96.7, at: NOW - 5 * MIN }
  const asOf = formatTime(new Date(NOW - 5 * MIN).toISOString(), new Date(NOW))
  expect(contextTip(base, NOW)).toBe(`55% of context · compacts at ~97% · as of ${asOf}`)
  expect(contextTip({ ...base, contextCompactAt: null }, NOW)).toBe(`55% of context · as of ${asOf}`)
  expect(contextTip({ ...base, contextPercent: null }, NOW)).toBeNull()
})

test("with the space's auto handover on the tip names 85%; the lead gets none", () => {
  const base = { contextPercent: 55.4, contextSize: 1_000_000, contextCompactAt: 96.7, at: NOW - 5 * MIN }
  const asOf = formatTime(new Date(NOW - 5 * MIN).toISOString(), new Date(NOW))
  expect(contextTip(base, NOW, "handover")).toBe(`55% of context · hands over at 85% · as of ${asOf}`)
  expect(contextTip(base, NOW, "compact")).toBe(`55% of context · compacts at ~97% · as of ${asOf}`)
  expect(contextTip(base, NOW, "none")).toBeNull()
  expect(contextLimitFor({ deskLead: true }, true)).toBe("none")
  expect(contextLimitFor({ deskLead: true }, false)).toBe("none")
  expect(contextLimitFor({}, true)).toBe("handover")
  expect(contextLimitFor({ deskLead: false }, false)).toBe("compact")
})

test("resets in wording", () => {
  expect(resetsInWords(NOW + 2 * HOUR + 10 * MIN, NOW)).toBe("resets in 2 h 10 min")
  expect(resetsInWords(NOW + 2 * HOUR, NOW)).toBe("resets in 2 h")
  expect(resetsInWords(NOW + 45 * MIN + 30_000, NOW)).toBe("resets in 45 min")
  expect(resetsInWords(NOW + 20_000, NOW)).toBe("resets in under a minute")
  expect(resetsInWords(NOW + 3 * 24 * HOUR + 5 * HOUR, NOW)).toBe("resets in 3 d 5 h")
  expect(resetsInWords(NOW - MIN, NOW)).toBe("reset")
})

test("data older than ten minutes is stale", () => {
  expect(isStale(NOW - 10 * MIN, NOW)).toBe(false)
  expect(isStale(NOW - 10 * MIN - 1, NOW)).toBe(true)
})

test("limit parts show both windows, drop unknown and expired ones, and mark staleness", () => {
  const limits: UsageLimits = {
    fiveHour: { percent: 41.4, resetsAt: NOW + 2 * HOUR + 10 * MIN },
    sevenDay: { percent: 12, resetsAt: NOW + 3 * 24 * HOUR },
    at: NOW - MIN,
    owner: null,
  }
  expect(limitParts(limits, NOW)).toEqual({
    windows: [
      { label: "5 h", name: "5-hour", percent: 41, resets: "resets in 2 h 10 min", left: "2 h 10 min" },
      { label: "week", name: "Weekly", percent: 12, resets: "resets in 3 d", left: "3 d" },
    ],
    stale: null,
  })
  expect(limitParts({ ...limits, sevenDay: null }, NOW)?.windows).toHaveLength(1)
  expect(limitParts({ ...limits, fiveHour: { percent: 50, resetsAt: NOW - 1 } }, NOW)?.windows[0]).toEqual({ label: "5 h", name: "5-hour", percent: 0, resets: "reset", left: "reset" })
  expect(limitParts({ ...limits, at: NOW - 25 * MIN }, NOW)?.stale).toBe("25 min old")
  expect(limitParts(null, NOW)).toBeNull()
  expect(limitParts({ fiveHour: null, sevenDay: null, at: NOW, owner: null }, NOW)).toBeNull()
})

const contextAlert: UsageAlert = { id: "u1", kind: "context", paneId: "w1:p1", workspaceId: "w1", agentName: "api", threshold: 80, at: NOW }
const limitAlert: UsageAlert = { id: "u2", kind: "limit", window: "sevenDay", threshold: 95, at: NOW }

test("alert wording", () => {
  expect(alertText(contextAlert)).toBe("api's context is 80% full")
  expect(alertText(limitAlert)).toBe("Weekly usage limit is 95% used")
  expect(alertText({ ...limitAlert, window: "fiveHour", threshold: 80 })).toBe("5-hour usage limit is 80% used")
  expect(alertText({ ...limitAlert, owner: "Codex" })).toBe("Codex weekly usage limit is 95% used")
  expect(alertText({ ...limitAlert, owner: null })).toBe("Weekly usage limit is 95% used")
})

test("an alert notifies when enabled, once, and only while the Got6 window is not focused", () => {
  const base = { enabled: true, hidden: true, openSpaceId: null, onActivity: false, notified: new Set<string>() }
  expect(shouldNotifyAlert({ ...base, alert: contextAlert })).toBe(true)
  expect(shouldNotifyAlert({ ...base, enabled: false, alert: contextAlert })).toBe(false)
  expect(shouldNotifyAlert({ ...base, notified: new Set(["u1"]), alert: contextAlert })).toBe(false)
  expect(shouldNotifyAlert({ ...base, openSpaceId: "w1", alert: contextAlert })).toBe(true)
  expect(shouldNotifyAlert({ ...base, alert: limitAlert })).toBe(true)
  expect(shouldNotifyAlert({ ...base, hidden: false, alert: contextAlert })).toBe(false)
  expect(shouldNotifyAlert({ ...base, hidden: false, onActivity: false, alert: limitAlert })).toBe(false)
})

type Row = { kind: "day" } | { kind: "message"; at: number }

test("alerts go before the rows that lead into the first later message", () => {
  const rows: Row[] = [{ kind: "day" }, { kind: "message", at: 10 }, { kind: "day" }, { kind: "message", at: 30 }]
  const alerts = [{ ...contextAlert, id: "a", at: 20 }, { ...contextAlert, id: "b", at: 40 }]
  const at = (row: Row): number | null => (row.kind === "message" ? row.at : null)
  expect(interleaveAlerts(rows, alerts, at).map((item) => (item.kind === "alert" ? item.alert.id : item.row.kind))).toEqual([
    "day",
    "message",
    "a",
    "day",
    "message",
    "b",
  ])
  expect(interleaveAlerts(rows, [], at).map((item) => item.kind)).toEqual(["row", "row", "row", "row"])
})

test("Activity is empty only with no items and no alerts", () => {
  expect(activityIsEmpty(0, 0)).toBe(true)
  expect(activityIsEmpty(0, 1)).toBe(false)
  expect(activityIsEmpty(2, 0)).toBe(false)
})
