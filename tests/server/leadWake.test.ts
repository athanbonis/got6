import { expect, test } from "vitest"
import type { AgentStatus, Message } from "../../src/shared/types.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { Guarded, RunFresh } from "../../src/server/engine/freshGuard.js"
import { createLeadWake, EXCERPT_CHARS, HELD_STALL_MS, SEEN_WINDOW_MS, WAKE_VERSION, heldLine, INLINE_REPLIES, NUDGE_GAP_MS, NUDGES_PER_HOUR, nudgeAllowed, nudgeText, ownerLastAt, QUIET_LINE, parseWakeState, repliesForLead, replyExcerpt, type LeadWakeDeps, type WakeState } from "../../src/server/lead/leadWake.js"
import type { SendOutcome } from "../../src/server/engine/sendPath.js"
import { notebookAsk, TAKEOVER_LINE } from "../../src/server/handover/handoverText.js"
import { retryPrompt } from "../../src/server/gates/gatePrompt.js"
import { NUDGE_TEXT } from "../../src/server/agentTools/stallWatch.js"
import { STEPS_NUDGE_TEXT } from "../../src/server/engine/stepNudge.js"

const SNAP: EngineSnapshot = {
  spaces: [
    { id: "w1", label: "api" },
    { id: "desk", label: "Lead desk" },
  ],
  agents: [
    { paneId: "p1", tabId: "t1", workspaceId: "w1", name: "alpha", agentType: "claude", status: "idle", sessionId: "s1", cwd: "C:/api" },
    { paneId: "p2", tabId: "t2", workspaceId: "w1", name: "beta", agentType: "claude", status: "idle", sessionId: "s2", cwd: "C:/api" },
    { paneId: "p3", tabId: "t3", workspaceId: "w1", name: "gamma", agentType: "claude", status: "idle", sessionId: "s3", cwd: "C:/api" },
    { paneId: "lead", tabId: "t4", workspaceId: "desk", name: "Boss", agentType: "claude", status: "idle", sessionId: "s4", cwd: "C:/desk" },
  ],
}

const DIGEST = "status: done\nPR: none\ntests: ok\nchanged: none\nopen question: none"
// The nudge for replies that end with the default digest block.
const woke = (...names: string[]): string => [...names.map((name) => `${name} replied:\n${DIGEST}`), "read_reply only if you need a full reply.", QUIET_LINE].join("\n")

const reply = (paneId: string, agentName: string, at: string, extra: Partial<Message> = {}): Message => ({ kind: "reply", id: `r-${paneId}-${at}`, workspaceId: "w1", paneId, agentName, agentType: "claude", at, text: "Done.\n\nDigest:\nstatus: done\nPR: none\ntests: ok\nchanged: none\nopen question: none", transcriptPath: "", ...extra }) as Message

test("the first reply after an answer was delivered counts, once, even if the owner prompted the agent", () => {
  const messages = [
    reply("p1", "alpha", "2026-11-30T10:00:00Z"),
    { kind: "prompt", id: "q1", workspaceId: "w1", paneId: "p1", agentName: "alpha", agentType: "claude", at: "2026-11-30T10:01:00Z", text: "Go.", queued: false } as Message,
    reply("p1", "alpha", "2026-11-30T10:03:00Z"),
    reply("p1", "alpha", "2026-11-30T10:04:00Z"),
  ]
  const answered = [{ paneId: "p1", at: "2026-11-30T10:02:00Z" }]
  expect(repliesForLead(messages, "", new Map(), answered).map((one) => one.at)).toEqual(["2026-11-30T10:03:00Z"])
  // Already seen (a reload): nothing again.
  expect(repliesForLead(messages, "2026-11-30T10:03:00Z", new Map(), answered)).toEqual([])
})

test("nudge text names who replied and adds any notices", () => {
  expect(nudgeText([{ name: "alpha", excerpt: DIGEST }, { name: "beta", excerpt: null }], ["A notice."])).toBe(`alpha replied:\n${DIGEST}\nbeta replied; read_reply to see it.\nread_reply only if you need a full reply.\nA notice.\n${QUIET_LINE}`)
  expect(nudgeText(["alpha"])).toBe(`alpha replied; read_reply to see it.\n${QUIET_LINE}`)
  expect(nudgeText(["alpha", "beta"], ["Queued message to gamma dropped: it ended."])).toBe(`alpha, beta replied; read_reply to see it.\nQueued message to gamma dropped: it ended.\n${QUIET_LINE}`)
})

test("the nudge shows a reply's digest block, else its text cut short; past the inline cap replies are only named", () => {
  expect(replyExcerpt(`Long work.\n\nDigest:\n${DIGEST}`)).toBe(DIGEST)
  expect(replyExcerpt("  Short answer.  ")).toBe("Short answer.")
  const long = "x".repeat(EXCERPT_CHARS + 50)
  expect(replyExcerpt(long)).toBe(`${"x".repeat(EXCERPT_CHARS)} [cut]`)
  const many = Array.from({ length: INLINE_REPLIES + 1 }, (_, index) => ({ name: `a${index}`, excerpt: "ok" }))
  expect(nudgeText(many)).toContain(`a${INLINE_REPLIES} replied; read_reply to see it.`)
  expect(nudgeText(many).match(/replied:/g)).toHaveLength(INLINE_REPLIES)
})

const prompt = (paneId: string, at: string, extra: Partial<Message> = {}): Message => ({ kind: "prompt", id: `q-${paneId}-${at}`, workspaceId: "w1", paneId, agentName: "x", agentType: "claude", at, text: "Go.", queued: false, ...extra }) as Message

