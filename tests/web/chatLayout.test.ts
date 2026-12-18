import { expect, test } from "vitest"
import { caretScrollTop, chatWindowRoom, composerHeight, composerTakesFocus, highlightTail, isAtBottom, isNearBottom, isNearTop, needsMoreToScroll } from "../../web/src/chatLayout.js"

test("older messages load near either end, and on their own when nothing can scroll", () => {
  expect(isNearTop({ scrollTop: 40 })).toBe(true)
  expect(isNearTop({ scrollTop: 400 })).toBe(false)
  expect(isNearBottom({ scrollTop: 500, scrollHeight: 1000, clientHeight: 450 })).toBe(true)
  expect(isNearBottom({ scrollTop: 0, scrollHeight: 1000, clientHeight: 450 })).toBe(false)
  expect(needsMoreToScroll({ scrollHeight: 300, clientHeight: 400 })).toBe(true)
  expect(needsMoreToScroll({ scrollHeight: 900, clientHeight: 400 })).toBe(false)
  // A hidden feed has no size and must not load everything.
  expect(needsMoreToScroll({ scrollHeight: 0, clientHeight: 0 })).toBe(false)
})

test("isAtBottom allows a few pixels of slack", () => {
  expect(isAtBottom({ scrollTop: 600, scrollHeight: 1000, clientHeight: 400 })).toBe(true)
  expect(isAtBottom({ scrollTop: 598, scrollHeight: 1000, clientHeight: 400 })).toBe(true)
  expect(isAtBottom({ scrollTop: 500, scrollHeight: 1000, clientHeight: 400 })).toBe(false)
  expect(isAtBottom({ scrollTop: 0, scrollHeight: 300, clientHeight: 400 })).toBe(true)
})

test("composerHeight follows the text, at least two lines, at most 40% of the window", () => {
  expect(composerHeight({ contentHeight: 20, minHeight: 42, windowHeight: 1000 })).toEqual({ height: 42, scrolls: false })
  expect(composerHeight({ contentHeight: 120, minHeight: 42, windowHeight: 1000 })).toEqual({ height: 120, scrolls: false })
  expect(composerHeight({ contentHeight: 900, minHeight: 42, windowHeight: 1000 })).toEqual({ height: 400, scrolls: true })
  expect(composerHeight({ contentHeight: 50, minHeight: 42, windowHeight: 100 })).toEqual({ height: 42, scrolls: true })
})

test("composerHeight: on a phone layout it stops at a quarter of the window", () => {
  expect(composerHeight({ contentHeight: 600, minHeight: 42, windowHeight: 844, compact: true })).toEqual({ height: 211, scrolls: true })
  expect(composerHeight({ contentHeight: 120, minHeight: 42, windowHeight: 844, compact: true })).toEqual({ height: 120, scrolls: false })
})

test("composerHeight: in a chat window it stops where the conversation would be pushed out", () => {
  // A 503px window: 40% of it, not of the browser.
  expect(composerHeight({ contentHeight: 900, minHeight: 41, windowHeight: 503, room: 1000 })).toEqual({ height: 201, scrolls: true })
  // Something else took room in the window: the box stops early and scrolls.
  const room = chatWindowRoom({ boxHeight: 61, feedHeight: 140 })
  expect(room).toBe(121)
  expect(composerHeight({ contentHeight: 300, minHeight: 41, windowHeight: 503, room })).toEqual({ height: 121, scrolls: true })
  expect(composerHeight({ contentHeight: 100, minHeight: 41, windowHeight: 503, room })).toEqual({ height: 100, scrolls: false })
  // Never below two lines, however little room is left.
  expect(composerHeight({ contentHeight: 300, minHeight: 41, windowHeight: 503, room: chatWindowRoom({ boxHeight: 41, feedHeight: 24 }) })).toEqual({ height: 41, scrolls: true })
})

test("highlightTail: a filler only after a trailing new line", () => {
  expect(highlightTail("first\n")).toBe("​")
  expect(highlightTail("first\nsecond")).toBe("")
  expect(highlightTail("ends with a space ")).toBe("")
  expect(highlightTail("")).toBe("")
})

test("composerTakesFocus: not under a dialog, not when keyboard browsing left focus in the sidebar", () => {
  expect(composerTakesFocus({ dialogOpen: false, keptInSidebar: false })).toBe(true)
  expect(composerTakesFocus({ dialogOpen: true, keptInSidebar: false })).toBe(false)
  expect(composerTakesFocus({ dialogOpen: false, keptInSidebar: true })).toBe(false)
  // Opening a space by touch must not bring up the keyboard.
  expect(composerTakesFocus({ dialogOpen: false, keptInSidebar: false, touch: true })).toBe(false)
})

test("a full box ends on a whole line", () => {
  // 0.4 of 1000 is 400; 22px lines fit 18 times: 396.
  expect(composerHeight({ contentHeight: 900, minHeight: 40, windowHeight: 1000, lineHeight: 22 })).toEqual({ height: 396, scrolls: true })
  // A fractional line height gives a fractional height.
  expect(composerHeight({ contentHeight: 900, minHeight: 40, windowHeight: 1000, lineHeight: 22.5 })).toEqual({ height: 382.5, scrolls: true })
  // Never below the smallest box.
  expect(composerHeight({ contentHeight: 900, minHeight: 40, windowHeight: 1000, room: 50, lineHeight: 30 })).toEqual({ height: 40, scrolls: true })
  // Content that fits, or no line height, is as before.
  expect(composerHeight({ contentHeight: 300, minHeight: 40, windowHeight: 1000, lineHeight: 22 })).toEqual({ height: 300, scrolls: false })
  expect(composerHeight({ contentHeight: 900, minHeight: 40, windowHeight: 1000 })).toEqual({ height: 400, scrolls: true })
})

test("the caret line at the end is scrolled into view", () => {
  const box = { scrollTop: 100, scrollHeight: 600, clientHeight: 396 }
  expect(caretScrollTop({ atEnd: true, scrolls: true, ...box })).toBe(204)
  expect(caretScrollTop({ atEnd: false, scrolls: true, ...box })).toBeNull()
  expect(caretScrollTop({ atEnd: true, scrolls: false, ...box })).toBeNull()
  expect(caretScrollTop({ atEnd: true, scrolls: true, ...box, scrollTop: 203.5 })).toBeNull()
  expect(caretScrollTop({ atEnd: true, scrolls: true, scrollTop: 0, scrollHeight: 100, clientHeight: 200 })).toBeNull()
})
