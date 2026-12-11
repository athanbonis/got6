import { expect, test } from "vitest"
import { parseWakeFile } from "../../src/server/lead/leadWakeStore.js"

test("reads a saved state, and nothing from a bad file", () => {
  const state = { since: "2026-11-30T10:00:00Z", seen: ["a"], names: ["alpha"], notices: [], sent: [1] }
  expect(parseWakeFile(JSON.stringify(state))).toEqual(state)
  expect(parseWakeFile("{bad")).toBeNull()
  expect(parseWakeFile(null)).toBeNull()
  expect(parseWakeFile(JSON.stringify({ names: ["x"] }))).toBeNull()
})