test("every reply after the lead's prompt counts, interim ones too, until the owner prompts", () => {
  const messages = [
    reply("p1", "alpha", "2026-11-30T09:00:00Z"),
    prompt("p1", "2026-11-30T10:00:00Z", { lead: "Boss" }),
    reply("p1", "alpha", "2026-11-30T10:01:00Z", { interim: true }),
    prompt("p1", "2026-11-30T10:01:30Z", { command: true }),
    reply("p1", "alpha", "2026-11-30T10:02:00Z"),
    prompt("p1", "2026-11-30T10:03:00Z"),
    reply("p1", "alpha", "2026-11-30T10:04:00Z"),
    reply("p2", "beta", "2026-11-30T10:05:00Z"),
  ]
  expect(repliesForLead(messages, "").map((one) => one.at)).toEqual(["2026-11-30T10:01:00Z", "2026-11-30T10:02:00Z"])
  expect(repliesForLead(messages, "2026-11-30T10:01:00Z").map((one) => one.at)).toEqual(["2026-11-30T10:02:00Z"])
  // A send that may have arrived but was not stored still counts.
  expect(repliesForLead(messages, "", new Map([["p2", "2026-11-30T10:04:30Z"]])).map((one) => one.at)).toContain("2026-11-30T10:05:00Z")
})

test("at most one nudge a minute and the hourly cap", () => {
  expect(nudgeAllowed([], 0)).toBe(true)
  expect(nudgeAllowed([1_000], 1_000 + NUDGE_GAP_MS - 1)).toBe(false)
  expect(nudgeAllowed([1_000], 1_000 + NUDGE_GAP_MS)).toBe(true)
  const full = Array.from({ length: NUDGES_PER_HOUR }, (_, index) => index * NUDGE_GAP_MS)
  expect(nudgeAllowed(full, NUDGES_PER_HOUR * NUDGE_GAP_MS)).toBe(false)
})

test("the hourly cap only counts nudges since the owner last typed to the lead", () => {
  const full = Array.from({ length: NUDGES_PER_HOUR }, (_, index) => index * NUDGE_GAP_MS)
  const now = NUDGES_PER_HOUR * NUDGE_GAP_MS
  expect(nudgeAllowed(full, now, NUDGE_GAP_MS)).toBe(true)
  // The minute's gap still holds.
  expect(nudgeAllowed(full, full.at(-1)! + 1, now)).toBe(false)
})

test("the owner's last message to the lead: not Got6's notes, the lead's sends or commands", () => {
  const messages = [
    prompt("lead", "2026-12-03T10:00:00Z"),
    prompt("lead", "2026-12-03T10:05:00Z", { source: "got6", noteKind: "wake" }),
    prompt("lead", "2026-12-03T10:06:00Z", { command: true }),
    prompt("p1", "2026-12-03T10:07:00Z"),
  ]
  expect(ownerLastAt(messages, "lead")).toBe(Date.parse("2026-12-03T10:00:00Z"))
  expect(ownerLastAt([], "lead")).toBe(-Infinity)
})

test("past 20 nudges in an hour, a reply after a card answer still wakes the lead once the owner has typed to it", async () => {
  const base = Date.parse("2026-12-03T10:00:00Z")
  const answered: { paneId: string; at: string }[] = []
  const { wake, messages, sends, tick, later } = setup({ answered: () => answered })
  later(base)
  for (let index = 0; index < NUDGES_PER_HOUR; index++) {
    const at = new Date(base + (index + 1) * NUDGE_GAP_MS).toISOString()
    wake.tasked("p1", at)
    messages.push(reply("p1", "alpha", new Date(base + (index + 1) * NUDGE_GAP_MS + 1).toISOString()))
    later(NUDGE_GAP_MS)
    await tick()
  }
  expect(sends).toHaveLength(NUDGES_PER_HOUR)
  // The cap holds the next one.
  later(NUDGE_GAP_MS)
  answered.push({ paneId: "p2", at: new Date(base + 21 * NUDGE_GAP_MS).toISOString() })
  messages.push(reply("p2", "beta", new Date(base + 21 * NUDGE_GAP_MS + 1).toISOString()))
  await tick()
  expect(sends).toHaveLength(NUDGES_PER_HOUR)
  // The owner types to the lead: it goes.
  messages.push(prompt("lead", new Date(base + 21 * NUDGE_GAP_MS + 2).toISOString()))
  later(1000)
  await tick()
  expect(sends.at(-1)?.text).toBe(woke("beta"))
})

function setup(change: Partial<LeadWakeDeps> = {}) {
  const messages: Message[] = []
  const sends: { paneId: string; text: string }[] = []
  const tags: string[] = []
  let snapshot = structuredClone(SNAP)
  let paused = false
  let now = 0
  let answer: SendOutcome | null = null
  const runs: string[] = []
  const run: RunFresh = async <T,>(work: (fresh: EngineSnapshot) => Promise<T>): Promise<Guarded<T>> => {
    runs.push("held")
    return { ok: true, value: await work(structuredClone(snapshot)) }
  }
  const deps: LeadWakeDeps = {
    run,
    lead: () => ({ paneId: "lead", workspaceId: "desk", paused }),
    isIdle: (agent) => agent.status === "idle",
    messages: () => messages,
    send: async (lead, text, tag) => {
      sends.push({ paneId: lead.paneId, text })
      tags.push(tag.kind)
      return answer ?? { ok: true, message: reply(lead.paneId, lead.name, "x") }
    },
    now: () => now,
    ...change,
  }
  const wake = createLeadWake(deps)
  return {
    wake,
    messages,
    sends,
    tags,
    runs,
    tick: () => wake.check(snapshot),
    setLead: (status: AgentStatus) => (snapshot = { ...snapshot, agents: snapshot.agents.map((agent) => (agent.paneId === "lead" ? { ...agent, status } : agent)) }),
    setAgent: (paneId: string, status: AgentStatus) => (snapshot = { ...snapshot, agents: snapshot.agents.map((agent) => (agent.paneId === paneId ? { ...agent, status } : agent)) }),
    setPaused: (value: boolean) => (paused = value),
    later: (ms: number) => (now += ms),
    setAnswer: (value: SendOutcome) => (answer = value),
  }
}

