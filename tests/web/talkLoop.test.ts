import { expect, test } from "vitest"
import { talkLabel, talkStep, TALK_OFF, type TalkEvent, type TalkPhase, type TalkState } from "../../web/src/talkLoop.js"

const at = (phase: TalkPhase, turn = 1): TalkState => ({ phase, turn })
const PHASES: TalkPhase[] = ["off", "listening", "transcribing", "sending", "waiting", "speaking"]

test("one turn: listen, pause, transcribe, send, wait, speak, listen again", () => {
  let state = TALK_OFF
  const go = (event: TalkEvent) => {
    const step = talkStep(state, event)
    state = step.state
    return step.actions
  }
  expect(go({ kind: "start" })).toEqual([{ kind: "listen" }])
  expect(state.phase).toBe("listening")
  expect(go({ kind: "paused" })).toEqual([{ kind: "transcribe", turn: 1 }])
  expect(state).toEqual({ phase: "transcribing", turn: 1 })
  expect(go({ kind: "transcribed", turn: 1, text: "  what is left?  " })).toEqual([{ kind: "send", turn: 1, text: "what is left?" }])
  expect(go({ kind: "sent", turn: 1, ok: true, text: "what is left?" })).toEqual([{ kind: "answer", turn: 1 }])
  expect(state.phase).toBe("waiting")
  expect(go({ kind: "audio", turn: 1 })).toEqual([])
  expect(state.phase).toBe("speaking")
  expect(go({ kind: "spoken", turn: 1 })).toEqual([{ kind: "listen" }])
  expect(state).toEqual({ phase: "listening", turn: 1 })
  // The next turn counts up.
  expect(go({ kind: "paused" })).toEqual([{ kind: "transcribe", turn: 2 }])
})

test("nothing heard goes back to listening; an answer with nothing to say too", () => {
  expect(talkStep(at("transcribing"), { kind: "transcribed", turn: 1, text: "   " })).toEqual({ state: at("listening"), actions: [{ kind: "listen" }] })
  expect(talkStep(at("waiting"), { kind: "spoken", turn: 1 })).toEqual({ state: at("listening"), actions: [{ kind: "listen" }] })
})

test("stop from each phase: everything stops, and only what runs there is stopped", () => {
  expect(talkStep(at("off"), { kind: "stop" })).toEqual({ state: at("off"), actions: [] })
  expect(talkStep(at("listening"), { kind: "stop" })).toEqual({ state: at("off"), actions: [{ kind: "stopListening" }] })
  // The mic is already closed; the transcript on its way is kept when it comes (below).
  expect(talkStep(at("transcribing"), { kind: "stop" })).toEqual({ state: at("off"), actions: [] })
  // The send cannot be taken back: if it works it is a normal message, if not the words are kept.
  expect(talkStep(at("sending"), { kind: "stop" })).toEqual({ state: at("off"), actions: [] })
  expect(talkStep(at("waiting"), { kind: "stop" })).toEqual({ state: at("off"), actions: [{ kind: "quiet" }] })
  expect(talkStep(at("speaking"), { kind: "stop" })).toEqual({ state: at("off"), actions: [{ kind: "quiet" }] })
  for (const phase of PHASES) expect(talkStep(at(phase), { kind: "failed" }).state.phase).toBe("off")
})

test("words that come after a stop go into the box once, never sent", () => {
  // Stopped while transcribing.
  expect(talkStep(at("off"), { kind: "transcribed", turn: 1, text: "fix the login" }).actions).toEqual([{ kind: "keep", text: "fix the login" }])
  // An older turn's words, while a new one runs.
  expect(talkStep(at("listening", 2), { kind: "transcribed", turn: 1, text: "old words" })).toEqual({ state: at("listening", 2), actions: [{ kind: "keep", text: "old words" }] })
  expect(talkStep(at("off"), { kind: "transcribed", turn: 1, text: " " }).actions).toEqual([])
  // A send that failed keeps the words and stops Talk; after a stop it only keeps them.
  expect(talkStep(at("sending"), { kind: "sent", turn: 1, ok: false, text: "fix it" })).toEqual({ state: at("off"), actions: [{ kind: "keep", text: "fix it" }] })
  expect(talkStep(at("off"), { kind: "sent", turn: 1, ok: false, text: "fix it" })).toEqual({ state: at("off"), actions: [{ kind: "keep", text: "fix it" }] })
  // A send that worked after a stop is a normal message: nothing kept, nothing spoken.
  expect(talkStep(at("off"), { kind: "sent", turn: 1, ok: true, text: "fix it" })).toEqual({ state: at("off"), actions: [] })
})

test("every event in a phase it does not belong to changes nothing", () => {
  const events: TalkEvent[] = [{ kind: "paused" }, { kind: "audio", turn: 1 }, { kind: "spoken", turn: 1 }, { kind: "sent", turn: 1, ok: true, text: "x" }, { kind: "start" }]
  const belongs: Record<string, TalkPhase[]> = { paused: ["listening"], audio: ["waiting"], spoken: ["waiting", "speaking"], sent: ["sending"], start: ["off"] }
  for (const phase of PHASES) {
    for (const event of events) {
      if (belongs[event.kind].includes(phase)) continue
      expect(talkStep(at(phase), event), `${event.kind} in ${phase}`).toEqual({ state: at(phase), actions: [] })
    }
  }
  // An older turn's results never move the loop.
  expect(talkStep(at("waiting", 2), { kind: "spoken", turn: 1 })).toEqual({ state: at("waiting", 2), actions: [] })
  expect(talkStep(at("waiting", 2), { kind: "audio", turn: 1 })).toEqual({ state: at("waiting", 2), actions: [] })
  expect(talkStep(at("sending", 2), { kind: "sent", turn: 1, ok: true, text: "x" })).toEqual({ state: at("sending", 2), actions: [] })
})

test("the button's words", () => {
  expect(PHASES.map(talkLabel)).toEqual(["Talk", "Listening", "Writing it down", "Sending", "Thinking", "Speaking"])
})
