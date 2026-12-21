import { ActionIcon } from "./ActionIcon.js"
import { speakReply, stopSpeech, useSpeechStatus } from "./speech.js"

// Read this lead reply aloud, or stop (Esc stops too). Always shown; nothing loads or plays until it is clicked.
// iconOnly: just the speaker, a little bigger, with the words in its label and tooltip.
export function SpeakButton({ id, text, iconOnly = false }: { id: string; text: string; iconOnly?: boolean }) {
  const speech = useSpeechStatus()
  const speaking = speech.speakingId === id
  const label = speaking ? "Stop" : "Read aloud"
  return (
    <button
      type="button"
      className={iconOnly ? "act icon-only" : "act"}
      aria-pressed={speaking}
      {...(iconOnly ? { "aria-label": label } : {})}
      title={speaking ? "Stop reading (Esc)" : (speech.problem ?? "Read aloud")}
      onClick={() => (speaking ? stopSpeech() : void speakReply(id, text))}
    >
      <ActionIcon name={speaking ? "stopSpeaking" : "speak"} size={iconOnly ? 18 : 14} />
      {!iconOnly && label}
    </button>
  )
}
