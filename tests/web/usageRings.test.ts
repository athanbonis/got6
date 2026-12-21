import { readFileSync } from "node:fs"
import { expect, test } from "vitest"
import type { AccountUsage } from "../../src/shared/types.js"
import { resetClock, ringDash, ringLabel, ringLevel, shortAccountName, topBarRings } from "../../web/src/usageRings.js"
import { formatClock } from "../../web/src/format.js"

const MIN = 60_000
const HOUR = 60 * MIN
// Tue 1 Dec 2026, 16:50 local time.
const now = new Date(2026, 11, 1, 16, 50).getTime()

const clock = (hour: number): string => formatClock(new Date(2026, 11, 2, hour, 0).toISOString())

test("5-hour colour: amber from 70% with over 1 h left, red from 90% with over 30 min left", () => {
  expect(ringLevel("fiveHour", 69, 3 * HOUR)).toBe("quiet")
  expect(ringLevel("fiveHour", 70, 3 * HOUR)).toBe("amber")
  expect(ringLevel("fiveHour", 76, HOUR)).toBe("quiet")
  expect(ringLevel("fiveHour", 90, 31 * MIN)).toBe("red")
  expect(ringLevel("fiveHour", 93, 30 * MIN)).toBe("quiet")
})

test("weekly colour: amber from 70% with over 24 h left, red from 90% with over 6 h left", () => {
  expect(ringLevel("sevenDay", 75, 25 * HOUR)).toBe("amber")
  expect(ringLevel("sevenDay", 75, 24 * HOUR)).toBe("quiet")
  expect(ringLevel("sevenDay", 95, 7 * HOUR)).toBe("red")
  expect(ringLevel("sevenDay", 95, 6 * HOUR)).toBe("quiet")
})

test("the reset clock is in the device's format, with the day name when not today", () => {
  expect(resetClock(now + 2 * HOUR + 10 * MIN, now)).toBe(clock(19))
  expect(resetClock(new Date(2026, 11, 2, 9, 0).getTime(), now)).toBe(`Wed ${clock(9)}`)
})

test("the 5-hour label is the clock time, then a countdown in the last hour", () => {
  expect(ringLabel("fiveHour", { percent: 20, resetsAt: now + 2 * HOUR + 10 * MIN }, now)).toEqual({ word: "resets", icon: true, time: clock(19) })
  expect(ringLabel("fiveHour", { percent: 20, resetsAt: now + 45 * MIN }, now)).toEqual({ word: "resets in", icon: true, time: "45m" })
  expect(ringLabel("fiveHour", { percent: 20, resetsAt: now + 10_000 }, now)?.time).toBe("1m")
  expect(ringLabel("fiveHour", { percent: 20, resetsAt: now - 1 }, now)).toBeNull()
})

test("the weekly label shows only within 24 h of its reset or when amber or red", () => {
  expect(ringLabel("sevenDay", { percent: 40, resetsAt: now + 3 * 24 * HOUR }, now)).toBeNull()
  expect(ringLabel("sevenDay", { percent: 81, resetsAt: new Date(2026, 11, 2, 9, 0).getTime() }, now)).toEqual({ word: "week", icon: false, time: `Wed ${clock(9)}` })
  expect(ringLabel("sevenDay", { percent: 75, resetsAt: new Date(2026, 11, 4, 9, 0).getTime() }, now)).toEqual({ word: "week", icon: false, time: `Fri ${clock(9)}` })
})

test("an account's short name: as given when short, else initials", () => {
  expect(shortAccountName(null)).toBeNull()
  expect(shortAccountName("work")).toBe("work")
  expect(shortAccountName("Jane Doe Smith")).toBe("JDS")
  expect(shortAccountName("j.doe@example.com")).toBe("JD")
  expect(shortAccountName("ana@example.com")).toBe("AN")
  expect(shortAccountName("Christopher")).toBe("CH")
})

test("an added account shows its own name, not the initials of kind and name; long names are cut", () => {
  expect(shortAccountName("Claude - Other")).toBe("Other")
  expect(shortAccountName("Claude - Work account")).toBe("Work account")
  expect(shortAccountName("Claude - A very long account")).toBe("A very long…")
  expect(shortAccountName("Claude")).toBe("Claude")
})

