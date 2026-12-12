import { expect, test } from "vitest"
import { TOOL_CALLS_BEFORE_NUDGE } from "../../src/server/engine/stepNudge.js"
import { createLineSplitter, exitNote, MAX_DRAFT, MAX_HELPERS, newRunState, RATE_REJECTED_NOTE, RATE_WARNING_NOTE, stepRun, turnOfSend, turnView, type RunInput, type RunOutput, type RunState } from "../../src/server/engine/headless.js"

function run(inputs: RunInput[], state: RunState = newRunState()): { state: RunState; out: RunOutput[] } {
  const out: RunOutput[] = []
  for (const input of inputs) {
    const next = stepRun(state, input)
    state = next.state
    out.push(...next.out)
  }
  return { state, out }
}

test("tool calls in a turn are counted: one output when the count reaches the threshold, and a new turn counts again", () => {
  const results = (n: number): RunInput => ({ kind: "toolResults", toolUseIds: Array.from({ length: n }, (_, i) => `c${i}`) })
  const first = run([{ kind: "sent" }, results(5), results(2)])
  expect(first.out.filter((one) => one.kind === "toolCalls")).toEqual([])
  const second = run([results(1), results(3)], first.state)
  expect(second.out.filter((one) => one.kind === "toolCalls")).toEqual([{ kind: "toolCalls", count: TOOL_CALLS_BEFORE_NUDGE }])
  const again = run([{ kind: "sent" }, results(TOOL_CALLS_BEFORE_NUDGE)], second.state)
  expect(again.out.filter((one) => one.kind === "toolCalls")).toHaveLength(1)
})

const END: Extract<RunInput, { kind: "turnEnd" }> ={ kind: "turnEnd", replyId: "r1", sessionId: "s1", ok: true, text: "Done.", denied: [], costUsd: 0.5, contextWindows: { m1: 1000, m2: 9000 } }

test("a turn: working on send, the session saved once, one reply, usage, then idle", () => {
  const { out, state } = run([{ kind: "sent" }, { kind: "session", sessionId: "s1", model: "m1" }, { kind: "session", sessionId: "s1", model: "m1" }, { kind: "text", text: "Looking." }, { kind: "context", inputTokens: 100, outputTokens: 7 }, END])
  expect(out).toEqual([
    { kind: "status", status: "working" },
    { kind: "session", sessionId: "s1" },
    { kind: "status", status: "working" },
    { kind: "reply", replyId: "r1", text: "Done.", sessionId: "s1" },
    { kind: "usage", sessionId: "s1", modelId: "m1", inputTokens: 100, outputTokens: 7, contextWindow: 1000, costUsd: 0.5 },
    { kind: "status", status: "idle" },
  ])
  expect(state.turns).toBe(1)
  expect(state.lastText).toBeNull()
})

test("without result text the last text is the reply; without an id one is made per turn", () => {
  const { out } = run([{ kind: "text", text: "Last words." }, { ...END, replyId: null, text: "" }, { ...END, replyId: null, text: null }])
  expect(out.filter((o) => o.kind === "reply")).toEqual([{ kind: "reply", replyId: "s1:1", text: "Last words.", sessionId: "s1" }])
})

test("denied calls block the agent with a note saying it needs the owner; the next turn starts clean", () => {
  const { out, state } = run([
    { kind: "denied", toolUseId: "t1", toolName: "Bash" },
    { ...END, text: null, denied: [{ toolUseId: "t1", toolName: "Bash" }, { toolUseId: "t2", toolName: "Edit" }] },
  ])
  const note = out.find((o) => o.kind === "note")
  expect(note).toMatchObject({ kind: "note" })
  expect(note?.kind === "note" ? note.text : "").toMatch(/^Blocked, needs you: 2 tool calls \(Bash, Edit\).*Got6 could not ask you about them\.$/)
  expect(note?.kind === "note" ? note.text : "").not.toMatch(/terminal/)
  expect(out.at(-1)).toEqual({ kind: "status", status: "blocked" })
  expect(run([END], state).out.at(-1)).toEqual({ kind: "status", status: "idle" })
})