test("a tasked agent's reply nudges an idle lead once, under the guard", async () => {
  const { wake, messages, sends, runs, tags, tick } = setup()
  wake.tasked("p1", "2026-11-30T10:00:00Z")
  await tick()
  expect(sends).toEqual([])
  messages.push(reply("p1", "alpha", "2026-11-30T10:05:00Z"))
  await tick()
  await tick()
  expect(sends).toEqual([{ paneId: "lead", text: woke("alpha") }])
  expect(runs).toEqual(["held"])
  expect(tags).toEqual(["wake"])
})

test("an interim progress reply is stored but does not wake; a question without a block does", async () => {
  const { wake, messages, sends, tick } = setup()
  wake.tasked("p1", "2026-11-30T10:00:00Z")
  wake.tasked("p2", "2026-11-30T10:00:00Z")
  messages.push(reply("p1", "alpha", "2026-11-30T10:05:00Z", { text: "Reading the files now.", interim: true } as Partial<Message>))
  await tick()
  expect(sends).toEqual([])
  expect(messages.some((message) => message.kind === "reply" && message.paneId === "p1")).toBe(true)
  messages.push(reply("p2", "beta", "2026-11-30T10:06:00Z", { text: "Which database should I use?" } as Partial<Message>))
  await tick()
  expect(sends).toEqual([{ paneId: "lead", text: `beta replied:\nWhich database should I use?\nread_reply only if you need a full reply.\n${QUIET_LINE}` }])
})

test("never for agents the lead didn't task, nor the lead's own replies", async () => {
  const { wake, messages, sends, tick } = setup()
  wake.tasked("lead", "2026-11-30T10:00:00Z")
  messages.push(reply("p2", "beta", "2026-11-30T10:05:00Z"), reply("lead", "Boss", "2026-11-30T10:06:00Z"))
  await tick()
  expect(sends).toEqual([])
})

test("a busy lead gets one nudge naming every reply when it goes idle, then a minute's gap", async () => {
  const { wake, messages, sends, tick, setLead, later } = setup()
  setLead("working")
  wake.tasked("p1", "2026-11-30T10:00:00Z")
  wake.tasked("p2", "2026-11-30T10:00:00Z")
  messages.push(reply("p1", "alpha", "2026-11-30T10:05:00Z"), reply("p2", "beta", "2026-11-30T10:06:00Z"))
  await tick()
  expect(sends).toEqual([])
  setLead("idle")
  await tick()
  expect(sends).toEqual([{ paneId: "lead", text: woke("alpha", "beta") }])
  wake.tasked("p3", "2026-11-30T10:07:00Z")
  messages.push(reply("p3", "gamma", "2026-11-30T10:08:00Z"))
  later(NUDGE_GAP_MS - 1)
  await tick()
  expect(sends).toHaveLength(1)
  later(1)
  await tick()
  expect(sends[1]?.text).toBe(woke("gamma"))
})

test("a paused lead is not nudged, and replies from then are not held for later", async () => {
  const { wake, messages, sends, tick, setPaused } = setup()
  setPaused(true)
  wake.tasked("p1", "2026-11-30T10:00:00Z")
  messages.push(reply("p1", "alpha", "2026-11-30T10:05:00Z"))
  wake.notice("dropped")
  await tick()
  setPaused(false)
  await tick()
  expect(sends).toEqual([])
})

test("a definite refusal keeps the nudge; a plain failure is never typed again", async () => {
  const { wake, messages, sends, tick, setAnswer, later } = setup()
  wake.tasked("p1", "2026-11-30T10:00:00Z")
  messages.push(reply("p1", "alpha", "2026-11-30T10:05:00Z"))
  setAnswer({ ok: false, status: 409, error: "agent_blocked" })
  await tick()
  setAnswer({ ok: false, status: 502, error: "engine_failed" })
  await tick()
  later(NUDGE_GAP_MS * 10)
  await tick()
  expect(sends).toHaveLength(2)
})

test("a busy guard types nothing; the next poll tries again", async () => {
  let free = false
  const { wake, messages, sends } = setup({ run: async (work) => (free ? { ok: true, value: await work(structuredClone(SNAP)) } : { ok: false, error: "busy" }) })
  wake.tasked("p1", "2026-11-30T10:00:00Z")
  messages.push(reply("p1", "alpha", "2026-11-30T10:05:00Z"))
  await wake.check(SNAP)
  expect(sends).toEqual([])
  free = true
  await wake.check(SNAP)
  expect(sends).toHaveLength(1)
})

test("an interim reply wakes the lead, and so does a later reply to the same task", async () => {
  const { messages, sends, tick, later } = setup()
  await tick() // the restart check runs before these messages
  messages.push(prompt("p1", "2026-11-30T10:00:00Z", { lead: "Boss" }), reply("p1", "alpha", "2026-11-30T10:01:00Z", { interim: true }))
  await tick()
  expect(sends).toEqual([{ paneId: "lead", text: woke("alpha") }])
  messages.push(reply("p1", "alpha", "2026-11-30T10:11:00Z"))
  later(NUDGE_GAP_MS)
  await tick()
  expect(sends).toHaveLength(2)
})

