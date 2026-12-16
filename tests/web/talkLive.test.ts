import { expect, test } from "vitest"
import { bargeStep, BARGE_START, type BargeState } from "../../web/src/bargeIn.js"
import { downsample, joinChunks } from "../../web/src/pcm.js"
import { talkStep, type TalkPhase } from "../../web/src/talkLoop.js"
import { overlayView } from "../../web/src/talkOverlayView.js"

test("mic samples are joined in order and brought down to 16 kHz", () => {
  expect(Array.from(joinChunks([new Float32Array([1, 2]), new Float32Array([3])]))).toEqual([1, 2, 3])
  const down = downsample(new Float32Array([1, 1, 1, 3, 3, 3]), 48_000)
  expect(Array.from(down)).toEqual([1, 3])
  expect(downsample(new Float32Array([0.5]), 16_000)).toEqual(new Float32Array([0.5]))
})

const feed = (levels: number[]): boolean => {
  let state: BargeState = BARGE_START
  let at = 0
  for (const rms of levels) {
    const step = bargeStep(state, rms, at)
    state = step.state
    at += 50
    if (step.interrupt) return true
  }
  return false
}

test("talking over the voice interrupts it; a click or the voice's own echo does not", () => {
  const echo = Array(40).fill(0.02)
  expect(feed(echo)).toBe(false)
  // A loud voice on the mic is learned first, so the same level later is not the owner.
  expect(feed([...Array(20).fill(0.12), ...Array(20).fill(0.12)])).toBe(false)
  expect(feed([...Array(20).fill(0.12), ...Array(10).fill(0.6)])).toBe(true)
  expect(feed([...echo, 0.3, 0.3, ...echo])).toBe(false)
  expect(feed([...echo, ...Array(10).fill(0.3)])).toBe(true)
})

test("an interrupt while speaking stops the voice and listens; elsewhere it does nothing", () => {
  const at = (phase: TalkPhase) => ({ phase, turn: 1 })
  expect(talkStep(at("speaking"), { kind: "interrupt" })).toEqual({ state: at("listening"), actions: [{ kind: "quiet" }, { kind: "listen" }] })
  for (const phase of ["off", "listening", "transcribing", "sending", "waiting"] as TalkPhase[]) {
    expect(talkStep(at(phase), { kind: "interrupt" })).toEqual({ state: at(phase), actions: [] })
  }
})

test("while listening the overlay shows the words heard so far", () => {
  expect(overlayView("listening", null, null, "fix the")).toMatchObject({ text: "fix the", who: "you", hint: "Pause to send." })
})
