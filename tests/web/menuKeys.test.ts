import { expect, test } from "vitest"
import { firstFocusIndex, menuKeyIndex } from "../../web/src/menuKeys.js"

test("arrow keys wrap, Home and End jump, other keys do nothing", () => {
  expect(menuKeyIndex("ArrowDown", 0, 3)).toBe(1)
  expect(menuKeyIndex("ArrowDown", 2, 3)).toBe(0)
  expect(menuKeyIndex("ArrowUp", 0, 3)).toBe(2)
  expect(menuKeyIndex("ArrowUp", -1, 3)).toBe(2)
  expect(menuKeyIndex("ArrowDown", -1, 3)).toBe(0)
  expect(menuKeyIndex("Home", 2, 3)).toBe(0)
  expect(menuKeyIndex("End", 0, 3)).toBe(2)
  expect(menuKeyIndex("x", 0, 3)).toBeNull()
  expect(menuKeyIndex("ArrowDown", 0, 0)).toBeNull()
})

test("a destructive item is never focused first", () => {
  expect(firstFocusIndex([{ danger: false }, { danger: true }])).toBe(0)
  expect(firstFocusIndex([{ danger: true }, { danger: false }])).toBe(1)
  expect(firstFocusIndex([{ danger: true }])).toBe(-1)
  expect(firstFocusIndex([])).toBe(-1)
})
