import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import type { Selection, TextEdit } from "./composeFormat.js"
import { insertTranscript } from "./voiceInsert.js"
import { languageName, useVoicePrefs } from "./voicePrefs.js"
import { IDLE_PRESS, pressStep, type PressAction, type PressEvent, type PressState } from "./voicePress.js"
import { pauseStep, PAUSE_START } from "./pauseDetect.js"
import { ensureVoiceModel, transcribe, useVoiceStatus, voiceModelProblem, voiceReady } from "./voiceEngine.js"
import { liveWords, type LiveDeps } from "./voiceLive.js"
import { RecordingError, startRecording, type Recorder } from "./voiceRecorder.js"
import { micState, shownVoiceProblem, type MicState, type VoicePhase, type VoiceProblem } from "./voiceText.js"

export interface VoiceField {
  value: string
  start: number
  end: number
}

// Live passes run on the device's own model, like the final one.
export const LIVE_DEPS: LiveDeps = { ready: voiceReady, transcribe, now: () => performance.now() }

export interface Voice {
  enabled: boolean
  // While recording and transcribing: the words heard so far, not yet in the text. The final pass replaces them.
  live: string | null
  state: MicState
  problem: VoiceProblem | null
  // 0 to 100 while the model loads into the page, else null.
  downloading: number | null
  retry: () => void
  buttonProps: {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void
    onPointerUp: (event: PointerEvent<HTMLButtonElement>) => void
    onPointerCancel: () => void
    onMouseDown: (event: { preventDefault: () => void }) => void
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
    onKeyUp: (event: KeyboardEvent<HTMLButtonElement>) => void
    onClick: (event: { preventDefault: () => void }) => void
  }
}

// Hold the mic or click it to talk; the transcript is inserted at the cursor of the field, never sent.
export function useVoice(options: { getField: () => VoiceField | null; apply: (edit: TextEdit) => void; maxLength?: number }): Voice {
  const [prefs] = useVoicePrefs()
  const status = useVoiceStatus()
  const [phase, setPhase] = useState<VoicePhase>("idle")
  const [problem, setProblem] = useState<VoiceProblem | null>(null)
  const [live, setLive] = useState<string | null>(null)
  const press = useRef<PressState>(IDLE_PRESS)
  const phaseRef = useRef<VoicePhase>("idle")
  const recorder = useRef<Promise<Recorder> | null>(null)
  const latest = useRef({ options, prefs })
  latest.current = { options, prefs }

  const move = (next: VoicePhase): void => {
    phaseRef.current = next
    setPhase(next)
  }

  const finish = async (pending: Promise<Recorder>): Promise<void> => {
    move("working")
    try {
      const audio = await (await pending).stop()
      const current = latest.current
      if (!(await ensureVoiceModel(current.prefs))) {
        setProblem(voiceModelProblem())
        return
      }
      const text = await transcribe(audio, languageName(current.prefs.language))
      const field = current.options.getField()
      if (field === null || text.trim() === "") return
      const selection: Selection = { start: field.start, end: field.end }
      const edit = insertTranscript(field.value, selection, text, current.options.maxLength)
      if (edit === null) setProblem("too-long")
      else current.options.apply(edit)
    } catch (error) {
      setProblem(error instanceof RecordingError ? error.problem : "transcribe")
    } finally {
      // The final words are in (or nothing was heard): the live ones go in the same render.
      setLive(null)
      move("idle")
    }
  }

  const act = (action: PressAction): void => {
    if (action === "start") {
      if (phaseRef.current !== "idle") {
        press.current = IDLE_PRESS
        return
      }
      setProblem(null)
      setLive(null)
      move("recording")
      let pause = PAUSE_START
      const pending = startRecording({
        keepSamples: true,
        onLevel: (rms, at) => {
          if (recorder.current !== pending) return
          // Only whether speech started counts here; the owner ends the recording, not a pause.
          pause = pauseStep(pause, rms, at).state
          words.tick(at, pause.heard)
        },
      })
      const words = liveWords(pending, { language: languageName(latest.current.prefs.language), still: () => recorder.current === pending, onText: setLive }, LIVE_DEPS)
      recorder.current = pending
      // The model loads while you talk.
      void ensureVoiceModel(latest.current.prefs)
      pending.catch((error: unknown) => {
        if (recorder.current !== pending) return
        recorder.current = null
        press.current = IDLE_PRESS
        setProblem(error instanceof RecordingError ? error.problem : "unsupported")
        setLive(null)
        move("idle")
      })
    } else if (action === "stop" && recorder.current !== null && phaseRef.current === "recording") {
      const pending = recorder.current
      recorder.current = null
      void finish(pending)
    }
  }

  const feed = (event: PressEvent): void => {
    const step = pressStep(press.current, event, Date.now())
    press.current = step.state
    act(step.action)
  }

  useEffect(
    () => () => {
      const pending = recorder.current
      recorder.current = null
      void pending?.then((live) => live.cancel(), () => undefined)
    },
    [],
  )

  // Try again: clears the note, and starts a failed load again (files already fetched are kept on a phone).
  const loadFailed = status.phase === "failed"
  const retry = useCallback((): void => {
    setProblem(null)
    if (loadFailed) void ensureVoiceModel(latest.current.prefs)
  }, [loadFailed])
  const shown = shownVoiceProblem(problem, phase, loadFailed)
  const isKey = (event: KeyboardEvent): boolean => event.key === " " || event.key === "Enter"
  return {
    enabled: prefs.on,
    live: phase === "idle" ? null : live,
    state: micState({ phase, problem: shown }),
    problem: shown,
    downloading: status.phase === "loading" ? status.percent : null,
    retry,
    buttonProps: {
      onPointerDown: (event) => {
        if (event.button !== 0) return
        // Keeps the release coming here even if the pointer moves off the button.
        event.currentTarget.setPointerCapture(event.pointerId)
        feed("down")
      },
      onPointerUp: () => feed("up"),
      onPointerCancel: () => feed("cancel"),
      // Keeps the cursor in the text box.
      onMouseDown: (event) => event.preventDefault(),
      onKeyDown: (event) => {
        if (!isKey(event) || event.repeat) return
        event.preventDefault()
        feed("down")
      },
      onKeyUp: (event) => {
        if (!isKey(event)) return
        event.preventDefault()
        feed("up")
      },
      // Pointer and keys are handled above; this only stops a second activation.
      onClick: (event) => event.preventDefault(),
    },
  }
}
