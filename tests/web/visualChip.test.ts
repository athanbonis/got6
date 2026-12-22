import { expect, test } from "vitest"
import { heldReason, keepPolling, visualChipOf, visualViewFrom } from "../../web/src/visualChip.js"

const view = (over: Record<string, unknown> = {}) => ({ status: "held", errors: 3, warnings: 0, issues: ["contrast: x", "overlap: y"], readMinutes: 0.6, fixing: true, ...over })

test("a held page says why in plain words and whether the agent is fixing it", () => {
  expect(visualChipOf(visualViewFrom(view()))).toEqual({ kind: "held", line: "Held: text too faint to read, text overlaps · being fixed", detail: "contrast: x\noverlap: y" })
  expect(visualChipOf(visualViewFrom(view({ errors: 1, fixing: false, issues: [] })))).toMatchObject({ kind: "held", line: "Held: 1 issue" })
})

test("the reason names the view when only one view has the problem, and shows at most two kinds", () => {
  expect(heldReason(["overlap: phone: a overlaps a @a"], 1)).toBe("text overlaps on a phone")
  expect(heldReason(["h-overflow: desktop: content 1400px wide in 1280px"], 1)).toBe("wider than the screen on desktop")
  expect(heldReason(["tap-target: desktop: 8x8px \"x\" (min 44) @a", "tap-target: phone: 8x8px \"x\" (min 44) @a"], 2)).toBe("buttons too small to tap")
  expect(heldReason(["contrast: 1.2:1", "overlap: a", "h-overflow: wide", "odd-thing: z"], 4)).toBe("text too faint to read, text overlaps")
  expect(heldReason(["odd-thing: z"], 1)).toBe("odd thing")
  expect(heldReason(["overlap: phone: a", "h-overflow: phone: wide"], 2)).toBe("text overlaps, wider than the screen on a phone")
  expect(heldReason(["overlap: phone: a", "h-overflow: desktop: wide"], 2)).toBe("text overlaps on a phone, wider than the screen on desktop")
})

test("a page that passed gets a small badge with its reading time", () => {
  expect(visualChipOf(visualViewFrom(view({ status: "passed", errors: 0, readMinutes: 0.6 })))).toEqual({ kind: "badge", line: "Checked · 0.6 min read" })
  expect(visualChipOf(visualViewFrom(view({ status: "not_checked" })))).toEqual({ kind: "badge", line: "Not checked" })
})

test("an unknown page, or an answer that can't be read, shows nothing extra", () => {
  expect(visualChipOf(visualViewFrom(view({ status: "none" })))).toEqual({ kind: "none" })
  expect(visualChipOf(null)).toEqual({ kind: "none" })
  expect(visualViewFrom({ status: "weird" })).toBeNull()
})

test("the page is looked at again only while the agent is fixing", () => {
  expect(keepPolling(visualViewFrom(view()))).toBe(true)
  expect(keepPolling(visualViewFrom(view({ fixing: false })))).toBe(false)
  expect(keepPolling(visualViewFrom(view({ status: "passed", fixing: false })))).toBe(false)
  expect(keepPolling(null)).toBe(false)
})

test("a page being checked again shows as held and is polled", () => {
  expect(visualChipOf(visualViewFrom(view({ status: "checking", fixing: false })))).toMatchObject({ kind: "held", line: "Checking again…" })
  expect(keepPolling(visualViewFrom(view({ status: "checking", fixing: false })))).toBe(true)
})
