import { expect, test } from "vitest"
import { LONG_PRESS_MS, LONG_PRESS_SLOP_PX, OWN_PRESS_SELECTOR, pressMoved, startsLongPress } from "../../web/src/longPress.js"

test("only a finger starts a long-press: a mouse or pen keeps hover and right-click", () => {
  expect(startsLongPress("touch", 0, false)).toBe(true)
  expect(startsLongPress("mouse", 0, false)).toBe(false)
  expect(startsLongPress("pen", 0, false)).toBe(false)
})

test("links, buttons, chips and fields keep their own long-press", () => {
  expect(startsLongPress("touch", 0, true)).toBe(false)
  for (const own of ["a", "button", "textarea", ".path-link", ".paste-chip"]) expect(OWN_PRESS_SELECTOR).toContain(own)
})

test("a finger's wobble still counts as a press; a scroll does not", () => {
  const from = { x: 100, y: 200 }
  expect(pressMoved(from, 100 + LONG_PRESS_SLOP_PX, 200)).toBe(false)
  expect(pressMoved(from, 104, 206)).toBe(false)
  expect(pressMoved(from, 100, 200 + LONG_PRESS_SLOP_PX + 1)).toBe(true)
})

test("the hold is about half a second, like a messenger", () => {
  expect(LONG_PRESS_MS).toBeGreaterThanOrEqual(400)
  expect(LONG_PRESS_MS).toBeLessThanOrEqual(550)
})
