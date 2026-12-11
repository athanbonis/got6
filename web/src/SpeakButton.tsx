import { ActionIcon } from "./ActionIcon.js"
import { speakReply, stopSpeech, useSpeechStatus } from "./speech.js"
import { speakingOn, usePassiveVoiceServer } from "./voiceServer.js"

// Read this lead reply aloud, or stop. Shown only while "Speak the lead's replies" is on.
export function SpeakButton({ id, text }: { id: string; text: string }) {
  const server = usePassiveVoiceServer()
  const speech = useSpeechStatus()
  if (!speakingOn(server)) return null
  const speaking = speech.speakingId === id
  return (
    <button type="button" className="act" aria-pressed={speaking} title={speaking ? "Stop reading (Esc)" : (speech.problem ?? "Read aloud")} onClick={() => (speaking ? stopSpeech() : void speakReply(id, text))}>
      <ActionIcon name={speaking ? "stopSpeaking" : "speak"} />
      {speaking ? "Stop" : "Read aloud"}
    </button>
  )
}
