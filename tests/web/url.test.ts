import { expect, test } from "vitest"
import { withoutKey } from "../../web/src/url.js"

test("withoutKey drops the key and keeps path, other params and hash", () => {
  expect(withoutKey("http://127.0.0.1:4517/?key=abc#/space/w1")).toBe("/#/space/w1")
  expect(withoutKey("http://127.0.0.1:4517/?a=1&key=abc&b=2")).toBe("/?a=1&b=2")
  expect(withoutKey("http://127.0.0.1:4517/?key=abc")).toBe("/")
})

test("withoutKey returns null when there is no key", () => {
  expect(withoutKey("http://127.0.0.1:4517/#/activity")).toBeNull()
})
