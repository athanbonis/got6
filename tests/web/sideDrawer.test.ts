import { expect, test } from "vitest"
import { swipedShut } from "../../web/src/sideDrawer.js"

test("a swipe to the left closes a drawer; a tap, a scroll or a swipe to the right does not", () => {
  const from = { x: 200, y: 300 }
  expect(swipedShut(from, { x: 120, y: 310 })).toBe(true)
  expect(swipedShut(from, { x: 198, y: 301 })).toBe(false)
  expect(swipedShut(from, { x: 130, y: 420 })).toBe(false)
  expect(swipedShut(from, { x: 290, y: 300 })).toBe(false)
})
