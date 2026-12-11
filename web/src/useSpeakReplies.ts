import { useEffect, useRef } from "react"
import type { AppState } from "../../src/shared/types.js"
import { claimReply, replyToSpeak } from "./autoSpeak.js"
import { ensureKokoro, speakReply, stopAllSpeech } from "./speech.js"
import { speakingOn, usePassiveVoiceServer } from "./voiceServer.js"

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

// "Speak the lead's replies": each new lead reply is read aloud as it arrives. Off (the default), this does nothing:
// no request, no worker, no audio.
export function useSpeakReplies(state: AppState | null): void {
  const server = usePassiveVoiceServer()
  const on = speakingOn(server)
  const seen = useRef<Set<string> | null>(null)
  const startedAt = useRef<string | null>(null)
  const wasOn = useRef(false)

  useEffect(() => {
    if (on) void ensureKokoro()
    else if (wasOn.current) stopAllSpeech()
    wasOn.current = on
  }, [on, server.speakEngine])

  useEffect(() => {
    if (!state) return
    if (seen.current === null) {
      // History loaded with the page is never read out.
      seen.current = new Set(state.messages.map((message) => message.id))
      startedAt.current = state.messages.reduce<string | null>((max, message) => (max === null || message.at > max ? message.at : max), null)
      return
    }
    const reply = on ? replyToSpeak(state.messages, seen.current, state.leadDesk?.paneId ?? null, startedAt.current) : null
    for (const message of state.messages) seen.current.add(message.id)
    if (reply !== null && claimReply(reply.id, storage())) void speakReply(reply.id, reply.text)
  }, [state, on])
}
