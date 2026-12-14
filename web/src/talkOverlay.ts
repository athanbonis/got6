// Talk mode's full overlay over the chat: what it shows for each phase. Pure; TalkOverlay.tsx draws it.
import type { TalkPhase } from "./talkLoop.js"

export type OrbLook = "listening" | "busy" | "speaking"

export interface OverlayView {
  label: string
  orb: OrbLook
  // The big line: the owner's words this turn, or the lead's answer while it speaks.
  text: string | null
  who: "you" | "lead" | null
  hint: string
}

export function overlayView(phase: TalkPhase, heard: string | null, reply: string | null): OverlayView {
  switch (phase) {
    case "speaking":
      return { label: "Speaking", orb: "speaking", text: reply ?? heard, who: reply === null ? (heard === null ? null : "you") : "lead", hint: "Esc or End stops it. Everything said stays in the chat as text." }
    case "waiting":
    case "sending":
      return { label: "Thinking", orb: "busy", text: heard, who: heard === null ? null : "you", hint: "Sent to the lead." }
    case "transcribing":
      return { label: "Writing it down", orb: "busy", text: heard, who: heard === null ? null : "you", hint: "" }
    case "listening":
    case "off":
      return { label: "Listening", orb: "listening", text: null, who: null, hint: "Speak, then pause. It sends when you stop." }
  }
}

// The lead's answer so far, as handed to the voice: sentences in order, joined with spaces.
export function withSaid(reply: string | null, sentences: readonly string[]): string | null {
  const added = sentences.map((sentence) => sentence.trim()).filter((sentence) => sentence !== "")
  if (added.length === 0) return reply
  return [reply ?? "", ...added].filter((part) => part !== "").join(" ")
}