test("after a restart, the lead's stored prompts still count; old replies are not sent again", async () => {
  const messages: Message[] = [prompt("p1", "2026-11-30T10:00:00Z", { lead: "Boss" }), reply("p1", "alpha", "2026-11-30T10:01:00Z")]
  const sends: string[] = []
  const wake = createLeadWake({
    run: async (work) => ({ ok: true, value: await work(structuredClone(SNAP)) }),
    lead: () => ({ paneId: "lead", workspaceId: "desk", paused: false }),
    isIdle: () => true,
    messages: () => messages,
    send: async (_lead, text) => {
      sends.push(text)
      return { ok: true, message: reply("lead", "Boss", "x") }
    },
    now: () => Date.parse("2026-11-30T10:02:00Z"),
  })
  await wake.check(SNAP)
  expect(sends).toEqual([])
  messages.push(reply("p1", "alpha", "2026-11-30T10:03:00Z"))
  await wake.check(SNAP)
  expect(sends).toEqual([woke("alpha")])
})

test("once the owner prompts the agent, its replies no longer wake the lead", async () => {
  const { messages, sends, tick } = setup()
  messages.push(prompt("p1", "2026-11-30T10:00:00Z", { lead: "Boss" }), prompt("p1", "2026-11-30T10:01:00Z"), reply("p1", "alpha", "2026-11-30T10:02:00Z"))
  await tick()
  expect(sends).toEqual([])
})

test("a nudge with only notices is stored as a notice", async () => {
  const { wake, sends, tags, tick } = setup()
  wake.notice("Queued message to alpha dropped.")
  await tick()
  expect(sends).toHaveLength(1)
  expect(tags).toEqual(["notice"])
})

function questionsSetup() {
  const waiting = [
    { id: "q1", line: "alpha in api asks: Which DB?", told: null as string | null },
    { id: "q2", line: "beta in api asks: Rebase?", told: null as string | null },
  ]
  const marks: [string[], string | null][] = []
  const questions: NonNullable<LeadWakeDeps["questions"]> = {
    waiting: () => waiting.filter((question) => question.told === null),
    mark: async (ids, at) => {
      marks.push([[...ids], at])
      for (const question of waiting) if (ids.includes(question.id)) question.told = at
    },
  }
  return { marks, ...setup({ questions }) }
}

test("agents' questions go to an idle lead in one Got6 note, marked before typing, once", async () => {
  const { sends, tags, marks, tick, later } = questionsSetup()
  await tick()
  expect(sends).toEqual([{ paneId: "lead", text: `alpha in api asks: Which DB?\nbeta in api asks: Rebase?\nAnswer each yourself with send_task, or ask the owner with decide and real options.\n${QUIET_LINE}` }])
  expect(tags).toEqual(["question"])
  expect(marks.map(([ids, at]) => [ids, at === null])).toEqual([[["q1", "q2"], false]])
  later(NUDGE_GAP_MS)
  await tick()
  expect(sends).toHaveLength(1)
})

test("a question waits while the lead is busy or paused, and is typed again only after a send that surely failed", async () => {
  const { sends, marks, tick, later, setLead, setPaused, setAnswer } = questionsSetup()
  setPaused(true)
  await tick()
  setPaused(false)
  setLead("working")
  await tick()
  expect(sends).toEqual([])
  setLead("idle")
  setAnswer({ ok: false, status: 409, error: "busy" })
  await tick()
  expect(marks.map(([, at]) => at === null)).toEqual([false, true])
  setAnswer({ ok: false, status: 502, error: "maybe" })
  await tick()
  later(NUDGE_GAP_MS)
  await tick()
  // A 502 may have reached the lead: never typed again.
  expect(sends).toHaveLength(2)
  expect(marks.at(-1)?.[1]).not.toBeNull()
})

test("a reply stored late with an earlier time than one already seen still wakes the lead, once", async () => {
  const { wake, messages, sends, tick, setLead, later } = setup()
  wake.tasked("p1", "2026-11-30T10:00:00Z")
  wake.tasked("p2", "2026-11-30T10:00:00Z")
  setLead("working")
  messages.push(reply("p1", "alpha", "2026-11-30T10:09:00Z"))
  await tick()
  // Arrives mid-turn, timed before alpha's.
  messages.push(reply("p2", "beta", "2026-11-30T10:05:00Z"))
  await tick()
  setLead("idle")
  await tick()
  expect(sends).toEqual([{ paneId: "lead", text: woke("alpha", "beta") }])
  later(NUDGE_GAP_MS * 2)
  await tick()
  expect(sends).toHaveLength(1)
})

test("held replies survive a restart, and are delivered once", async () => {
  let saved = null as WakeState | null
  const state = (): LeadWakeDeps["state"] => ({ initial: saved, save: (next) => (saved = structuredClone(next)) })
  const messages = [prompt("p1", "2026-11-30T10:00:00Z", { lead: "Boss" }), reply("p1", "alpha", "2026-11-30T10:05:00Z")]
  const first = setup({ state: state() })
  first.messages.push(...messages)
  first.setLead("working")
  await first.tick()
  expect(first.sends).toEqual([])
  expect(saved?.names).toEqual(["alpha"])
  expect(saved?.replies).toEqual({ alpha: "r-p1-2026-11-30T10:05:00Z" })
  // Restart: a new wake with the saved state, and no memory of the reply.
  const second = setup({ state: state() })
  second.messages.push(...messages)
  await second.tick()
  expect(second.sends).toEqual([{ paneId: "lead", text: woke("alpha") }])
  expect(saved?.names).toEqual([])
  expect(saved?.replies).toEqual({})
  // Restart again: it is not delivered twice.
  const third = setup({ state: state() })
  third.messages.push(...messages)
  third.later(NUDGE_GAP_MS)
  await third.tick()
  expect(third.sends).toEqual([])
})

