// Talk mode (beta): the loop on the Lead page, as a pure state machine. It listens, sends at a pause, speaks the
// lead's answer (the owner can talk over it to interrupt), then listens again. One tap or Esc stops everything; a transcript that
// was not sent goes into the message box, never lost or sent twice. useTalk.ts carries out the actions.

export type TalkPhase = "off" | "listening" | "transcribing" | "sending" | "waiting" | "speaking"

export interface TalkState {
  phase: TalkPhase
  // Counts the owner's turns, so a result that comes back after a stop (or for an older turn) is told apart.
  turn: number
}

export const TALK_OFF: TalkState = { phase: "off", turn: 0 }

export type TalkEvent =
  | { kind: "start" }
  // A tap on the Talk button, Esc, leaving the page.
  | { kind: "stop" }
  // Speech, then a pause long enough to count as the end of it.
  | { kind: "paused" }
  | { kind: "transcribed"; turn: number; text: string }
  | { kind: "sent"; turn: number; ok: boolean; text: string }
  // The first sound of the lead's answer.
  | { kind: "audio"; turn: number }
  // The answer was said in full (or there was nothing to say).
  | { kind: "spoken"; turn: number }
  // The mic, the speech model or the network failed.
  | { kind: "failed" }
  // The owner talked over the lead's voice: it stops and Talk listens to them.
  | { kind: "interrupt" }

export type TalkAction =
  // Open the mic and listen for a pause.
  | { kind: "listen" }
  // Close the mic; what it heard is dropped.
  | { kind: "stopListening" }
  // Close the mic and turn what it heard into text.
  | { kind: "transcribe"; turn: number }
  | { kind: "send"; turn: number; text: string }
  // Put the text into the message box, unsent.
  | { kind: "keep"; text: string }
  // Wait for the lead's answer and speak it as it comes.
  | { kind: "answer"; turn: number }
  // Stop waiting and stop speaking.
  | { kind: "quiet" }

export interface TalkStep {
  state: TalkState
  actions: TalkAction[]
}

const same = (state: TalkState): TalkStep => ({ state, actions: [] })

// Everything stops; nothing in flight is thrown away (a late transcript or failed send is kept by the events below).
function stopped(state: TalkState): TalkStep {
  const actions: TalkAction[] = []
  if (state.phase === "listening") actions.push({ kind: "stopListening" })
  if (state.phase === "waiting" || state.phase === "speaking") actions.push({ kind: "quiet" })
  return { state: { ...state, phase: "off" }, actions }
}

export function talkStep(state: TalkState, event: TalkEvent): TalkStep {
  const current = "turn" in event && event.turn === state.turn
  switch (event.kind) {
    case "start":
      return state.phase === "off" ? { state: { ...state, phase: "listening" }, actions: [{ kind: "listen" }] } : same(state)
    case "stop":
      return state.phase === "off" ? same(state) : stopped(state)
    case "failed":
      return state.phase === "off" ? same(state) : stopped(state)
    case "paused": {
      if (state.phase !== "listening") return same(state)
      const turn = state.turn + 1
      return { state: { phase: "transcribing", turn }, actions: [{ kind: "transcribe", turn }] }
    }
    case "transcribed": {
      const text = event.text.trim()
      // Stopped meanwhile, or an older turn: the words go into the box.
      if (!current || state.phase !== "transcribing") return { state, actions: text === "" ? [] : [{ kind: "keep", text }] }
      if (text === "") return { state: { ...state, phase: "listening" }, actions: [{ kind: "listen" }] }
      return { state: { ...state, phase: "sending" }, actions: [{ kind: "send", turn: state.turn, text }] }
    }
    case "sent": {
      if (!event.ok) {
        // Not sent: the words go into the box, and Talk stops so the owner sees why.
        const keep: TalkAction[] = event.text.trim() === "" ? [] : [{ kind: "keep", text: event.text }]
        if (!current || state.phase !== "sending") return { state, actions: keep }
        return { state: { ...state, phase: "off" }, actions: keep }
      }
      // Sent after a stop: it is a normal message now; the answer shows in the chat as text.
      if (!current || state.phase !== "sending") return same(state)
      return { state: { ...state, phase: "waiting" }, actions: [{ kind: "answer", turn: state.turn }] }
    }
    case "interrupt":
      return state.phase === "speaking" ? { state: { ...state, phase: "listening" }, actions: [{ kind: "quiet" }, { kind: "listen" }] } : same(state)
    case "audio":
      return current && state.phase === "waiting" ? { state: { ...state, phase: "speaking" }, actions: [] } : same(state)
    case "spoken":
      if (!current || (state.phase !== "waiting" && state.phase !== "speaking")) return same(state)
      return { state: { ...state, phase: "listening" }, actions: [{ kind: "listen" }] }
  }
}

// One short word for the button's line.
export function talkLabel(phase: TalkPhase): string {
  switch (phase) {
    case "off":
      return "Talk"
    case "listening":
      return "Listening"
    case "transcribing":
      return "Writing it down"
    case "sending":
      return "Sending"
    case "waiting":
      return "Thinking"
    case "speaking":
      return "Speaking"
  }
}
