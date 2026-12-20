import type { Recorder } from "./voiceRecorder.js"

// Live words while the owner speaks, for Talk and the mic button: a pass over the audio so far, about once a
// second, once half a second of it is there. One pass at a time. A device slower than that spaces the passes out
// (half again as long as the last one took, up to LIVE_MAX_MS) instead of starting one the moment the last ends,
// so the final pass is not stuck behind a queue of them.

export const LIVE_MS = 1000
export const LIVE_MAX_MS = 4000
export const LIVE_MIN_SAMPLES = 8000
// Past Whisper's 30 s window a pass would cost more each time and hold up the final pass: the live words stay as they are.
export const LIVE_MAX_SAMPLES = 30 * 16_000

export interface LivePace {
  busy: boolean
  // When the last pass started; null before the first.
  lastAt: number | null
  gapMs: number
}

export const LIVE_START: LivePace = { busy: false, lastAt: null, gapMs: LIVE_MS }

export function liveDue(pace: LivePace, at: number): boolean {
  return !pace.busy && (pace.lastAt === null || at - pace.lastAt >= pace.gapMs)
}

export function liveBegin(pace: LivePace, at: number): LivePace {
  return { ...pace, busy: true, lastAt: at }
}

// A pass ended after tookMs; a slow one spaces the next out, a quick one brings the gap back to LIVE_MS.
export function liveEnd(pace: LivePace, tookMs: number): LivePace {
  return { ...pace, busy: false, gapMs: Math.min(LIVE_MAX_MS, Math.max(LIVE_MS, Math.round(tookMs * 1.5))) }
}

export interface LiveDeps {
  // The model is loaded; until then passes are skipped, so the first words never wait on it.
  ready: () => boolean
  transcribe: (audio: Float32Array, language: string | null) => Promise<string>
  now: () => number
}

export interface LiveWords {
  // Each mic reading: heard is true once speech started. Starts a pass when one is due.
  tick: (at: number, heard: boolean) => void
  // How long the passes took, in ms, newest last (the last 20).
  took: () => readonly number[]
}

// One recording's live words. still() is false once the recording ended or was replaced; a late pass then says nothing.
export function liveWords(recorder: Promise<Recorder>, options: { language: string | null; still: () => boolean; onText: (text: string) => void }, deps: LiveDeps): LiveWords {
  let pace = LIVE_START
  const took: number[] = []
  const pass = async (): Promise<void> => {
    if (!deps.ready()) return
    const audio = (await recorder).peek()
    if (audio.length < LIVE_MIN_SAMPLES || audio.length > LIVE_MAX_SAMPLES) return
    const started = deps.now()
    try {
      const text = (await deps.transcribe(audio, options.language)).trim()
      if (options.still() && text !== "") options.onText(text)
    } finally {
      took.push(deps.now() - started)
      if (took.length > 20) took.shift()
    }
  }
  return {
    tick: (at, heard) => {
      if (!heard || !options.still() || !liveDue(pace, at)) return
      pace = liveBegin(pace, at)
      const started = deps.now()
      void pass()
        // A live pass that fails only leaves the words for the final pass.
        .catch(() => undefined)
        .finally(() => {
          pace = liveEnd(pace, deps.now() - started)
        })
    },
    took: () => took,
  }
}
