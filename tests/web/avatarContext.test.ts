import { expect, test } from "vitest"
import type { AgentUsage } from "../../src/shared/types.js"
import { avatarContextTip } from "../../web/src/avatarContext.js"
import { formatTime } from "../../web/src/format.js"

const AT = Date.UTC(2026, 10, 26, 12, 0, 0)

function usage(percent: number | null, rest: Partial<AgentUsage> = {}): AgentUsage {
  return { contextPercent: percent, contextSize: null, contextCompactAt: null, at: AT, ...rest }
}

test("no usage or no percent says it is not reported yet", () => {
  expect(avatarContextTip(null)).toEqual({ known: false, text: "Context: not reported yet" })
  expect(avatarContextTip(usage(null, { contextSize: 200_000 }))).toEqual({ known: false, text: "Context: not reported yet" })
})

test("a known percent gives the context bar's label, tip, level and width", () => {
  const tip = avatarContextTip(usage(61.6, { contextSize: 1_000_000, contextCompactAt: 96.7 }), AT)
  expect(tip).toMatchObject({ known: true, text: "Context 62%", width: 61.6, level: "quiet" })
  expect(tip.known && tip.tip).toBe(`62% of context · compacts at ~97% · as of ${formatTime(new Date(AT).toISOString(), new Date(AT))}`)
  expect(avatarContextTip(usage(75))).toMatchObject({ level: "amber", width: 75 })
  expect(avatarContextTip(usage(95))).toMatchObject({ level: "red" })
})

test("the lead's card keeps its percent but has no hover text; a handover space names 85%", () => {
  expect(avatarContextTip(usage(40), AT, "none")).toMatchObject({ known: true, text: "Context 40%", tip: null })
  const tip = avatarContextTip(usage(40, { contextCompactAt: 97 }), AT, "handover")
  expect(tip.known && tip.tip).toContain("hands over at 85%")
})

test("the bar width stays between 0 and 100", () => {
  expect(avatarContextTip(usage(130))).toMatchObject({ width: 100, text: "Context 130%" })
  expect(avatarContextTip(usage(-5))).toMatchObject({ width: 0 })
})