test("two kinds with the same account name show the kind too", () => {
  const { groups } = topBarRings([account("Claude", 10), account("Claude - Work", 10), account("Codex - Work", 10)], now)
  expect(groups.map((g) => g.name)).toEqual(["Claude", "Claude · Work", "Codex · Work"])
})

function account(owner: string | null, fivePercent: number): AccountUsage {
  return { fiveHour: { percent: fivePercent, resetsAt: now + 2 * HOUR + 10 * MIN }, sevenDay: { percent: 40, resetsAt: now + 3 * 24 * HOUR }, at: now, owner, problem: null }
}

test("one account: no name, wide labels, exact figures on hover", () => {
  const { compact, groups } = topBarRings([account("Claude", 93)], now)
  expect(compact).toBe(false)
  expect(groups[0].name).toBeNull()
  const [five, week] = groups[0].rings
  expect(five).toMatchObject({ key: "fiveHour", percent: 93, level: "red", label: { time: clock(19) } })
  expect(five.title).toBe(`Claude · 5-hour 93% used · resets ${clock(19)}, in 2 h 10 min`)
  expect(five.valueText).toBe(`93% used, resets ${clock(19)}, in 2 h 10 min`)
  expect(week.label).toBeNull()
})

test("two or more accounts: compact, each with a short name", () => {
  const { compact, groups } = topBarRings([account("work", 10), account("Ana Maria Pop", 10), account(null, 10)], now)
  expect(compact).toBe(true)
  expect(groups.map((group) => group.name)).toEqual(["work", "AMP", null])
  expect(topBarRings([account("work", 10), account("home", 10)], now).compact).toBe(true)
})

test("a window past its reset shows an empty bare ring", () => {
  const { groups } = topBarRings([{ ...account(null, 80), fiveHour: { percent: 80, resetsAt: now - MIN } }], now)
  expect(groups[0].rings[0]).toMatchObject({ percent: 0, level: "quiet", label: null, title: "5-hour 0% used · reset" })
})

test("the top bar shows a ring's label only when its limit is close", () => {
  const [calm] = topBarRings([account(null, 30)], now).groups[0].rings
  expect(calm).toMatchObject({ level: "quiet", label: null, title: `5-hour 30% used · resets ${clock(19)}, in 2 h 10 min` })
  const [close] = topBarRings([account(null, 75)], now).groups[0].rings
  expect(close).toMatchObject({ level: "amber", label: { word: "resets", time: clock(19) } })
})

test("side by side, the week shows no time; one account keeps it", () => {
  const warm = (owner: string, week: number, weekLeft: number): AccountUsage => ({ ...account(owner, 10), sevenDay: { percent: week, resetsAt: now + weekLeft } })
  const weekOf = (accounts: AccountUsage[]) => topBarRings(accounts, now).groups[0].rings[1]
  expect(weekOf([warm("a", 80, 48 * HOUR), warm("b", 10, 12 * HOUR)]).label).toBeNull()
  expect(weekOf([warm("a", 95, 48 * HOUR), warm("b", 10, 12 * HOUR)])).toMatchObject({ label: null, level: "red" })
  expect(weekOf([warm("a", 80, 48 * HOUR)]).label?.word).toBe("week")
})

test("the drawn arc is the used share of the circle; out of range or unknown values are clamped", () => {
  const { dash, gap } = ringDash(0.25, 8)
  expect(dash + gap).toBeCloseTo(2 * Math.PI * 8)
  expect(dash).toBeCloseTo(Math.PI * 4)
  expect(ringDash(-1, 8).dash).toBe(0)
  expect(ringDash(2, 8).dash).toBeCloseTo(2 * Math.PI * 8)
  expect(ringDash(Number.NaN, 8).dash).toBe(0)
})

test("desktop only: the rings show on wide windows, right before the profile", () => {
  const app = readFileSync("web/src/App.tsx", "utf8").replace(/\r\n/g, "\n")
  expect(app).toMatch(/\{wide && <TopBarUsage [^\n]+\n\s*<div className="topbar-profile">/)
  expect(app.match(/<TopBarUsage /g)).toHaveLength(1)
})