test("saved state keeps the held replies' ids and drops broken ones", () => {
  expect(parseWakeState({ since: "x", replies: { alpha: "r1", beta: 3 } })?.replies).toEqual({ alpha: "r1" })
  expect(parseWakeState({ since: "x" })?.replies).toBeUndefined()
})

test("a held notice survives a restart", async () => {
  let saved = null as WakeState | null
  const first = setup({ state: { initial: null, save: (next) => (saved = structuredClone(next)) } })
  first.wake.notice("Queued message to gamma dropped: it ended.")
  const second = setup({ state: { initial: saved, save: () => undefined } })
  await second.tick()
  expect(second.sends[0]?.text).toBe(`Queued message to gamma dropped: it ended.\n${QUIET_LINE}`)
})

test("lead prompt, watchdog nudge, then a reply ending in a question wakes the lead", async () => {
  const { messages, sends, tick } = setup()
  messages.push(prompt("p1", "2026-11-30T10:00:00Z", { lead: "Boss" }))
  messages.push(prompt("p1", "2026-11-30T10:02:00Z", { text: "Continue with your next step.", watchdog: true } as Partial<Message>))
  messages.push(reply("p1", "alpha", "2026-11-30T10:05:00Z", { text: "Which database should I use?" } as Partial<Message>))
  expect(repliesForLead(messages, "").map((one) => one.at)).toEqual(["2026-11-30T10:05:00Z"])
  await tick()
  expect(sends).toEqual([{ paneId: "lead", text: `alpha replied:\nWhich database should I use?\nread_reply only if you need a full reply.\n${QUIET_LINE}` }])
})

test("owner prompt, watchdog nudge, then a reply ending in a question does not wake the lead", async () => {
  const { messages, sends, tick } = setup()
  messages.push(prompt("p1", "2026-11-30T10:00:00Z"))
  messages.push(prompt("p1", "2026-11-30T10:02:00Z", { text: "Continue with your next step.", watchdog: true } as Partial<Message>))
  messages.push(reply("p1", "alpha", "2026-11-30T10:05:00Z", { text: "Which database should I use?" } as Partial<Message>))
  expect(repliesForLead(messages, "")).toEqual([])
  await tick()
  expect(sends).toEqual([])
})

// Each prompt the app writes itself, stored with system: true, leaves the lead's task as what the agent answers.
const SYSTEM_TEXTS: [string, string][] = [
  ["handover ask", notebookAsk(null)],
  ["takeover", TAKEOVER_LINE],
  ["step list nudge", STEPS_NUDGE_TEXT],
  ["stall watchdog nudge", NUDGE_TEXT],
  ["gate retry", retryPrompt("lint failed")],
]
test.each(SYSTEM_TEXTS)("lead prompt, %s (system), then a final reply still wakes the lead", async (_name, text) => {
  const { messages, sends, tick } = setup()
  messages.push(prompt("p1", "2026-11-30T10:00:00Z", { lead: "Boss" }))
  messages.push(prompt("p1", "2026-11-30T10:02:00Z", { text, system: true } as Partial<Message>))
  messages.push(reply("p1", "alpha", "2026-11-30T10:05:00Z", { text: "Plain answer." } as Partial<Message>))
  expect(repliesForLead(messages, "").map((one) => one.at)).toEqual(["2026-11-30T10:05:00Z"])
  await tick()
  expect(sends).toHaveLength(1)
})

test("a system prompt never changes who the agent answers to", () => {
  const sys = (at: string): Message => prompt("p1", at, { system: true } as Partial<Message>)
  const forLead = [prompt("p1", "2026-11-30T10:00:00Z", { lead: "Boss" }), sys("2026-11-30T10:01:00Z"), sys("2026-11-30T10:02:00Z"), reply("p1", "alpha", "2026-11-30T10:03:00Z")]
  expect(repliesForLead(forLead, "")).toHaveLength(1)
  const forOwner = [prompt("p1", "2026-11-30T10:00:00Z"), sys("2026-11-30T10:01:00Z"), reply("p1", "alpha", "2026-11-30T10:03:00Z")]
  expect(repliesForLead(forOwner, "")).toEqual([])
  // Not even for an agent with no prompt before it.
  expect(repliesForLead([sys("2026-11-30T10:01:00Z"), reply("p1", "alpha", "2026-11-30T10:03:00Z")], "")).toEqual([])
})

const PLAIN = { text: "Fixed the bug in parser.ts." } as Partial<Message>

test("a final plain reply to the lead's task wakes the lead; an interim one does not", async () => {
  const { messages, sends, tick, later } = setup()
  await tick() // the restart check runs before these messages
  messages.push(prompt("p1", "2026-11-30T10:00:00Z", { lead: "Boss" }))
  messages.push(reply("p1", "alpha", "2026-11-30T10:01:00Z", { ...PLAIN, interim: true } as Partial<Message>))
  await tick()
  expect(sends).toEqual([])
  messages.push(reply("p1", "alpha", "2026-11-30T10:02:00Z", PLAIN))
  later(NUDGE_GAP_MS)
  await tick()
  expect(sends).toEqual([{ paneId: "lead", text: `alpha replied:\nFixed the bug in parser.ts.\nread_reply only if you need a full reply.\n${QUIET_LINE}` }])
})

test("an interim reply with a question or a digest still wakes", async () => {
  const { messages, sends, tick } = setup()
  await tick() // the restart check runs before these messages
  messages.push(prompt("p1", "2026-11-30T10:00:00Z", { lead: "Boss" }), prompt("p2", "2026-11-30T10:00:00Z", { lead: "Boss" }))
  messages.push(reply("p1", "alpha", "2026-11-30T10:01:00Z", { text: "Which one?", interim: true } as Partial<Message>))
  await tick()
  expect(sends).toHaveLength(1)
  expect(sends[0].text).toBe(`alpha replied:\nWhich one?\nread_reply only if you need a full reply.\n${QUIET_LINE}`)
})

