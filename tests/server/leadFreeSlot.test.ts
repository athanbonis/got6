import { expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createLeadAgents, LEAD_AGENT_CAP_DEFAULT, type EndInput, type LeadAgentsDeps } from "../../src/server/lead/leadAgents.js"
import type { LeadStarted } from "../../src/server/lead/leadDesk.js"
import { FREE_MIN_IDLE_MS, freeOrder, keepReason, waitFacts, type FreeFacts } from "../../src/server/lead/leadFreeSlot.js"
import { createSendLimiter } from "../../src/server/lead/leadTasks.js"
import { statusText } from "../../src/server/lead/leadTools.js"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Message } from "../../src/shared/types.js"

const NOW = Date.parse("2026-12-17T12:00:00Z")
const HOUR = 60 * 60_000

const facts = (name: string, change: Partial<FreeFacts> = {}): FreeFacts => ({ name, mine: false, sharesTab: false, idle: true, needsOwner: null, card: false, queued: false, idleSince: NOW - 2 * HOUR, ...change })

test("each reason keeps an agent; only idle, quiet and long-idle ones may be freed", () => {
  expect(keepReason(facts("a"), NOW)).toBeNull()
  expect(keepReason(facts("a", { mine: true }), NOW)).toBe("marked mine")
  expect(keepReason(facts("a", { researching: true }), NOW)).toBe("researching; the builder doesn't have its notes yet")
  expect(keepReason(facts("a", { sharesTab: true }), NOW)).toBe("shares its tab")
  expect(keepReason(facts("a", { idle: false }), NOW)).toBe("working")
  expect(keepReason(facts("a", { needsOwner: "blocked" }), NOW)).toBe("needs the owner (blocked)")
  expect(keepReason(facts("a", { card: true }), NOW)).toBe("has an open Decision card")
  expect(keepReason(facts("a", { queued: true }), NOW)).toBe("has a queued message")
  expect(keepReason(facts("a", { idleSince: null }), NOW)).toBe("idle time not known")
  expect(keepReason(facts("a", { idleSince: NOW - FREE_MIN_IDLE_MS + 1 }), NOW)).toBe("idle only since 11:30")
  expect(keepReason(facts("a", { idleSince: NOW - FREE_MIN_IDLE_MS }), NOW)).toBeNull()
})

test("the most idle comes first", () => {
  const order = freeOrder([facts("new", { idleSince: NOW - HOUR }), facts("mine", { mine: true, idleSince: NOW - 9 * HOUR }), facts("old", { idleSince: NOW - 3 * HOUR })], NOW)
  expect(order.candidates.map((entry) => entry.name)).toEqual(["old", "new"])
  expect(order.kept.map((entry) => [entry.facts.name, entry.reason])).toEqual([["mine", "marked mine"]])
})

const reply = (id: string, paneId: string, text: string, at: string): Message => ({ id, workspaceId: "w1", paneId, agentName: "a", agentType: "claude", at, kind: "reply", text, transcriptPath: "" })
const card = (paneId: string): Decision =>
  ({ id: "c1", at: "2026-12-17T09:00:00Z", title: "Pick", options: [], pick: null, why: "", assumed: [], priority: "blocking", answer: null, about: { workspaceId: "w1", space: "s", paneId, agent: "a", sessionId: null, pr: null } }) satisfies Decision
const NO_WAIT = { acknowledged: new Set<string>(), decisions: [], pending: [], queuedAt: null, answerWaiting: false }

test("needs the owner, cards, queue and the last message come from the shared rules", () => {
  const done = waitFacts({ paneId: "p1", status: "idle" }, { ...NO_WAIT, messages: [reply("r1", "p1", "Pushed, PR open.", "2026-12-17T09:00:00Z")] })
  expect(done).toEqual({ needsOwner: null, card: false, queued: false, lastAt: Date.parse("2026-12-17T09:00:00Z") })
  expect(waitFacts({ paneId: "p1", status: "idle" }, { ...NO_WAIT, messages: [reply("r1", "p1", "Merge it?", "2026-12-17T09:00:00Z")] }).needsOwner).toBe("a question in its last reply")
  expect(waitFacts({ paneId: "p1", status: "blocked" }, { ...NO_WAIT, messages: [] }).needsOwner).toBe("blocked")
  expect(waitFacts({ paneId: "p1", status: "idle" }, { ...NO_WAIT, messages: [], pending: [{ paneId: "p1" }] }).needsOwner).toBe("1 Allow / Deny waiting")
  expect(waitFacts({ paneId: "p1", status: "idle" }, { ...NO_WAIT, messages: [], decisions: [card("p1")] }).card).toBe(true)
  expect(waitFacts({ paneId: "p1", status: "idle" }, { ...NO_WAIT, messages: [], answerWaiting: true }).card).toBe(true)
  expect(waitFacts({ paneId: "p1", status: "idle" }, { ...NO_WAIT, messages: [], queuedAt: "2026-12-17T09:00:00Z" }).queued).toBe(true)
})

