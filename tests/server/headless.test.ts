import { expect, test } from "vitest"
import { TOOL_CALLS_BEFORE_NUDGE } from "../../src/server/engine/stepNudge.js"
import { createLineSplitter, exitNote, MAX_DRAFT, MAX_HELPERS, newRunState, RATE_WARNING_NOTE, KEPT_TURNS, markOfSend, settleAfter, SETTLE_BY_ID_MS, SETTLE_MS, stepRun, turnView, type RunInput, type RunOutput, type RunState } from "../../src/server/engine/headless.js"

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

test("a start that failed with ENOENT names the missing folder or program and how to fix it", () => {
  const start = { program: "claude", folder: "C:/work/garden", folderMissing: false, installHint: "Install Claude Code (irm https://claude.ai/install.ps1 | iex), then check again in Setup." }
  expect(exitNote(null, "ENOENT", start)).toBe("Its process could not start: claude was not found on PATH. Install Claude Code (irm https://claude.ai/install.ps1 | iex), then check again in Setup. A message resumes its session.")
  expect(exitNote(null, "ENOENT", { ...start, installHint: null })).toContain("Install claude, then try again.")
  expect(exitNote(null, "ENOENT", { ...start, folderMissing: true })).toBe("Its process could not start: its folder C:/work/garden does not exist.")
  expect(exitNote(null, "EACCES", start)).toMatch(/^Its process could not run \(EACCES\)\./)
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

test("a rate-limit warning leaves one note per change; a refusal says nothing until the turn ends on it", () => {
  const { out } = run([
    { kind: "rateLimit", status: "allowed" },
    { kind: "rateLimit", status: "warning" },
    { kind: "rateLimit", status: "warning" },
    { kind: "rateLimit", status: "rejected" },
    { kind: "rateLimit", status: "allowed" },
  ])
  expect(out).toEqual([{ kind: "note", text: RATE_WARNING_NOTE }])
})

test("a turn that ends on a refusal tells the limit and its reset before the idle status", () => {
  const { out, state } = run([{ kind: "sent" }, { kind: "rateLimit", status: "rejected", resetsAt: 5_000, window: "fiveHour" }, { ...END, text: null, ok: false }])
  const kinds = out.map((one) => one.kind)
  expect(out).toContainEqual({ kind: "limit", sessionId: END.sessionId ?? null, resetsAt: 5_000, window: "fiveHour" })
  expect(kinds.lastIndexOf("limit")).toBe(kinds.length - 2)
  expect(out.at(-1)).toEqual({ kind: "status", status: "idle" })
  expect(out).not.toContainEqual({ kind: "note", text: "The agent's turn ended with an error." })
  // The next turn works, so a later error is not taken for the limit.
  const later = run([{ kind: "sent" }, END, { kind: "sent" }, { ...END, ok: false }], state)
  expect(later.out.some((one) => one.kind === "limit")).toBe(false)
})

test("without a reset in the refusal, the plan's full windows tell it: the later one", () => {
  const full = { usedPercentage: 100, resetsAt: 10 }
  const { out } = run([{ kind: "limits", limits: { fiveHour: full, sevenDay: { ...full, resetsAt: 99 } } }, { kind: "rateLimit", status: "rejected" }, { ...END, ok: false }])
  expect(out).toContainEqual(expect.objectContaining({ kind: "limit", resetsAt: 99_000, window: "sevenDay" }))
})

test("when Got6 answers permission prompts, a denial is a plain note and the agent goes idle", () => {
  const { out } = run([{ ...END, text: null, denied: [{ toolUseId: "t1", toolName: "Bash" }] }], newRunState(null, true))
  expect(out).toContainEqual({ kind: "note", text: "One of this agent's tool calls (Bash) was denied." })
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

// Talk mode: which turn answers a message. Steps a run and keeps the mark each send returns, as the engine does.
function talkRun(state: RunState = newRunState()) {
  return {
    get state() {
      return state
    },
    step(...inputs: RunInput[]) {
      state = run(inputs, state).state
    },
    send(id?: string) {
      state = run([{ kind: "sent", ...(id === undefined ? {} : { id }) }], state).state
      return markOfSend(state, id)
    },
    view: (mark: ReturnType<typeof markOfSend>) => turnView(state, mark),
  }
}
const draft = (text: string, fresh = false): RunInput => ({ kind: "draft", text, fresh })
const ends = (text: string, answered?: string[]): RunInput => ({ ...END, text, ...(answered ? { answered } : {}) })
const NOT_YET = { draft: null, reply: null, done: false }
const NOTHING = { draft: null, reply: null, done: true }

test("Talk, counted: a send while the lead is busy is answered by a later turn; the busy turn's draft and reply are never its", () => {
  expect(talkRun().send().turn).toBe(1)
  const lead = talkRun()
  const earlier = lead.send()
  lead.step(draft("", true), draft("Earlier answer"))
  const talk = lead.send()
  expect(talk.turn).toBe(2)
  expect(lead.view(talk)).toEqual(NOT_YET)
  expect(lead.view(earlier).draft).toBe("Earlier answer")
  // The earlier turn ends first: its reply is not this one's.
  lead.step(draft(" is done."), ends("Earlier answer is done."))
  expect(lead.view(talk)).toEqual(NOT_YET)
  expect(lead.view(earlier)).toEqual({ draft: null, reply: "Earlier answer is done.", done: true })
  // Then the turn that answers it: its draft, then its reply.
  lead.step(draft("", true), draft("Sure. Two"))
  expect(lead.view(talk)).toEqual({ draft: "Sure. Two", reply: null, done: false })
  lead.step(ends("Sure. Two PRs are open."))
  expect(lead.view(talk)).toEqual({ draft: null, reply: "Sure. Two PRs are open.", done: true })
  // A turn that wrote nothing ends with no reply; sent behind two others; sent while the agent is on a turn of its own.
  const quiet = talkRun()
  const mark = quiet.send()
  quiet.step(ends(""))
  expect(quiet.view(mark)).toEqual(NOTHING)
  const queued = talkRun()
  queued.send()
  queued.send()
  expect(queued.send().turn).toBe(3)
  expect(talkRun(run([{ kind: "text", text: "A helper finished." }]).state).send().turn).toBe(2)
})

test("Talk, counted: a send folded into the running turn never gets a later message's reply; quiet after the turn settles the count", () => {
  const lead = talkRun()
  lead.send()
  lead.step(draft("", true), draft("Checking"))
  // Sent mid-turn; the agent folds it into the running turn, so one turn ends for two sends.
  const folded = lead.send()
  lead.step(ends("Checked both."))
  expect(lead.state.waiting).toBe(1)
  expect(settleAfter(lead.state)).toBe(SETTLE_MS)
  expect(lead.view(folded)).toEqual(NOT_YET)
  // Quiet: nothing more comes for it. Talk says nothing for it rather than guess.
  lead.step({ kind: "settled" })
  expect(lead.state.waiting).toBe(0)
  expect(settleAfter(lead.state)).toBeNull()
  expect(lead.view(folded)).toEqual(NOTHING)
  // The count is right again: the next message gets its own reply, and the folded one never gets it.
  const next = lead.send()
  lead.step(draft("", true), draft("Next answer."), ends("Next answer."))
  expect(lead.view(next)).toEqual({ draft: null, reply: "Next answer.", done: true })
  expect(lead.view(folded)).toEqual(NOTHING)
  // Settling waits while a turn runs.
  const busy = talkRun()
  busy.send()
  busy.step({ kind: "settled" })
  expect(busy.state.waiting).toBe(1)
  expect(settleAfter(busy.state)).toBeNull()
})

test("Talk, by id: each message gets the reply of the turn that answered it, folded or queued; never another's", () => {
  const lead = talkRun()
  const first = lead.send("a")
  // Before the agent reports any id, it is counted; the first frame with an id switches to ids.
  expect(lead.state.byId).toBe("unknown")
  lead.step({ kind: "answering", ids: ["a"] }, draft("", true), draft("Looking"))
  expect(lead.state.byId).toBe("yes")
  const folded = lead.send("b")
  expect(lead.view(folded)).toEqual(NOT_YET)
  expect(lead.view(first).draft).toBe("Looking")
  // Picked up between tool calls: the turn answers b from now on; what it wrote before was for a.
  lead.step({ kind: "answering", ids: ["b"] })
  expect(lead.view(folded)).toEqual(NOT_YET)
  lead.step(draft("", true), draft("Both done. B"))
  expect(lead.view(folded).draft).toBe("Both done. B")
  // One turn ends for both: each finds the reply, and nothing waits.
  lead.step(ends("Both done. B is fixed.", ["a", "b"]))
  expect(lead.view(folded)).toEqual({ draft: null, reply: "Both done. B is fixed.", done: true })
  expect(lead.view(first)).toEqual({ draft: null, reply: "Both done. B is fixed.", done: true })
  expect(settleAfter(lead.state)).toBeNull()
  // Queued behind a busy turn: only its own turn counts, even when it ends after another.
  const busy = lead.send("c")
  lead.step({ kind: "answering", ids: ["c"] }, draft("", true), draft("C is"))
  const talk = lead.send("d")
  expect(lead.view(talk)).toEqual(NOT_YET)
  lead.step(ends("C is done.", ["c"]))
  expect(lead.view(talk)).toEqual(NOT_YET)
  expect(settleAfter(lead.state)).toBe(SETTLE_BY_ID_MS)
  lead.step({ kind: "answering", ids: ["d"] }, draft("", true), draft("D."), ends("D.", ["d"]))
  expect(lead.view(talk)).toEqual({ draft: null, reply: "D.", done: true })
  expect(lead.view(busy).reply).toBe("C is done.")
  // A message that never gets an answer (the agent dropped it): settling ends the wait with nothing.
  const dropped = lead.send("e")
  lead.step(ends("", []))
  lead.step({ kind: "settled" })
  expect(lead.view(dropped)).toEqual(NOTHING)
})

test("Talk: an agent that takes ids but reports none is counted; the last few turns' replies are kept", () => {
  const old = talkRun()
  const mark = old.send("a")
  old.step(ends("Fine."))
  expect(old.state.byId).toBe("no")
  expect(old.view(mark)).toEqual({ draft: null, reply: "Fine.", done: true })
  // A poll that comes late still finds its reply after the next turns ended.
  const lead = talkRun()
  const marks = Array.from({ length: KEPT_TURNS }, (_, index) => {
    const sent = lead.send()
    lead.step(ends(`Reply ${index + 1}.`))
    return sent
  })
  expect(lead.view(marks[0])).toEqual({ draft: null, reply: "Reply 1.", done: true })
  lead.send()
  lead.step(ends("One more."))
  expect(lead.view(marks[0])).toEqual(NOTHING)
  expect(lead.view(marks[1]).reply).toBe("Reply 2.")
  // An exit ends every wait.
  expect(run([{ kind: "sent" }, { kind: "exited" }]).state.waiting).toBe(0)
})

test("a message steered into a running turn is taken once, and the turn's end answers every message it holds", () => {
  const started = run([{ kind: "sent", id: "a" }, { kind: "answering", ids: ["a"] }, { kind: "sent", id: "b" }])
  expect(started.out.filter((one) => one.kind === "taken")).toEqual([{ kind: "taken", ids: ["a"] }])
  const steered = run([{ kind: "answering", ids: ["a", "b"] }], started.state)
  expect(steered.out).toEqual([{ kind: "taken", ids: ["b"] }])
  const ended = run([{ ...END, replyId: "t1" }], steered.state)
  expect(ended.state.ended.at(-1)).toMatchObject({ ids: ["a", "b"], reply: "Done." })
  expect(ended.state.unanswered).toEqual([])
  expect(turnView(ended.state, { sent: 2, turn: 1, id: "b" })).toEqual({ draft: null, reply: "Done.", done: true })
})

test("an end that gives up on a refused message leaves it unanswered, never taken, and does not turn the run to counting", () => {
  const { state, out } = run([{ kind: "sent", id: "a" }, { ...END, ok: false, text: null, dropped: ["a"] }])
  expect(out.filter((one) => one.kind === "taken")).toEqual([])
  expect(state.unanswered).toEqual([])
  expect(state.byId).toBe("unknown")
})

test("live context readings and a compaction pass through unchanged and do not change the state", () => {
  const { out, state } = run([{ kind: "contextLive", tokens: 5, windowSize: 10, compactAt: 9 }, { kind: "compaction", phase: "started" }, { kind: "compaction", phase: "ended" }])
  expect(out).toEqual([{ kind: "contextLive", tokens: 5, windowSize: 10, compactAt: 9 }, { kind: "compaction", phase: "started" }, { kind: "compaction", phase: "ended" }])
  expect(state).toEqual(run([]).state)
})

test("a text before a tool call becomes the turn's update, never its reply or Talk's draft; the turn's end clears it first", () => {
  const started = run([{ kind: "sent" }, { kind: "text", text: "Checking the beds." }, { kind: "toolStart" }, { kind: "toolStart" }])
  expect(started.out.filter((one) => one.kind === "update")).toEqual([{ kind: "update", text: "Checking the beds." }])
  expect(started.out.some((one) => one.kind === "reply")).toBe(false)
  const mark = markOfSend(newRunState())
  expect(turnView(started.state, { ...mark, sent: 1, turn: 1 })).toEqual({ draft: null, reply: null, done: false })
  const ended = run([{ kind: "text", text: "Done." }, END], started.state)
  expect(ended.out.findIndex((one) => one.kind === "update" && one.text === null)).toBeLessThan(ended.out.findIndex((one) => one.kind === "reply"))
  expect(ended.out.filter((one) => one.kind === "reply")).toEqual([{ kind: "reply", replyId: "r1", text: "Done.", sessionId: "s1" }])
  expect(ended.state.update).toBeNull()
})

test("a final text with no tool call after it, such as (quiet), is never an update; an exit clears one", () => {
  const quiet = run([{ kind: "sent" }, { kind: "text", text: "(quiet)" }, { ...END, text: "(quiet)" }])
  expect(quiet.out.some((one) => one.kind === "update")).toBe(false)
  const crashed = run([{ kind: "sent" }, { kind: "text", text: "Looking." }, { kind: "toolStart" }, { kind: "exited" }])
  expect(crashed.out.filter((one) => one.kind === "update")).toEqual([{ kind: "update", text: "Looking." }, { kind: "update", text: null }])
  expect(run([{ kind: "sent" }, { kind: "toolStart" }]).out.some((one) => one.kind === "update")).toBe(false)
})

test("the files a turn wrote ride on its reply, once each, and the next turn starts with none", () => {
  const first = run([{ kind: "sent" }, { kind: "wrote", paths: ["/w/plan.md", "/w/a.ts"] }, { kind: "wrote", paths: ["/w/plan.md"] }, END])
  expect(first.out.find((one) => one.kind === "reply")).toEqual({ kind: "reply", replyId: "r1", sessionId: "s1", text: "Done.", wrote: ["/w/plan.md"] })
  const second = run([{ kind: "sent" }, { ...END, replyId: "r2" }], first.state)
  expect(second.out.find((one) => one.kind === "reply")).toEqual({ kind: "reply", replyId: "r2", sessionId: "s1", text: "Done." })
})