test("a plain final reply that does not answer the lead (only after a card answer) follows the old rule", async () => {
  const { messages, sends, tick } = setup({ answered: () => [{ paneId: "p1", at: "2026-11-30T10:01:00Z" }] })
  messages.push(prompt("p1", "2026-11-30T10:00:00Z"), reply("p1", "alpha", "2026-11-30T10:02:00Z", PLAIN))
  await tick()
  expect(sends).toEqual([])
})

test("a paused desk does not wake for a final plain reply, and a reply never wakes twice", async () => {
  const { messages, sends, tick, setPaused, later } = setup()
  setPaused(true)
  messages.push(prompt("p1", "2026-11-30T10:00:00Z", { lead: "Boss" }), reply("p1", "alpha", "2026-11-30T10:01:00Z", PLAIN))
  await tick()
  setPaused(false)
  await tick()
  expect(sends).toEqual([])
  messages.push(reply("p1", "alpha", "2026-11-30T10:02:00Z", PLAIN))
  await tick()
  later(NUDGE_GAP_MS)
  await tick()
  later(NUDGE_GAP_MS)
  await tick()
  expect(sends).toHaveLength(1)
})

const RUNNING = "Run 123 is still going; I check it when it ends.\n\n(running)"

test("a quiet reply never wakes the lead, even after its own task (a restart with nothing new)", async () => {
  const { wake, messages, sends, tick } = setup()
  wake.tasked("p1", "2026-12-16T21:00:00Z")
  messages.push(reply("p1", "alpha", "2026-12-16T21:07:00Z", { text: "(quiet)", quiet: true }))
  await tick()
  expect(sends).toEqual([])
})

test("a reply marked still running is held; the next nudge carries it as one line, once", async () => {
  const { wake, messages, sends, tick, later } = setup()
  wake.tasked("p1", "2026-12-16T21:00:00Z")
  wake.tasked("p2", "2026-12-16T21:00:00Z")
  messages.push(reply("p1", "alpha", "2026-12-16T21:01:00Z", { text: RUNNING }))
  await tick()
  expect(sends).toEqual([])
  messages.push(reply("p2", "beta", "2026-12-16T21:02:00Z"))
  await tick()
  expect(sends).toHaveLength(1)
  expect(sends[0]?.text).toContain(`beta replied:\n${DIGEST}`)
  expect(sends[0]?.text).toContain(heldLine("alpha", RUNNING))
  expect(heldLine("alpha", RUNNING)).toBe("alpha, still running: Run 123 is still going; I check it when it ends.")
  later(NUDGE_GAP_MS)
  messages.push(reply("p2", "beta", "2026-12-16T21:03:00Z"))
  await tick()
  expect(sends).toHaveLength(2)
  expect(sends[1]?.text).not.toContain("still running")
})

test("marked, it still wakes with a question, a digest or an Allow / Deny waiting; unmarked always wakes", async () => {
  for (const [text, status] of [
    ["Should I retry the run?\n(running)", "idle"],
    [`Still going.\n\nDigest:\n${DIGEST}\n(running)`, "idle"],
    [RUNNING, "blocked"],
    ["The run is still going.", "idle"],
  ] as const) {
    const { wake, messages, sends, tick, setAgent } = setup()
    setAgent("p1", status)
    wake.tasked("p1", "2026-12-16T21:00:00Z")
    messages.push(reply("p1", "alpha", "2026-12-16T21:01:00Z", { text }))
    await tick()
    expect(sends, text).toHaveLength(1)
  }
})

test("a held reply wakes the lead once its agent sat idle with no background work for 10 minutes", async () => {
  let background = true
  const { wake, messages, sends, tick, later, setAgent } = setup({ background: () => background })
  wake.tasked("p1", "2026-12-16T21:00:00Z")
  messages.push(reply("p1", "alpha", "2026-12-16T21:01:00Z", { text: RUNNING }))
  await tick()
  later(HELD_STALL_MS * 2)
  await tick()
  // Its run still goes in the background: held.
  expect(sends).toEqual([])
  background = false
  setAgent("p1", "working")
  await tick()
  setAgent("p1", "idle")
  await tick()
  later(HELD_STALL_MS - 1)
  await tick()
  expect(sends).toEqual([])
  later(1)
  await tick()
  expect(sends).toHaveLength(1)
  expect(sends[0]?.text).toContain("alpha replied:\nRun 123 is still going")
})

test("held replies survive a restart", async () => {
  const states: WakeState[] = []
  const save = (state: WakeState) => void states.push(structuredClone(state))
  const first = setup({ state: { initial: null, save } })
  first.wake.tasked("p1", "2026-12-16T21:00:00Z")
  first.messages.push(reply("p1", "alpha", "2026-12-16T21:01:00Z", { text: RUNNING }))
  await first.tick()
  expect(states.at(-1)?.held).toEqual({ alpha: { id: "r-p1-2026-12-16T21:01:00Z", told: false } })
  // Got6 restarts: the held reply comes back and still wakes after the wait.
  const second = setup({ state: { initial: parseWakeState(JSON.parse(JSON.stringify(states.at(-1)))), save } })
  second.messages.push(...first.messages)
  await second.tick()
  second.later(HELD_STALL_MS)
  await second.tick()
  expect(second.sends).toHaveLength(1)
})

