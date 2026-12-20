import { expect, test } from "vitest"
import { applyEdit } from "../../web/src/composeFormat.js"
import { LIVE_MAX_MS, LIVE_MAX_SAMPLES, LIVE_MS, LIVE_START, liveBegin, liveDue, liveEnd, liveWords, type LiveDeps } from "../../web/src/voiceLive.js"
import { insertTranscript, liveMark } from "../../web/src/voiceInsert.js"
import type { Recorder } from "../../web/src/voiceRecorder.js"

const recorder = (samples: number): Promise<Recorder> =>
  Promise.resolve({ stop: () => Promise.resolve(new Float32Array(samples)), cancel: () => undefined, peek: () => new Float32Array(samples) })

// A model that answers when told to, on a clock the test moves.
function fakeModel(ready = true) {
  let clock = 0
  const answers: ((text: string) => void)[] = []
  const deps: LiveDeps = {
    ready: () => ready,
    now: () => clock,
    transcribe: () => new Promise((resolve) => answers.push(resolve)),
  }
  return { deps, answers, advance: (ms: number) => (clock += ms) }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

test("a pass about once a second, one at a time", () => {
  let pace = LIVE_START
  expect(liveDue(pace, 0)).toBe(true)
  pace = liveBegin(pace, 0)
  expect(liveDue(pace, 5000)).toBe(false)
  pace = liveEnd(pace, 300)
  expect(liveDue(pace, 900)).toBe(false)
  expect(liveDue(pace, LIVE_MS)).toBe(true)
})

test("a slow device spaces the passes out instead of dropping them, and speeds up again", () => {
  let pace = liveEnd(liveBegin(LIVE_START, 0), 2000)
  expect(pace.gapMs).toBe(3000)
  expect(liveDue(pace, 2500)).toBe(false)
  expect(liveDue(pace, 3000)).toBe(true)
  expect(liveEnd(liveBegin(pace, 3000), 10_000).gapMs).toBe(LIVE_MAX_MS)
  expect(liveEnd(liveBegin(pace, 3000), 200).gapMs).toBe(LIVE_MS)
})

test("live words come once speech is heard and the model is loaded, and stop once the recording ends", async () => {
  const model = fakeModel()
  const said: string[] = []
  let recording = true
  const live = liveWords(recorder(16_000), { language: "english", still: () => recording, onText: (text) => said.push(text) }, model.deps)
  live.tick(0, false)
  await flush()
  expect(model.answers).toHaveLength(0)
  live.tick(50, true)
  await flush()
  expect(model.answers).toHaveLength(1)
  // While that pass runs, no second one starts.
  live.tick(2000, true)
  await flush()
  expect(model.answers).toHaveLength(1)
  model.advance(400)
  model.answers[0]!(" fix the ")
  await flush()
  expect(said).toEqual(["fix the"])
  expect(live.took()).toEqual([400])
  live.tick(1100, true)
  await flush()
  recording = false
  model.answers[1]!("fix the test")
  await flush()
  expect(said).toEqual(["fix the"])
})

test("no pass before the model is loaded, with under half a second of audio, or past 30 seconds", async () => {
  for (const [ready, samples] of [
    [false, 16_000],
    [true, 4000],
    [true, LIVE_MAX_SAMPLES + 1],
  ] as const) {
    const model = fakeModel(ready)
    const live = liveWords(recorder(samples), { language: null, still: () => true, onText: () => undefined }, model.deps)
    live.tick(0, true)
    await flush()
    expect(model.answers).toHaveLength(0)
  }
})

test("live words are marked at the caret and never put into what was typed", () => {
  const typed = "Please look at"
  const mark = liveMark(typed, typed.length, "the failing test")
  expect(mark).toEqual({ at: typed.length, text: " the failing test" })
  expect(liveMark("", 0, "hello")).toEqual({ at: 0, text: "hello" })
  expect(liveMark("ends with space ", 16, "hi")).toEqual({ at: 16, text: "hi" })
  // Text after the caret would be covered, so the box does not draw them there.
  expect(liveMark("fix  now", 4, "the test")).toBeNull()
  expect(liveMark(typed, typed.length, null)).toBeNull()
  expect(liveMark(typed, typed.length, "  ")).toBeNull()
})

test("the final pass replaces the live words, with the typed text kept as it was", () => {
  const typed = "Please look at"
  const mark = liveMark(typed, typed.length, "the failing")
  // The final words go in where the live ones were drawn, spaced the same way.
  const edit = insertTranscript(typed, { start: typed.length, end: typed.length }, "the failing test", undefined)
  expect(edit?.start).toBe(mark?.at)
  const after = applyEdit(typed, edit!)
  expect(after).toBe("Please look at the failing test")
  expect(after.startsWith(typed)).toBe(true)
  // Nothing of the live words is left behind.
  expect(after.split("the failing")).toHaveLength(2)
})
