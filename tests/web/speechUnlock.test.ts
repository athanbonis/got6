import { expect, test, vi } from "vitest"
import { START_WAIT_MS, speakWatched, unlockInTap, type UtteranceLike } from "../../web/src/speechUnlock.js"

function fakeSynth() {
  const spoken: unknown[] = []
  return { spoken, speaking: false, pending: false, speak: (utterance: never) => void spoken.push(utterance) }
}

type Fake = UtteranceLike & { text: string }
function utterance(text: string): Fake {
  return { text, onstart: null, onend: null, onerror: null }
}
const fire = (handler: Fake["onstart"]): void => void (handler as (() => void) | null)?.()

test("unlockInTap speaks an empty utterance and resumes Web Audio right away, before any await", () => {
  const synth = fakeSynth()
  const resume = vi.fn(() => Promise.resolve())
  unlockInTap({ synth, makeUtterance: utterance, audio: () => ({ resume }) })
  // Synchronous: both happened before unlockInTap returned.
  expect(synth.spoken).toEqual([expect.objectContaining({ text: "" })])
  expect(resume).toHaveBeenCalledOnce()
})

test("unlockInTap does nothing without speech or audio, and never throws", () => {
  expect(() => unlockInTap({ synth: null, makeUtterance: null, audio: null })).not.toThrow()
  const broken = { speaking: false, pending: false, speak: () => { throw new Error("no") } }
  expect(() => unlockInTap({ synth: broken, makeUtterance: utterance, audio: () => { throw new Error("no") } })).not.toThrow()
})

test("speakWatched resolves said when the utterance ends", async () => {
  const synth = fakeSynth()
  const said = utterance("Hi.")
  const onStart = vi.fn()
  const done = speakWatched(synth, said, onStart, () => undefined)
  fire(said.onstart)
  fire(said.onend)
  await expect(done).resolves.toBe("said")
  expect(onStart).toHaveBeenCalledOnce()
})

test("speakWatched resolves dropped when iOS drops the utterance without any event", async () => {
  const synth = fakeSynth()
  const timers: { run: () => void; ms: number }[] = []
  const done = speakWatched(synth, utterance("Hi."), () => undefined, (run, ms) => void timers.push({ run, ms }))
  expect(timers[0].ms).toBe(START_WAIT_MS)
  timers[0].run()
  await expect(done).resolves.toBe("dropped")
})

test("speakWatched keeps waiting while the browser is still speaking or holds the utterance", async () => {
  const synth = fakeSynth()
  const timers: (() => void)[] = []
  const said = utterance("Hi.")
  const done = speakWatched(synth, said, () => undefined, (run) => void timers.push(run))
  synth.pending = true
  timers[0]()
  expect(timers).toHaveLength(2)
  fire(said.onstart)
  fire(said.onend)
  timers[1]()
  await expect(done).resolves.toBe("said")
})

test("speakWatched: an error before start is a drop, after start the sentence counts as said", async () => {
  const early = utterance("Hi.")
  const first = speakWatched(fakeSynth(), early, () => undefined, () => undefined)
  fire(early.onerror)
  await expect(first).resolves.toBe("dropped")
  const late = utterance("Hi.")
  const second = speakWatched(fakeSynth(), late, () => undefined, () => undefined)
  fire(late.onstart)
  fire(late.onerror)
  await expect(second).resolves.toBe("said")
})
