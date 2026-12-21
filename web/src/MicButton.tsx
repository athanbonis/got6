import type { Voice } from "./useVoice.js"
import { voiceLoadingText, voiceProblemText } from "./voiceText.js"

const LABEL = { off: "Voice input is off", ready: "Hold to talk, or click to start and stop", recording: "Recording. Release, or click, to stop", working: "Transcribing" } as const

// The mic: nothing at all while voice is off in Settings.
export function MicButton({ voice, disabled }: { voice: Voice; disabled?: boolean }) {
  if (!voice.enabled) return null
  const { state } = voice
  return (
    <button
      type="button"
      className={`icon-btn mic${state === "recording" ? " on" : ""}`}
      aria-label="Voice input"
      aria-pressed={state === "recording"}
      title={LABEL[state]}
      disabled={disabled === true || state === "off" || state === "working"}
      {...voice.buttonProps}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="9" y="3" width="6" height="12" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      </svg>
    </button>
  )
}

// One short line: what the mic is doing, or what went wrong.
// Live words show here when the box cannot draw them itself (inBox false).
export function VoiceNote({ voice, inBox = false }: { voice: Voice; inBox?: boolean }) {
  if (!voice.enabled) return null
  if (voice.problem !== null) {
    return (
      <span className="inline-error small voice-note" role="alert">
        {voiceProblemText(voice.problem)}{" "}
        <button type="button" className="reset" onClick={voice.retry}>
          Try again
        </button>
      </span>
    )
  }
  const live = !inBox && voice.live !== null ? <span className="voice-live">{voice.live}</span> : null
  if (voice.state === "recording") {
    if (live !== null) {
      return (
        <span className="muted small voice-note" role="status">
          {live}
        </span>
      )
    }
    return (
      <span className="muted small voice-note" role="status">
        <span className="voice-level" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </span>{" "}
        Recording. Release to stop
      </span>
    )
  }
  if (voice.state === "working" || voice.downloading !== null) {
    return (
      <span className="muted small voice-note" role="status">
        {live ?? (voice.downloading === null ? "Transcribing on this computer" : voiceLoadingText(voice.downloading))}
      </span>
    )
  }
  return null
}
