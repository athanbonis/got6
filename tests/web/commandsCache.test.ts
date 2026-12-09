import { expect, test } from "vitest"
import { COMMANDS_KEEP_MS, commandsFresh, commandsKey } from "../../web/src/commandsCache.js"

test("a different engine or model is a different key, so the list is asked for again", () => {
  const base = commandsKey("w1:p1", "claude", "m1")
  expect(commandsKey("w1:p1", "claude", "m1")).toBe(base)
  expect(commandsKey("w1:p1", "claude", "m2")).not.toBe(base)
  expect(commandsKey("w1:p1", "codex", "m1")).not.toBe(base)
  expect(commandsKey("w1:p2", "claude", "m1")).not.toBe(base)
  expect(commandsKey("w1:p1", "claude", null)).not.toBe(base)
})

test("a kept list is fresh for a minute", () => {
  expect(commandsFresh(1000, 1000 + COMMANDS_KEEP_MS - 1)).toBe(true)
  expect(commandsFresh(1000, 1000 + COMMANDS_KEEP_MS)).toBe(false)
})
