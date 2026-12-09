import { expect, test } from "vitest"
import { HOLD_MS, IDLE_PRESS, pressStep, type PressState } from "../../web/src/voicePress.js"

function run(steps: readonly ["down" | "up" | "cancel", number][]) {
  let state: PressState = IDLE_PRESS
  const actions: string[] = []
  for (const [event, at] of steps) {
    const step = pressStep(state, event, at)
    state = step.state
    actions.push(step.action)
  }
  return { state, actions }
}

test("a long hold records and stops on release", () => {
  expect(run([["down", 0], ["up", HOLD_MS + 100]]).actions).toEqual(["start", "stop"])
})

test("a short click starts, the next click stops", () => {
  const { actions, state } = run([["down", 0], ["up", 80], ["down", 5000], ["up", 5060]])
  expect(actions).toEqual(["start", "none", "stop", "none"])
  expect(state).toEqual(IDLE_PRESS)
})

test("a click that recorded stays on until clicked again", () => {
  const { state } = run([["down", 0], ["up", 80]])
  expect(state.phase).toBe("latched")
})

test("up without a down and a second down while held do nothing", () => {
  expect(run([["up", 0]]).actions).toEqual(["none"])
  expect(run([["down", 0], ["down", 10]]).actions).toEqual(["start", "none"])
})

test("cancel stops a recording and goes idle; idle cancel does nothing", () => {
  expect(run([["down", 0], ["cancel", 50]]).actions).toEqual(["start", "stop"])
  expect(run([["down", 0], ["up", 50], ["cancel", 60]]).actions).toEqual(["start", "none", "stop"])
  expect(run([["cancel", 0]]).actions).toEqual(["none"])
})