test("a quiet or interim reply after a held one keeps its watch: one wake once the agent sits idle", async () => {
  for (const after of [{ text: "(quiet)", quiet: true }, { text: "Looking at the logs.", interim: true }] as Partial<Message>[]) {
    const { wake, messages, sends, tick, later } = setup()
    wake.tasked("p1", "2026-12-16T21:00:00Z")
    messages.push(reply("p1", "alpha", "2026-12-16T21:01:00Z", { text: RUNNING }))
    await tick()
    later(HELD_STALL_MS - 1)
    await tick()
    // A handover ended its run; the fresh session says nothing new. The 10 minutes start again from here.
    messages.push(reply("p1", "alpha", "2026-12-16T21:11:00Z", after))
    await tick()
    later(HELD_STALL_MS - 1)
    await tick()
    expect(sends).toEqual([])
    later(1)
    await tick()
    later(HELD_STALL_MS * 3)
    await tick()
    expect(sends).toHaveLength(1)
    expect(sends[0]?.text).toContain("alpha replied:\nRun 123 is still going")
  }
})

test("a held reply already named in a nudge still wakes once after a quiet reply and an idle agent", async () => {
  const { wake, messages, sends, tick, later } = setup()
  wake.tasked("p1", "2026-12-16T21:00:00Z")
  wake.tasked("p2", "2026-12-16T21:00:00Z")
  messages.push(reply("p1", "alpha", "2026-12-16T21:01:00Z", { text: RUNNING }))
  messages.push(reply("p2", "beta", "2026-12-16T21:02:00Z"))
  await tick()
  expect(sends).toHaveLength(1)
  expect(sends[0]?.text).toContain(heldLine("alpha", RUNNING))
  messages.push(reply("p1", "alpha", "2026-12-16T21:03:00Z", { text: "(quiet)", quiet: true }))
  await tick()
  later(HELD_STALL_MS)
  await tick()
  later(HELD_STALL_MS * 3)
  await tick()
  expect(sends).toHaveLength(2)
  expect(sends[1]?.text).toContain("alpha replied:\nRun 123 is still going")
})

test("a waking reply after a held one drops it: one nudge, without the still running line", async () => {
  const { wake, messages, sends, tick, later } = setup()
  wake.tasked("p1", "2026-12-16T21:00:00Z")
  messages.push(reply("p1", "alpha", "2026-12-16T21:01:00Z", { text: RUNNING }))
  messages.push(reply("p1", "alpha", "2026-12-16T21:05:00Z"))
  await tick()
  later(HELD_STALL_MS * 3)
  await tick()
  expect(sends).toHaveLength(1)
  expect(sends[0]?.text).toContain(`alpha replied:\n${DIGEST}`)
  expect(sends[0]?.text).not.toContain("still running")
})

test("a newer still running reply replaces the held one", async () => {
  const { wake, messages, sends, tick, later } = setup()
  wake.tasked("p1", "2026-12-16T21:00:00Z")
  messages.push(reply("p1", "alpha", "2026-12-16T21:01:00Z", { text: RUNNING }))
  await tick()
  messages.push(reply("p1", "alpha", "2026-12-16T21:05:00Z", { text: "Run 124 now.\n(running)" }))
  await tick()
  later(HELD_STALL_MS)
  await tick()
  later(HELD_STALL_MS * 3)
  await tick()
  expect(sends).toHaveLength(1)
  expect(sends[0]?.text).toContain("alpha replied:\nRun 124 now.")
})

test("after a restart, old replies past the seen cap are not announced again", async () => {
  let saved = null as WakeState | null
  const state = (): LeadWakeDeps["state"] => ({ initial: saved, save: (next) => (saved = structuredClone(next)) })
  const base = Date.parse("2026-12-19T08:00:00Z")
  const messages: Message[] = [prompt("p1", new Date(base).toISOString(), { lead: "Boss" })]
  for (let index = 1; index <= 1500; index++) messages.push(reply("p1", "alpha", new Date(base + index * 1000).toISOString()))
  const first = setup({ state: state() })
  first.later(base)
  first.messages.push(...messages)
  await first.tick()
  expect(first.sends).toEqual([{ paneId: "lead", text: woke("alpha") }])
  first.later(SEEN_WINDOW_MS * 3)
  await first.tick()
  expect(saved?.seen.length).toBeLessThanOrEqual(1000)
  // Restart: the same store, a new wake. Nothing old comes back.
  const second = setup({ state: state() })
  second.later(base + SEEN_WINDOW_MS * 3)
  second.messages.push(...messages)
  await second.tick()
  second.later(NUDGE_GAP_MS)
  await second.tick()
  expect(second.sends).toEqual([])
  // A new reply still wakes the lead.
  second.messages.push(reply("p1", "alpha", new Date(base + SEEN_WINDOW_MS * 3 + 1000).toISOString()))
  second.later(NUDGE_GAP_MS)
  await second.tick()
  expect(second.sends).toEqual([{ paneId: "lead", text: woke("alpha") }])
})

test("a reply seen just before a restart is not announced again", async () => {
  let saved = null as WakeState | null
  const state = (): LeadWakeDeps["state"] => ({ initial: saved, save: (next) => (saved = structuredClone(next)) })
  const base = Date.parse("2026-12-19T08:00:00Z")
  const messages = [prompt("p1", "2026-12-19T08:00:00Z", { lead: "Boss" }), reply("p1", "alpha", "2026-12-19T08:01:00Z")]
  const first = setup({ state: state() })
  first.later(base + 120_000)
  first.messages.push(...messages)
  await first.tick()
  expect(first.sends).toHaveLength(1)
  const second = setup({ state: state() })
  second.later(base + 180_000)
  second.messages.push(...messages)
  await second.tick()
  expect(second.sends).toEqual([])
})