test("a failed turn leaves a note and goes idle", () => {
  const { out } = run([{ ...END, ok: false, text: null }])
  expect(out).toContainEqual({ kind: "note", text: "The agent's turn ended with an error." })
  expect(out.at(-1)).toEqual({ kind: "status", status: "idle" })
})

test("a resumed run keeps its session id and does not save it again", () => {
  expect(run([{ kind: "session", sessionId: "s1", model: null }], newRunState("s1")).out).toEqual([])
})

test("the exit note says what happened", () => {
  expect(exitNote(1, null)).toMatch(/^Its process stopped \(exit code 1\)\./)
  expect(exitNote(null, "ENOENT")).toMatch(/^Its process could not run \(ENOENT\)\./)
})

test("lines are split across chunks, CRLF trimmed, and an overlong line skipped whole", () => {
  const split = createLineSplitter(10)
  expect(split("ab")).toEqual([])
  expect(split("c\r\nde\n")).toEqual(["abc", "de"])
  expect(split("0123456789X")).toEqual([])
  expect(split("YZ\nok\n")).toEqual(["ok"])
  expect(split("0123456789\n")).toEqual(["0123456789"])
})

test("helpers: a start shows it running; its call's result ends a foreground one, a notice ends a background one", () => {
  const start = (helperId: string, toolUseId: string, background: boolean): RunInput => ({ kind: "helperStart", helperId, toolUseId, name: `Do ${helperId}`, background })
  const { out, state } = run([
    start("h1", "c1", false),
    start("h2", "c2", false),
    { kind: "helperUpdate", helperId: "h2", background: true, ended: false },
    { kind: "toolResults", toolUseIds: ["c1", "c2"] },
  ])
  expect(out).toEqual([
    { kind: "helper", helperId: "h1", name: "Do h1", running: true },
    { kind: "helper", helperId: "h2", name: "Do h2", running: true },
    { kind: "helper", helperId: "h1", name: "", running: false },
  ])
  const ended = run([{ kind: "helperUpdate", helperId: "h2", background: null, ended: true }, { kind: "helperUpdate", helperId: "h2", background: null, ended: true }], state)
  expect(ended.out).toEqual([{ kind: "helper", helperId: "h2", name: "", running: false }])
  expect(run([{ kind: "exited" }], state).out).toEqual([{ kind: "helper", helperId: "h2", name: "", running: false }])
})

test("helpers are capped per run; the oldest is dropped", () => {
  const inputs: RunInput[] = Array.from({ length: MAX_HELPERS + 1 }, (_, i) => ({ kind: "helperStart", helperId: `h${i}`, toolUseId: null, name: "x", background: true }))
  const { state, out } = run(inputs)
  expect(state.helpers.size).toBe(MAX_HELPERS)
  expect(out).toContainEqual({ kind: "helper", helperId: "h0", name: "", running: false })
})

test("a rate-limit warning or rejection leaves one note per change", () => {
  const { out } = run([
    { kind: "rateLimit", status: "allowed" },
    { kind: "rateLimit", status: "warning" },
    { kind: "rateLimit", status: "warning" },
    { kind: "rateLimit", status: "rejected" },
    { kind: "rateLimit", status: "allowed" },
  ])
  expect(out).toEqual([
    { kind: "note", text: RATE_WARNING_NOTE },
    { kind: "note", text: RATE_REJECTED_NOTE },
  ])
})

test("when Got6 answers permission prompts, a denial is a plain note and the agent goes idle", () => {
  const { out } = run([{ ...END, text: null, denied: [{ toolUseId: "t1", toolName: "Bash" }] }], newRunState(null, true))
  expect(out).toContainEqual({ kind: "note", text: "Denied: a tool call (Bash)." })
  expect(out.at(-1)).toEqual({ kind: "status", status: "idle" })
})

