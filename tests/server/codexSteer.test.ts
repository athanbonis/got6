import { expect, test } from "vitest"
import { mayTakeSteer, type SteerFacts } from "../../src/server/engine/codex/codexSteer.js"

const READY: SteerFacts = { ready: true, broken: false, turnId: "turn-1", starting: false, blocked: false, inFlight: false }

test("the first message in line is steered into a running turn whose id is known", () => {
  expect(mayTakeSteer(READY, false)).toBe(true)
})

test("nothing is steered before the turn is known, while turn/start waits, or in a run that cannot go on", () => {
  expect(mayTakeSteer({ ...READY, turnId: null }, false)).toBe(false)
  expect(mayTakeSteer({ ...READY, starting: true }, false)).toBe(false)
  expect(mayTakeSteer({ ...READY, ready: false }, false)).toBe(false)
  expect(mayTakeSteer({ ...READY, broken: true }, false)).toBe(false)
})

test("one steer at a time, and none past a refused one", () => {
  expect(mayTakeSteer({ ...READY, inFlight: true }, false)).toBe(false)
  expect(mayTakeSteer({ ...READY, blocked: true }, false)).toBe(false)
})

test("a slash command is never steered", () => {
  expect(mayTakeSteer(READY, true)).toBe(false)
})
