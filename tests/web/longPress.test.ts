import { expect, test } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import { LONG_PRESS_MS, LONG_PRESS_SLOP_PX, OWN_PRESS_SELECTOR, PRESSING_ATTRIBUTE, pressMoved, startsLongPress } from "../../web/src/longPress.js"

const read = (file: string): string => readFileSync(path.resolve("web/src", file), "utf8")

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

test("while a finger is down the phone's selection and callout are off; lifted, the text is selectable again", () => {
  expect(PRESSING_ATTRIBUTE).toBe("data-long-press")
  const css = read("bottomSheet.css")
  expect(css).toMatch(/\.msg\[data-long-press\],\s*\.msg\[data-long-press\] \* \{\s*-webkit-user-select: none;\s*user-select: none;\s*-webkit-touch-callout: none;/)
  // No message text is unselectable for good on a phone any more.
  expect(css).not.toMatch(/\.msg \.msg-bubble,\s*\.msg\.wide > \.msg-main \{\s*-webkit-user-select: none/)
  const hook = read("useLongPress.ts")
  expect(hook).toContain("setAttribute(PRESSING_ATTRIBUTE")
  expect(hook).toContain('addEventListener("selectstart", noSelection, true)')
  expect(hook).toContain('removeEventListener("selectstart", noSelection, true)')
  expect(hook).toMatch(/onPointerUp: release,\s*onPointerCancel: release,/)
})

test("after Select text the long-press steps aside until the selection leaves the message", () => {
  const item = read("MessageItem.tsx")
  expect(item).toContain("useLongPress(noHover && pend === undefined && !selecting,")
  expect(item).toContain("if (!selectionInside(window.getSelection(), ref.current)) setSelecting(false)")
})