test("an ended agent's reply never wakes the lead, nor after a restart", async () => {
  let saved = null as WakeState | null
  const state = (): LeadWakeDeps["state"] => ({ initial: saved, save: (next) => (saved = structuredClone(next)) })
  const messages = [prompt("p9", "2026-12-19T08:00:00Z", { lead: "Boss" }), reply("p9", "ended-one", "2026-12-19T08:01:00Z"), prompt("p1", "2026-12-19T08:00:00Z", { lead: "Boss" }), reply("p1", "alpha", "2026-12-19T08:02:00Z")]
  const first = setup({ state: state() })
  first.messages.push(...messages)
  await first.tick()
  expect(first.sends).toEqual([{ paneId: "lead", text: woke("alpha") }])
  const second = setup({ state: state() })
  second.messages.push(...messages)
  second.later(NUDGE_GAP_MS)
  await second.tick()
  expect(second.sends).toEqual([])
})

test("a reply held for a nudge is dropped once its agent ends; a held 'still running' one too", async () => {
  // Saved by a run whose lead was busy: alpha's reply waits for the nudge, beta's is held as still running.
  const initial: WakeState = { since: "2026-12-19T07:00:00Z", seen: ["r-p1-2026-12-19T08:01:00Z", "r-p2-2026-12-19T08:02:00Z"], names: ["alpha"], notices: [], sent: [], replies: { alpha: "r-p1-2026-12-19T08:01:00Z" }, held: { beta: { id: "r-p2-2026-12-19T08:02:00Z", told: false } } }
  const saves: WakeState[] = []
  const gone = { ...SNAP, agents: SNAP.agents.filter((agent) => agent.paneId !== "p1" && agent.paneId !== "p2") }
  const sends: string[] = []
  const wake = createLeadWake({
    state: { initial, save: (next) => void saves.push(structuredClone(next)) },
    run: async (work) => ({ ok: true, value: await work(structuredClone(gone)) }),
    lead: () => ({ paneId: "lead", workspaceId: "desk", paused: false }),
    isIdle: () => true,
    messages: () => [prompt("p1", "2026-12-19T08:00:00Z", { lead: "Boss" }), reply("p1", "alpha", "2026-12-19T08:01:00Z"), prompt("p2", "2026-12-19T08:00:00Z", { lead: "Boss" }), reply("p2", "beta", "2026-12-19T08:02:00Z", { text: RUNNING })],
    send: async (_lead, text) => {
      sends.push(text)
      return { ok: true, message: reply("lead", "Boss", "x") }
    },
    now: () => Date.parse("2026-12-19T08:03:00Z") + HELD_STALL_MS * 2,
  })
  await wake.check(gone)
  expect(sends).toEqual([])
  expect(saves.at(-1)?.names).toEqual([])
  expect(saves.at(-1)?.held).toBeUndefined()
})

test("a reply from an agent not in the snapshot yet still counts once it shows up", async () => {
  const messages: Message[] = [prompt("p1", "2026-12-19T08:00:00Z", { lead: "Boss" }), reply("p1", "alpha", "2026-12-19T08:01:00Z")]
  const sends: string[] = []
  let snap = { ...SNAP, agents: SNAP.agents.filter((agent) => agent.paneId !== "p1") }
  const wake = createLeadWake({
    run: async (work) => ({ ok: true, value: await work(structuredClone(snap)) }),
    lead: () => ({ paneId: "lead", workspaceId: "desk", paused: false }),
    isIdle: () => true,
    messages: () => messages,
    send: async (_lead, text) => {
      sends.push(text)
      return { ok: true, message: reply("lead", "Boss", "x") }
    },
    now: () => 0,
  })
  await wake.check(snap)
  expect(sends).toEqual([])
  snap = SNAP
  await wake.check(snap)
  expect(sends).toEqual([woke("alpha")])
})

// Got6 comes back at 12:00 with a lead task to alpha at 08:00, an old reply at 08:01 and one at 11:30 while it was down.
function downtime(version: number | undefined) {
  const saves: WakeState[] = []
  const initial: WakeState = { ...(version === undefined ? {} : { version }), since: "2026-12-19T07:00:00Z", seen: [], names: [], notices: [], sent: [] }
  const run = setup({ state: { initial, save: (next) => void saves.push(structuredClone(next)) } })
  run.later(Date.parse("2026-12-19T12:00:00Z"))
  run.messages.push(prompt("p1", "2026-12-19T08:00:00Z", { lead: "Boss" }), reply("p1", "alpha", "2026-12-19T08:01:00Z", { text: "Old." }), reply("p1", "alpha", "2026-12-19T11:30:00Z", { text: "Stored while down." }))
  return { ...run, saves }
}

test("a state saved by older Got6 takes replies past an hour ago as seen, once", async () => {
  const { sends, saves, tick } = downtime(undefined)
  await tick()
  expect(sends).toEqual([{ paneId: "lead", text: `alpha replied:\nStored while down.\nread_reply only if you need a full reply.\n${QUIET_LINE}` }])
  expect(saves.at(-1)?.version).toBe(WAKE_VERSION)
  expect(sends[0]?.text).not.toContain("Old.")
})

test("a versioned state keeps its mark: replies stored while Got6 was down long still wake the lead", async () => {
  const { sends, tick } = downtime(WAKE_VERSION)
  await tick()
  expect(sends).toHaveLength(1)
  // Both are new to it; the nudge shows alpha's latest.
  expect(sends[0]?.text).toContain("Stored while down.")
  const second = downtime(WAKE_VERSION)
  second.messages.splice(2, 1)
  await second.tick()
  expect(second.sends[0]?.text).toContain("Old.")
})

test("saved state keeps its version", () => {
  expect(parseWakeState({ version: 2, since: "x" })?.version).toBe(2)
  expect(parseWakeState({ since: "x" })?.version).toBeUndefined()
})
