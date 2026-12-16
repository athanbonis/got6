import { expect, test } from "vitest"
import { layoutMode } from "../../web/src/layout.js"
import { aboveKeyboard, PHONE_QUERY } from "../../web/src/phoneScreen.js"
import { centredScroll, scrollEdges } from "../../web/src/scrollEdges.js"

const page = { pageHeight: 844, height: 844, offsetTop: 0, scale: 1 }

test("the app moves above the on-screen keyboard", () => {
  expect(aboveKeyboard(page)).toBeNull()
  expect(aboveKeyboard({ ...page, height: 508.4, offsetTop: 12.2 })).toEqual({ height: 508, top: 12 })
})

test("the address bar and a two-finger zoom are not a keyboard", () => {
  expect(aboveKeyboard({ ...page, height: 760 })).toBeNull()
  expect(aboveKeyboard({ ...page, height: 422, scale: 2 })).toBeNull()
})

test("phone width is the compact layout's", () => {
  const max = Number(/(\d+)px/.exec(PHONE_QUERY)?.[1])
  expect(layoutMode(max)).toBe("compact")
  expect(layoutMode(max + 1)).not.toBe("compact")
})

test("a strip says which sides hide more", () => {
  expect(scrollEdges({ start: 0, size: 300, full: 300 })).toEqual({ before: false, after: false })
  expect(scrollEdges({ start: 0, size: 300, full: 500 })).toEqual({ before: false, after: true })
  expect(scrollEdges({ start: 100, size: 300, full: 500 })).toEqual({ before: true, after: true })
  expect(scrollEdges({ start: 199, size: 300, full: 500 })).toEqual({ before: true, after: false })
})

test("the open tab lands in the middle, never before the start", () => {
  expect(centredScroll({ start: 400, size: 100 }, { size: 300 })).toBe(300)
  expect(centredScroll({ start: 10, size: 100 }, { size: 300 })).toBe(0)
})
