import { expect, test } from "vitest"
import { isTabbable, TABBABLE_SELECTOR, trapTabIndex, type TabRelation } from "../../web/src/focusTrap.js"

const on = (index: number, count: number): TabRelation[] => Array.from({ length: count }, (_, at) => (at < index ? "before" : at === index ? "focused" : "after"))

test("trapTabIndex: Tab wraps from the last to the first, Shift+Tab from the first to the last", () => {
  expect(trapTabIndex(on(2, 3), false)).toBe(0)
  expect(trapTabIndex(on(0, 3), true)).toBe(2)
})

test("trapTabIndex: in the middle the browser moves focus as usual", () => {
  expect(trapTabIndex(on(1, 3), false)).toBeNull()
  expect(trapTabIndex(on(1, 3), true)).toBeNull()
  expect(trapTabIndex(on(0, 3), false)).toBeNull()
  expect(trapTabIndex(on(2, 3), true)).toBeNull()
})

test("trapTabIndex: focus outside comes back to the first, or the last with Shift", () => {
  const outside: TabRelation[] = ["after", "after", "after"]
  expect(trapTabIndex(outside, false)).toBe(0)
  expect(trapTabIndex(outside, true)).toBe(2)
})

test("trapTabIndex: from a box Tab cannot reach, it steps to the neighbour, wrapping at the ends", () => {
  const middle: TabRelation[] = ["before", "after", "after"]
  expect(trapTabIndex(middle, false)).toBe(1)
  expect(trapTabIndex(middle, true)).toBe(0)
  expect(trapTabIndex(["before", "before"], false)).toBe(0)
  expect(trapTabIndex(["after", "after"], true)).toBe(1)
})

test("trapTabIndex: a single control keeps focus; with none the dialog itself holds it", () => {
  expect(trapTabIndex(["focused"], false)).toBe(0)
  expect(trapTabIndex(["focused"], true)).toBe(0)
  expect(trapTabIndex([], false)).toBe("dialog")
})

test("isTabbable: skips hidden controls, roving cells and unchecked radios of a checked group", () => {
  expect(isTabbable({ tabIndex: 0, visible: true, skippedRadio: false })).toBe(true)
  expect(isTabbable({ tabIndex: -1, visible: true, skippedRadio: false })).toBe(false)
  expect(isTabbable({ tabIndex: 0, visible: false, skippedRadio: false })).toBe(false)
  expect(isTabbable({ tabIndex: 0, visible: true, skippedRadio: true })).toBe(false)
})

test("the line of a folded part counts as a stop, so Tab never sticks on it", () => {
  expect(TABBABLE_SELECTOR.split(", ")).toContain("details > summary:first-of-type")
})
