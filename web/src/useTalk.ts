import { useCallback, useEffect, useRef, useState } from "react"
import { pauseStep, PAUSE_START } from "./pauseDetect.js"
import { sendErrorText } from "./sendErrors.js"
import { sentenceFeed } from "./sentenceFeed.js"
import { speakFeed, stopSpeech } from "./speech.js"
import { pollTalk, sendTalk } from "./talkApi.js"
import { talkStep, TALK_OFF, type TalkAction, type TalkEvent, type TalkPhase, type TalkState } from "./talkLoop.js"
import { followAnswer, type FollowDeps } from "./talkAnswer.js"
import { withSaid } from "./talkOverlay.js"
import { recordTalkTurn, turnTimes } from "./talkTimes.js"
import { ensureVoiceModel, transcribe } from "./voiceEngine.js"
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

export interface Talk {
  shown: boolean
  phase: TalkPhase
  // What went wrong last, until Talk starts again.
  problem: string | null
  // What the owner said this turn, shown under the button and in the overlay.
  heard: string | null
  // The lead's answer to this turn so far, as handed to the voice.
  reply: string | null
  toggle: () => void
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
}

export function useTalk(options: TalkOptions): Talk {
  const server = useVoiceServer()
  const [state, setState] = useState<TalkState>(TALK_OFF)
  const [problem, setProblem] = useState<string | null>(null)
  const [heard, setHeard] = useState<string | null>(null)
  const [reply, setReply] = useState<string | null>(null)
  const stateRef = useRef<TalkState>(TALK_OFF)
  const latest = useRef(options)
  latest.current = options
  const mic = useRef<Promise<Recorder> | null>(null)
  const answering = useRef<(() => void) | null>(null)
  const marks = useRef<Marks>({ pause: 0, transcribed: 0, firstSentence: null, early: false })
  // The stored talk message of each turn, to poll after.
  const sent = useRef(new Map<number, string | null>())

  const dispatch = useRef<(event: TalkEvent) => void>(() => undefined)

  const fail = (text: string): void => {
    setProblem(text)
    dispatch.current({ kind: "failed" })
  }

  const listen = (): void => {
    let pause = PAUSE_START
    let ended = false
    const pending = startRecording({
      echoCancellation: true,
      onLevel: (rms, at) => {
        if (ended || mic.current !== pending) return
        const step = pauseStep(pause, rms, at)
        pause = step.state
        if (!step.paused) return
        ended = true
        dispatch.current({ kind: "paused" })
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
      if (!(await ensureVoiceModel(readVoicePrefs()))) return fail(voiceProblemText("download"))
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

  const toggle = useCallback((): void => {
    if (stateRef.current.phase === "off") {
      setProblem(null)
      setHeard(null)
      setReply(null)
      latest.current.onStart?.()
      dispatch.current({ kind: "start" })
    } else dispatch.current({ kind: "stop" })
  }, [])

  return { shown: talkShown(server), phase: state.phase, problem, heard: active ? heard : null, reply: active ? reply : null, toggle }
}