// Six agents the lead started, all idle in their own tabs; p1 is the most idle.
const NAMES = ["a1", "a2", "a3", "a4", "a5", "a6"]
const SNAP: EngineSnapshot = {
  spaces: [
    { id: "w1", label: "payments" },
    { id: "desk", label: "Lead desk" },
  ],
  agents: [
    ...NAMES.map((name, index) => ({ paneId: `p${index + 1}`, tabId: `t${index + 1}`, workspaceId: "w1", name, agentType: "claude", status: "idle" as const, sessionId: `s${index}`, cwd: `/w/${name}` })),
    { paneId: "lead", tabId: "t9", workspaceId: "desk", name: "Got6", agentType: "claude", status: "idle" as const, sessionId: "s9", cwd: "/d" },
  ],
}

type Wait = ReturnType<NonNullable<LeadAgentsDeps["waitFacts"]>>

function setup(options: { wait?: (paneId: string) => Partial<Wait>; finished?: string[]; notes?: (paneId: string) => string | null; mine?: string[]; firsts?: string[]; names?: string[]; researching?: string[] } = {}) {
  // Started 10 hours ago; last messages one hour apart, p1 the oldest.
  let started: LeadStarted[] = NAMES.map((name, index) => ({ paneId: `p${index + 1}`, workspaceId: "w1", name, at: new Date(NOW - 10 * HOUR).toISOString() }))
  const ends: EndInput[] = []
  const done: string[] = []
  const agents = createLeadAgents({
    leadPaneId: () => "lead",
    deskWorkspaceId: () => "desk",
    started: () => started,
    addStarted: async (entry) => void (started = [...started, entry]),
    forgetStarted: async (ids) => void (started = started.filter((entry) => !ids.includes(entry.paneId))),
    isMine: (agent) => options.mine?.includes(agent.paneId) === true,
    isIdle: () => true,
    researching: (paneId) => options.researching?.includes(paneId) === true,
    limiter: createSendLimiter(() => NOW),
    startable: () => ["claude"],
    route: async (_method, _url, body) => {
      options.names?.push(String((body as { name?: string }).name))
      return { status: 201, body: { paneId: "new1" } }
    },
    sendTask: async (input) => {
      options.firsts?.push(input.text)
      return { ok: true, text: "Sent." }
    },
    run: async (go) => ({ ok: true, value: await go(SNAP) }),
    endAgent: async (_fresh, input) => {
      ends.push(input)
      return { ok: true }
    },
    active: () => null,
    find: () => ({ ok: false, error: "unused" }),
    note: async () => undefined,
    now: () => NOW,
    done: async (entry) => void done.push(entry.summary),
    waitFacts: (agent) => {
      const index = Number(agent.paneId.slice(1))
      return { needsOwner: null, card: false, queued: false, lastAt: NOW - (8 - index) * HOUR, ...options.wait?.(agent.paneId) }
    },
    finished: (agent) => options.finished?.includes(agent.paneId) === true,
    handoffNotes: async (agent) => options.notes?.(agent.paneId) ?? null,
  })
  return { agents, ends, done, started: () => started }
}

const START = { space: "payments", task: "", name: "next", kind: null }

test("at the cap the most idle safe agent is ended, then the new one starts", async () => {
  const { agents, ends, done, started } = setup()
  expect(started()).toHaveLength(LEAD_AGENT_CAP_DEFAULT)
  const result = await agents.start(START, SNAP)
  expect(result).toMatchObject({ ok: true, text: expect.stringMatching(/^Ended a1 in payments to free a slot \(idle since 05:00\)\. Started next \[new1\]/) })
  expect(ends).toEqual([{ paneId: "p1", expectName: "a1", choice: { remove: true, anyway: false } }])
  expect(done[0]).toBe("Ended a1 in payments to free a slot: idle since 05:00.")
  expect(started().map((entry) => entry.paneId)).toEqual(["p2", "p3", "p4", "p5", "p6", "new1"])
})

test("needs-owner and mine agents are kept; the next most idle goes", async () => {
  const { agents, ends } = setup({ wait: (paneId) => (paneId === "p1" ? { needsOwner: "blocked" } : {}), mine: ["p2"] })
  expect((await agents.start(START, SNAP)).ok).toBe(true)
  expect(ends.map((end) => end.paneId)).toEqual(["p3"])
})

