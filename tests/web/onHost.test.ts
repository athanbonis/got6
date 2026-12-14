import { expect, test } from "vitest"
import { isOnHost, onHostFrom, setOnHost } from "../../web/src/onHost.js"

test("a page is on the PC unless the server says otherwise", () => {
  expect(onHostFrom({})).toBe(true)
  expect(onHostFrom({ onHost: true })).toBe(true)
  expect(onHostFrom({ onHost: false })).toBe(false)
  expect(isOnHost()).toBe(true)
  setOnHost(false)
  expect(isOnHost()).toBe(false)
  setOnHost(true)
})