test("Talk: a draft grows within a message, starts over with the next, and goes on send, turn end and exit; it says nothing", () => {
  const grown = run([{ kind: "sent" }, { kind: "draft", text: "", fresh: true }, { kind: "draft", text: "Let me ", fresh: false }, { kind: "draft", text: "check.", fresh: false }])
  expect(grown.state.draft).toBe("Let me check.")
  expect(grown.out).toEqual([{ kind: "status", status: "working" }])
  const next = run([{ kind: "draft", text: "", fresh: true }, { kind: "draft", text: "Sure.", fresh: false }], grown.state)
  expect(next.state.draft).toBe("Sure.")
  expect(next.out).toEqual([])
  // The reply is the turn's own text, as before; the draft never becomes a reply.
  const ended = run([{ ...END, replyId: "r1", sessionId: "s1", text: "Sure. Done." }], next.state)
  expect(ended.state.draft).toBeNull()
  expect(ended.out.filter((out) => out.kind === "reply")).toEqual([{ kind: "reply", replyId: "r1", text: "Sure. Done.", sessionId: "s1" }])
  // A send while the turn runs keeps that turn's draft; after the turn ends a send starts with none.
  expect(run([{ kind: "sent" }], next.state).state.draft).toBe("Sure.")
  expect(run([{ kind: "sent" }], ended.state).state.draft).toBeNull()
  expect(run([{ kind: "exited" }], next.state).state.draft).toBeNull()
  // Bounded.
  const long = run([{ kind: "draft", text: "x".repeat(MAX_DRAFT + 10), fresh: true }, { kind: "draft", text: "more", fresh: false }])
  expect(long.state.draft).toHaveLength(MAX_DRAFT)
})

test("Talk: a send while the lead is busy is answered by a later turn; the busy turn's draft and reply are never its", () => {
  const draft = (text: string, fresh = false): RunInput => ({ kind: "draft", text, fresh })
  // Idle: the next turn answers it.
  expect(turnOfSend(run([{ kind: "sent" }]).state)).toBe(1)
  // Busy on an earlier message, which has written some of its answer.
  const busy = run([{ kind: "sent" }, draft("", true), draft("Earlier answer")])
  const sent = run([{ kind: "sent" }], busy.state).state
  const talk = turnOfSend(sent)
  expect(talk).toBe(2)
  expect(turnView(sent, talk)).toEqual({ draft: null, reply: null, done: false })
  expect(turnView(sent, 1).draft).toBe("Earlier answer")
  // The earlier turn ends first: its reply is not this one's.
  const earlier = run([draft(" is done."), { ...END, text: "Earlier answer is done." }], sent).state
  expect(turnView(earlier, talk)).toEqual({ draft: null, reply: null, done: false })
  expect(turnView(earlier, 1)).toEqual({ draft: null, reply: "Earlier answer is done.", done: true })
  // Then the turn that answers it: its draft, then its reply.
  const writing = run([draft("", true), draft("Sure. Two")], earlier).state
  expect(turnView(writing, talk)).toEqual({ draft: "Sure. Two", reply: null, done: false })
  const answered = run([{ ...END, text: "Sure. Two PRs are open." }], writing).state
  expect(turnView(answered, talk)).toEqual({ draft: null, reply: "Sure. Two PRs are open.", done: true })
  // A turn that wrote nothing ends with no reply.
  expect(turnView(run([{ kind: "sent" }, { ...END, text: "" }]).state, 1)).toEqual({ draft: null, reply: null, done: true })
  // Sent behind two others, or while the agent is on a turn of its own.
  expect(turnOfSend(run([{ kind: "sent" }, { kind: "sent" }, { kind: "sent" }]).state)).toBe(3)
  expect(turnOfSend(run([{ kind: "text", text: "A helper finished." }, { kind: "sent" }]).state)).toBe(2)
  // An exit forgets what was waiting.
  expect(run([{ kind: "sent" }, { kind: "exited" }]).state.waiting).toBe(0)
})
