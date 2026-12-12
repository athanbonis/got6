import { ActionIcon } from "./ActionIcon.js"
import { speakReply, stopSpeech, useSpeechStatus } from "./speech.js"

// Read this lead reply aloud, or stop (Esc stops too). Always shown; nothing loads or plays until it is clicked.
export function SpeakButton({ id, text }: { id: string; text: string }) {
  const speech = useSpeechStatus()
  const speaking = speech.speakingId === id
  return (
    <button type="button" className="act" aria-pressed={speaking} title={speaking ? "Stop reading (Esc)" : (speech.problem ?? "Read aloud")} onClick={() => (speaking ? stopSpeech() : void speakReply(id, text))}>
      <ActionIcon name={speaking ? "stopSpeaking" : "speak"} />
      {speaking ? "Stop" : "Read aloud"}
    </button>
  )
}
