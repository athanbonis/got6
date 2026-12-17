import { expect, test } from "vitest"
import { startDigest, statusMemories } from "../../src/server/lead/statusDigest.js"

test("status memory lasts across requests in one lead session, and starts over in a new one", () => {
  const memoryFor = statusMemories()
  const first = memoryFor("p1", "s1")
  const digest = startDigest(first, false, 1)
  digest.unchanged("agent:a", "line")
  digest.finish()
  expect(memoryFor("p1", "s1")).toBe(first)
  expect(startDigest(memoryFor("p1", "s1"), false, 2).unchanged("agent:a", "line")).toBe(true)
  const handedOver = memoryFor("p1", "s2")
  expect(handedOver).not.toBe(first)
  expect(startDigest(handedOver, false, 3).unchanged("agent:a", "line")).toBe(false)
  expect(memoryFor("p2", "s1")).not.toBe(first)
})

test("no session id means no memory kept", () => {
  const memoryFor = statusMemories()
  expect(memoryFor("p1", null)).not.toBe(memoryFor("p1", null))
})

test("a primed memory goes to the session after the old one, also while its id is not known yet", () => {
  const memoryFor = statusMemories()
  const old = memoryFor("p1", "s1")
  const primed = memoryFor.prime("p1", "s1")
  expect(memoryFor("p1", "s1")).toBe(old)
  expect(memoryFor("p1", null)).toBe(primed)
  expect(memoryFor("p1", "s2")).toBe(primed)
  expect(memoryFor("p1", "s2")).toBe(primed)
  expect(memoryFor("p1", "s3")).not.toBe(primed)
  expect(memoryFor("p2", "s2")).not.toBe(primed)
})
