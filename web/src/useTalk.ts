import { useCallback, useEffect, useRef, useState } from "react"
import { bargeStep, BARGE_START } from "./bargeIn.js"
import { pauseStep, PAUSE_START } from "./pauseDetect.js"
import { sendErrorText } from "./sendErrors.js"
import { sentenceFeed } from "./sentenceFeed.js"
import { speakFeed, stopSpeech } from "./speech.js"
import type { PresenceView } from "../../src/shared/presence.js"
import { talkMovedAway } from "./presence.js"
import { endTalkHere, pollTalk, sendTalk, startTalkHere, takeTalkHere, type TalkClaimResult } from "./talkApi.js"
import { talkStep, TALK_OFF, type TalkAction, type TalkEvent, type TalkPhase, type TalkState } from "./talkLoop.js"
import { followAnswer, type FollowDeps } from "./talkAnswer.js"
import { withSaid } from "./talkOverlayView.js"
import { recordTalkTurn, turnTimes } from "./talkTimes.js"
import { ensureVoiceModel, transcribe, voiceReady, voiceModelProblem } from "./voiceEngine.js"
import { readVoicePrefs } from "./voicePrefs.js"
import { RecordingError, startRecording, type Recorder } from "./voiceRecorder.js"
import { voiceProblemText } from "./voiceText.js"
import { talkShown, useVoiceServer } from "./voiceServer.js"

// Talk mode (beta) on the Lead page: carries out talkLoop.ts's actions. Listening uses voice input's mic and model
// (English); the answer is read with the voice chosen in Settings > Voice, starting with the first finished sentence
// of the lead's draft when its kind reports one.

const FOLLOW: FollowDeps = {
  poll: pollTalk,
  schedule: (run, ms) => {
    const timer = window.setTimeout(run, ms)
    return () => window.clearTimeout(timer)
  },
}

// Live words while the owner speaks: a pass about this often, once there is half a second of audio.
const LIVE_MS = 1000
const LIVE_MIN_SAMPLES = 8000

export interface Talk {
  shown: boolean
  phase: TalkPhase
  // What went wrong last, until Talk starts again.
  problem: string | null
  // What the owner said this turn, shown under the button and in the overlay.
  heard: string | null
  // The lead's answer to this turn so far, as handed to the voice.
  reply: string | null
  // While listening: the words heard so far, before the pause sends them.
  partial: string | null
  // The mic's latest level (rms) while the owner speaks; read it each frame, it never re-renders. 0 when quiet.
  level: { current: number }
  toggle: () => void
  // Talk is on on another device: its name, until Talk starts here.
  elsewhere: string | null
  // Takes Talk from the other device and starts it here.
  takeHere: () => void
}

interface Marks {
  pause: number
  transcribed: number
  firstSentence: number | null
  early: boolean
}

export interface TalkOptions {
  // The lead to talk to; null while none runs (onStart starts it, and it is read again at each send).
  paneId: string | null
  leadName: string
  onKeep: (text: string) => void
  onAnswer?: () => void
  onStart?: () => void
  // The Lead page is open; leaving it stops Talk.
  here?: boolean
  // Where Talk is on, from the state; when another device takes it, Talk here ends.
  held?: PresenceView["talk"]
}

