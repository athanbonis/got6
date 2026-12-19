// iOS (WebKit) lets speechSynthesis.speak and Web Audio start only inside a tap. A speak() after an await (a fetch, the
// voice list) is dropped without any event, so the reader would wait forever. These helpers take the browser parts
// as arguments, so they can be tested.

export interface SynthLike {
  speak(utterance: never): void
  readonly speaking: boolean
  readonly pending: boolean
}

export interface AudioLike {
  resume(): Promise<void>
}

export interface UnlockParts<U> {
  synth: SynthLike | null
  makeUtterance: ((text: string) => U) | null
  // Kokoro plays through Web Audio; the context must be made or resumed in the tap too.
  audio: (() => AudioLike) | null
}

// Called synchronously in the tap, before any await. An empty utterance in the tap lifts WebKit's
// "speech needs a gesture" rule for the page; it says nothing.
export function unlockInTap<U>(parts: UnlockParts<U>): void {
  if (parts.synth !== null && parts.makeUtterance !== null) {
    try {
      ;(parts.synth.speak as (utterance: U) => void)(parts.makeUtterance(""))
    } catch {
      // No speech here; the reader reports it.
    }
  }
  if (parts.audio !== null) {
    try {
      void parts.audio().resume().catch(() => undefined)
    } catch {
      // No Web Audio here.
    }
  }
}

// How long a spoken sentence may take to start before it counts as dropped.
export const START_WAIT_MS = 4000

// The handlers get the browser's event; these helpers do not look at it.
type Handler = ((event: never) => unknown) | null

export interface UtteranceLike {
  onstart: Handler
  onend: Handler
  onerror: Handler
}

// Speaks one utterance. Resolves "said" when it ends or fails after starting, "dropped" when it never started and
// the browser is not speaking or holding it (iOS refused it), so the reader stops instead of hanging.
export function speakWatched(synth: SynthLike, utterance: UtteranceLike, onStart: () => void, timer: (run: () => void, ms: number) => unknown = setTimeout): Promise<"said" | "dropped"> {
  return new Promise((resolve) => {
    let started = false
    let over = false
    const finish = (result: "said" | "dropped"): void => {
      if (over) return
      over = true
      resolve(result)
    }
    utterance.onstart = () => {
      started = true
      onStart()
    }
    utterance.onend = () => finish("said")
    utterance.onerror = () => finish(started ? "said" : "dropped")
    ;(synth.speak as (utterance: UtteranceLike) => void)(utterance)
    const check = (): void => {
      if (over || started) return
      // Still queued behind something, or speaking without having told us: wait on.
      if (synth.speaking || synth.pending) {
        timer(check, START_WAIT_MS)
        return
      }
      finish("dropped")
    }
    timer(check, START_WAIT_MS)
  })
}