test("none safe: refused as before, one line per agent on why it was kept", async () => {
  const { agents, ends } = setup({
    wait: (paneId) => (paneId === "p1" ? { needsOwner: "blocked" } : paneId === "p4" ? { card: true } : paneId === "p5" ? { queued: true } : paneId === "p6" ? { lastAt: NOW - 60_000 } : {}),
    mine: ["p2", "p3"],
  })
  const result = await agents.start(START, SNAP)
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toContain(`You already have ${LEAD_AGENT_CAP_DEFAULT} agents you started`)
  expect(result.error).toContain("None could be freed:")
  for (const line of ["- a1: needs the owner (blocked)", "- a2: marked mine", "- a3: marked mine", "- a4: has an open Decision card", "- a5: has a queued message", "- a6: idle only since 11:59"]) expect(result.error).toContain(line)
  expect(ends).toEqual([])
})

test("status marks the agents a start would free", async () => {
  const { agents, started } = setup({ mine: ["p2", "p3"] })
  const free = await agents.freeable(SNAP)
  expect([...free].sort()).toEqual(["p1", "p4", "p5", "p6"])
  const text = statusText({ snapshot: SNAP, messages: [], acknowledged: new Set(), waiting: new Map(), deskWorkspaceId: "desk", cards: [], started: started(), freeable: free })
  expect(text).toContain("- a1 [p1] (claude, idle) · started by you · can be freed")
  expect(text).toContain("- a2 [p2] (claude, idle) · started by you\n")
})

test("a finished agent is freed at once, before a longer idle one, even idle for a minute", async () => {
  const { agents, ends, done } = setup({ finished: ["p5"], wait: (paneId) => (paneId === "p5" ? { lastAt: NOW - 60_000 } : {}) })
  const result = await agents.start(START, SNAP)
  expect(result).toMatchObject({ ok: true, text: expect.stringMatching(/^Ended a5 in payments to free a slot \(finished its task\)\. Started next/) })
  expect(ends.map((end) => end.paneId)).toEqual(["p5"])
  expect(done[0]).toBe("Ended a5 in payments to free a slot: finished its task.")
})

test("an agent that has not finished its task still waits out the idle time", async () => {
  const { agents, ends } = setup({ wait: () => ({ lastAt: NOW - 60_000 }) })
  const result = await agents.start(START, SNAP)
  expect(result.ok).toBe(false)
  expect(ends).toEqual([])
})

test("a finished agent that needs the owner, is mine or has a queued message is still kept", async () => {
  const { agents, ends } = setup({ finished: ["p1", "p2", "p3", "p4", "p5", "p6"], mine: ["p1"], wait: (paneId) => (paneId === "p2" ? { needsOwner: "blocked" } : paneId === "p3" ? { queued: true } : {}) })
  await agents.start(START, SNAP)
  expect(ends.map((end) => end.paneId)).toEqual(["p4"])
})

test("the agent that replaces a freed one gets a pointer to its handoff notes in the first message", async () => {
  const firsts: string[] = []
  const { agents } = setup({ finished: ["p5"], notes: (paneId) => (paneId === "p5" ? "/data/notebooks/p5.md" : null), firsts })
  await agents.start({ ...START, task: "Fix the cart" }, SNAP)
  expect(firsts[0]).toBe("Fix the cart\n\na5 had this slot before you and left handoff notes at /data/notebooks/p5.md. Read them if they help.")
})

test("no notes, no pointer", async () => {
  const firsts: string[] = []
  const { agents } = setup({ finished: ["p5"], firsts })
  await agents.start({ ...START, task: "Fix the cart" }, SNAP)
  expect(firsts[0]).toBe("Fix the cart")
})

test("the shown name follows the plan title unless named explicitly", async () => {
  const names: string[] = []
  const { agents } = setup({ finished: ["p1"], names })
  await agents.start({ space: "payments", task: "Wire up the checkout page and then the tests", title: "Checkout page", name: null, kind: null }, SNAP)
  expect(names[0]).toMatch(/^checkout/i)
  const again = setup({ finished: ["p1"], names })
  await again.agents.start({ space: "payments", task: "Wire up the checkout page", title: "Checkout page", name: "mine-explicit", kind: null }, SNAP)
  expect(names[1]).toBe("mine-explicit")
})

test("a research agent whose notes aren't handed over is never the one freed", async () => {
  const { agents, ends } = setup({ researching: ["p1"] })
  expect((await agents.start(START, SNAP)).ok).toBe(true)
  expect(ends.map((end) => end.paneId)).toEqual(["p2"])
})