export function useTalk(options: TalkOptions): Talk {
  const server = useVoiceServer()
  const [state, setState] = useState<TalkState>(TALK_OFF)
  const [problem, setProblem] = useState<string | null>(null)
  const [heard, setHeard] = useState<string | null>(null)
  const [reply, setReply] = useState<string | null>(null)
  const [partial, setPartial] = useState<string | null>(null)
  const [elsewhere, setElsewhere] = useState<string | null>(null)
  // This page's hold on Talk (the server's n), while Talk runs here.
  const holdN = useRef<number | null>(null)
  const stateRef = useRef<TalkState>(TALK_OFF)
  const latest = useRef(options)
  latest.current = options
  const mic = useRef<Promise<Recorder> | null>(null)
  const answering = useRef<(() => void) | null>(null)
  const marks = useRef<Marks>({ pause: 0, transcribed: 0, firstSentence: null, early: false })
  // The stored talk message of each turn, to poll after.
  const sent = useRef(new Map<number, string | null>())

  const dispatch = useRef<(event: TalkEvent) => void>(() => undefined)
  const level = useRef(0)

  const fail = (text: string): void => {
    setProblem(text)
    dispatch.current({ kind: "failed" })
  }

  const listen = (): void => {
    let pause = PAUSE_START
    let ended = false
    let peeking = false
    let lastPeek = 0
    setPartial(null)
    const pending = startRecording({
      echoCancellation: true,
      keepSamples: true,
      onLevel: (rms, at) => {
        if (ended || mic.current !== pending) return
        level.current = rms
        const step = pauseStep(pause, rms, at)
        pause = step.state
        if (step.paused) {
          ended = true
          dispatch.current({ kind: "paused" })
          return
        }
        // Live words: write down what was heard so far, one pass at a time, once speech started.
        if (!pause.heard || peeking || at - lastPeek < LIVE_MS) return
        peeking = true
        lastPeek = at
        void livePass(pending, () => !ended && mic.current === pending).finally(() => {
          peeking = false
        })
      },
    })
    mic.current = pending
    pending.catch((error: unknown) => {
      if (mic.current !== pending) return
      mic.current = null
      fail(voiceProblemText(error instanceof RecordingError ? error.problem : "unsupported"))
    })
    // The model loads while the owner speaks.
    void ensureVoiceModel(readVoicePrefs())
  }

  // One live pass over the audio so far; skipped until the model is loaded, so the first words never wait on it.
  const livePass = async (pending: Promise<Recorder>, still: () => boolean): Promise<void> => {
    if (!voiceReady()) return
    try {
      const audio = (await pending).peek()
      if (audio.length < LIVE_MIN_SAMPLES) return
      const text = (await transcribe(audio, "english")).trim()
      if (still() && text !== "") setPartial(text)
    } catch {
      // A live pass that fails only leaves the words for the final pass.
    }
  }

  const stopListening = (): void => {
    const pending = mic.current
    mic.current = null
    void pending?.then((live) => live.cancel(), () => undefined)
  }

  const transcribeTurn = async (turn: number): Promise<void> => {
    marks.current = { pause: performance.now(), transcribed: 0, firstSentence: null, early: false }
    const pending = mic.current
    mic.current = null
    if (pending === null) return fail(voiceProblemText("transcribe"))
    try {
      const audio = await (await pending).stop()
      if (!(await ensureVoiceModel(readVoicePrefs()))) return fail(voiceProblemText(voiceModelProblem()))
      const text = await transcribe(audio, "english")
      marks.current.transcribed = performance.now()
      dispatch.current({ kind: "transcribed", turn, text })
    } catch (error) {
      fail(voiceProblemText(error instanceof RecordingError ? error.problem : "transcribe"))
    }
  }

  const send = async (turn: number, text: string): Promise<void> => {
    setHeard(text)
    setReply(null)
    setPartial(null)
    const paneId = latest.current.paneId
    const result = paneId === null ? ({ ok: false, error: "gone" } as const) : await sendTalk(paneId, text)
    if (result.ok) sent.current.set(turn, result.id)
    else setProblem(sendErrorText(result.error, latest.current.leadName))
    dispatch.current({ kind: "sent", turn, ok: result.ok, text })
  }

  // Follows the answer and speaks each finished sentence once, then the rest when the reply is stored.
  const answer = (turn: number): void => {
    const after = sent.current.get(turn) ?? null
    sent.current.delete(turn)
    const feed = sentenceFeed()
    const finish = followAnswer(after, feed, FOLLOW, {
      said: (sentences, early) => {
        setReply((last) => withSaid(last, sentences))
        if (marks.current.firstSentence === null) marks.current = { ...marks.current, firstSentence: performance.now(), early }
      },
      replied: () => latest.current.onAnswer?.(),
    })
    answering.current = finish
    const onAudio = (): void => {
      const { firstSentence } = marks.current
      if (firstSentence !== null && marks.current.transcribed > 0) recordTalkTurn(turnTimes({ ...marks.current, firstSentence, audio: performance.now() }))
      dispatch.current({ kind: "audio", turn })
    }
    void speakFeed("talk", feed, { language: null, onAudio }).then(() => {
      finish()
      if (answering.current === finish) answering.current = null
      dispatch.current({ kind: "spoken", turn })
    })
  }

  const quiet = (): void => {
    answering.current?.()
    answering.current = null
    stopSpeech()
  }

  const run = (action: TalkAction): void => {
    switch (action.kind) {
      case "listen":
        return listen()
      case "stopListening":
        return stopListening()
      case "transcribe":
        return void transcribeTurn(action.turn)
      case "send":
        return void send(action.turn, action.text)
      case "keep":
        return latest.current.onKeep(action.text)
      case "answer":
        return answer(action.turn)
      case "quiet":
        return quiet()
    }
  }

  dispatch.current = (event) => {
    const step = talkStep(stateRef.current, event)
    stateRef.current = step.state
    setState(step.state)
    for (const action of step.actions) run(action)
  }

  // Barge-in: while the lead's voice plays, a second mic watch (echo cancellation on) listens for the owner talking
  // over it. Speech held long enough stops the voice and Talk listens again.
  const speaking = state.phase === "speaking"
  useEffect(() => {
    if (!speaking) return
    let barge = BARGE_START
    let done = false
    const watch = startRecording({
      echoCancellation: true,
      onLevel: (rms, at) => {
        if (done) return
        level.current = rms
        const step = bargeStep(barge, rms, at)
        barge = step.state
        if (!step.interrupt) return
        done = true
        dispatch.current({ kind: "interrupt" })
      },
    })
    watch.catch(() => undefined)
    return () => {
      done = true
      void watch.then((live) => live.cancel(), () => undefined)
    }
  }, [speaking])

  const active = state.phase !== "off"
  // Esc stops everything while Talk runs (speech.ts's own Esc handler stops the speech too).
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") dispatch.current({ kind: "stop" })
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [active])
  // Leaving the page stops it too; a transcript still on its way is kept in the box.
  useEffect(() => () => dispatch.current({ kind: "stop" }), [])
  const here = options.here !== false
  useEffect(() => {
    if (!here) dispatch.current({ kind: "stop" })
  }, [here])

  // Talk ends here: the server's hold goes too (it ignores this when another page holds it).
  const wasActive = useRef(false)
  useEffect(() => {
    if (wasActive.current && !active) {
      holdN.current = null
      endTalkHere()
    }
    wasActive.current = active
  }, [active])
  // Another device took Talk: it ends here on this read of the state.
  const moved = talkMovedAway(options.held, holdN.current)
  useEffect(() => {
    if (moved && stateRef.current.phase !== "off") dispatch.current({ kind: "stop" })
  }, [moved])

  const start = useCallback((): void => {
    setElsewhere(null)
    setProblem(null)
    setHeard(null)
    setReply(null)
    latest.current.onStart?.()
    dispatch.current({ kind: "start" })
  }, [])
  // Talk starts at once; if another device holds it, it stops again and says where.
  const toggle = useCallback((): void => {
    if (stateRef.current.phase !== "off") return dispatch.current({ kind: "stop" })
    start()
    void startTalkHere().then((claimed: TalkClaimResult) => {
      if (claimed.ok) {
        holdN.current = claimed.n
        return
      }
      if (stateRef.current.phase !== "off") dispatch.current({ kind: "stop" })
      setElsewhere(claimed.device ?? "another device")
    })
  }, [start])
  const takeHere = useCallback((): void => {
    void takeTalkHere().then((claimed) => {
      if (!claimed.ok || stateRef.current.phase !== "off") return
      start()
      holdN.current = claimed.n
    })
  }, [start])

  return { shown: talkShown(server), phase: state.phase, problem, heard: active ? heard : null, reply: active ? reply : null, partial: state.phase === "listening" ? partial : null, level, toggle, elsewhere, takeHere }
}
