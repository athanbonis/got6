import { expect, test } from "vitest"
import type { UsageLimits } from "../../src/shared/types.js"
import { accountBars, accountsLabel, fillFraction, usageBars } from "../../web/src/usageBars.js"

const MIN = 60_000
const HOUR = 60 * MIN
const now = Date.UTC(2026, 0, 1, 12)

function limits(extra: Partial<UsageLimits> = {}): UsageLimits {
  return { fiveHour: { percent: 41.4, resetsAt: now + 2 * HOUR + 10 * MIN }, sevenDay: { percent: 93, resetsAt: now + 72 * HOUR }, at: now, owner: null, ...extra }
}

test("fill is the used share, kept between 0 and 1", () => {
  expect(fillFraction(41)).toBe(0.41)
  expect(fillFraction(0)).toBe(0)
  expect(fillFraction(130)).toBe(1)
  expect(fillFraction(-5)).toBe(0)
  expect(fillFraction(Number.NaN)).toBe(0)
})

test("one bar per current window, with fill, level, short reset time and spoken value", () => {
  expect(usageBars(limits(), now)).toEqual({
    bars: [
      { label: "5 h", name: "5-hour", meterLabel: "5-hour usage", percent: 41, fill: 0.41, level: "quiet", left: "2 h 10 min", valueText: "41% used, resets in 2 h 10 min" },
      { label: "week", name: "Weekly", meterLabel: "Weekly usage", percent: 93, fill: 0.93, level: "red", left: "3 d", valueText: "93% used, resets in 3 d" },
    ],
    stale: null,
    owner: null,
    heading: "Usage",
    label: "Usage 5-hour 41%, Weekly 93%",
  })
})

test("the colour turns amber from 70% and red from 90%", () => {
  const level = (percent: number) => usageBars(limits({ fiveHour: { percent, resetsAt: now + HOUR } }), now)?.bars[0].level
  expect(level(69)).toBe("quiet")
  expect(level(70)).toBe("amber")
  expect(level(90)).toBe("red")
})

test("hidden when nothing current is known", () => {
  expect(usageBars(null, now)).toBeNull()
  expect(usageBars(limits({ fiveHour: null, sevenDay: null }), now)).toBeNull()
})

test("an old report is marked stale and says how old", () => {
  const old = usageBars(limits({ at: now - HOUR }), now)
  expect(old?.stale).toBe("1 h old")
  expect(old?.label).toBe("Usage 5-hour 41%, Weekly 93%, 1 h old")
})

test("a window that has already reset shows empty, as a fresh window", () => {
  const bar = usageBars(limits({ fiveHour: { percent: 90, resetsAt: now - 1 } }), now)?.bars[0]
  expect(bar).toMatchObject({ label: "5 h", percent: 0, fill: 0, level: "quiet", left: "reset", valueText: "0% used, reset" })
})

test("a reset under a minute away reads short", () => {
  expect(usageBars(limits({ fiveHour: { percent: 10, resetsAt: now + 30_000 } }), now)?.bars[0].left).toBe("under 1 min")
})

test("a known owner names the usage, the meters and the summary", () => {
  const usage = usageBars(limits({ owner: "Claude" }), now)
  expect(usage?.owner).toBe("Claude")
  expect(usage?.heading).toBe("Claude usage")
  expect(usage?.bars.map((bar) => bar.meterLabel)).toEqual(["Claude 5-hour usage", "Claude Weekly usage"])
  expect(usage?.label).toBe("Claude usage 5-hour 41%, Weekly 93%")
})

test("one group per account; a single account reads as before", () => {
  const claude = { ...limits({ owner: "Claude" }), problem: null }
  const one = accountBars([claude], now)
  expect(one.map((group) => group.label)).toEqual([usageBars(claude, now)?.label])
  expect(accountsLabel(one)).toBe("Claude usage 5-hour 41%, Weekly 93%")
  const two = accountBars([claude, { ...limits({ owner: "Other", fiveHour: null }), problem: null }], now)
  expect(two.map((group) => group.key)).toEqual(["Claude", "Other"])
  expect(accountsLabel(two)).toBe("Claude usage 5-hour 41%, Weekly 93%; Other usage Weekly 93%")
})

test("an account whose login needs signing in says so, with or without known windows", () => {
  const signedOut = { fiveHour: null, sevenDay: null, at: now, owner: "Claude", problem: "Sign in again in Claude Code" }
  const [group] = accountBars([signedOut], now)
  expect(group).toMatchObject({ usage: null, problem: "Sign in again in Claude Code", label: "Claude usage: Sign in again in Claude Code" })
  const [withBars] = accountBars([{ ...limits({ owner: "Claude" }), problem: "Sign in again in Claude Code" }], now)
  expect(withBars.label).toBe("Claude usage 5-hour 41%, Weekly 93%. Sign in again in Claude Code")
})

test("accounts with nothing to show are left out", () => {
  expect(accountBars([{ fiveHour: null, sevenDay: null, at: now, owner: "Claude", problem: null }], now)).toEqual([])
  expect(accountsLabel([])).toBeNull()
})
