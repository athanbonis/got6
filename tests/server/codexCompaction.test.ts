import { expect, test } from "vitest"
import { codexCompactAt, compactLimitOf, isCompactionItem } from "../../src/server/engine/codex/codexCompaction.js"
import { mayTakeOwnSteer, type SteerFacts } from "../../src/server/engine/codex/codexSteer.js"

test("Codex compacts at 90% of its window when the owner set no limit", () => {
  expect(codexCompactAt(null, 272_000)).toBe(244_800)
})

test("the owner's limit counts, but never above 90% of the window", () => {
  expect(codexCompactAt(150_000, 272_000)).toBe(150_000)
  expect(codexCompactAt(500_000, 272_000)).toBe(244_800)
})

test("the limit is read from config/read; anything else is not a limit", () => {
  expect(compactLimitOf({ model_auto_compact_token_limit: 120_000 })).toBe(120_000)
  expect(compactLimitOf({ model_auto_compact_token_limit: 0 })).toBeNull()
  expect(compactLimitOf({ model_auto_compact_token_limit: "x" })).toBeNull()
  expect(compactLimitOf({})).toBeNull()
  expect(compactLimitOf(null)).toBeNull()
})

test("only a contextCompaction item is a compaction", () => {
  expect(isCompactionItem({ type: "contextCompaction", id: "c1" })).toBe(true)
  expect(isCompactionItem({ type: "commandExecution" })).toBe(false)
})

const READY: SteerFacts = { ready: true, broken: false, turnId: "turn-1", starting: false, blocked: false, inFlight: false }

test("Got6's own steer goes only when no message of the owner waits", () => {
  expect(mayTakeOwnSteer(READY, 0)).toBe(true)
  expect(mayTakeOwnSteer(READY, 1)).toBe(false)
  expect(mayTakeOwnSteer({ ...READY, blocked: true }, 0)).toBe(false)
  expect(mayTakeOwnSteer({ ...READY, inFlight: true }, 0)).toBe(false)
  expect(mayTakeOwnSteer({ ...READY, turnId: null }, 0)).toBe(false)
})
