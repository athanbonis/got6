import { expect, test } from "vitest"
import { leftoverReport, namePrefix } from "../tempGuard.js"

test("a leftover's prefix drops mkdtemp's six characters or a trailing number", () => {
  expect(namePrefix("got6-lead-desk-AbC12z")).toBe("got6-lead-desk-")
  expect(namePrefix("got6-out-4242.md")).toBe("got6-out-4242.md")
  expect(namePrefix("got6-x-123")).toBe("got6-x")
})

test("leftovers are counted by prefix and name the files that use it", () => {
  const sources = new Map([
    ["tests/server/a.test.ts", 'await makeTempDir("got6-lead-desk-")'],
    ["tests/server/b.test.ts", 'await makeTempDir("got6-talk-")'],
  ])
  expect(leftoverReport(["got6-lead-desk-AAAAAA", "got6-lead-desk-BBBBBB", "zz-CCCCCC"], sources)).toBe("- got6-lead-desk-* (2): tests/server/a.test.ts\n- zz-* (1)")
})
