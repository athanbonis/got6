import { expect, test } from "vitest"
import { createReadGrace } from "../../src/server/core/readGrace.js"

test("shows nothing before any good read", () => {
  const grace = createReadGrace<string>(3)
  expect(grace.record(null)).toBeNull()
})

test("keeps the last good value through failed reads, then drops it", () => {
  const grace = createReadGrace<string>(3)
  grace.record("a")
  expect(grace.record(null)).toBe("a")
  expect(grace.record(null)).toBe("a")
  expect(grace.record(null)).toBeNull()
  expect(grace.record(null)).toBeNull()
})

test("a good read resets the count and replaces the value", () => {
  const grace = createReadGrace<string>(3)
  grace.record("a")
  grace.record(null)
  grace.record(null)
  expect(grace.record("b")).toBe("b")
  expect(grace.record(null)).toBe("b")
  expect(grace.record(null)).toBe("b")
})
