import { expect, test } from "vitest"
import { ASKS_PER_AGENT, checkAnnotateInput, checkAskOwnerInput, cleanAnswerText, MAX_ANSWER_TEXT, type Decision } from "../../src/shared/leadDesk.js"
import type { Message } from "../../src/shared/types.js"
import { agentCard, askOwnerTool, createAskLimiter, questionCardChanges } from "../../src/server/agentTools/agentCards.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createMemoryLeadDesk, parseLeadDesk } from "../../src/server/lead/leadDesk.js"

const SNAP: EngineSnapshot = {
  spaces: [{ id: "w1", label: "api" }],
  agents: [
    { paneId: "w1:p1", tabId: "t1", workspaceId: "w1", name: "alpha", agentType: "codex", status: "idle", sessionId: "s1", cwd: "C:/a" },
    { paneId: "w1:p2", tabId: "t2", workspaceId: "w1", name: "beta", agentType: "claude", status: "idle", sessionId: "s2", cwd: "C:/b" },
  ],
}
const ALPHA = SNAP.agents[0]
if (!ALPHA) throw new Error("no alpha")

const reply = (id: string, paneId: string, text: string, at: string, interim = false): Message => ({ id, kind: "reply", paneId, workspaceId: "w1", agentName: paneId, agentType: "codex", text, transcriptPath: "", at, ...(interim ? { interim } : {}) })
const prompt = (paneId: string, at: string): Message => ({ id: `p-${at}`, kind: "prompt", paneId, workspaceId: "w1", agentName: "alpha", agentType: "codex", text: "go", at, queued: false })

function changes(messages: Message[], decisions: Decision[] = [], snapshot = SNAP) {
  return questionCardChanges({ snapshot, messages, acknowledged: new Set(), decisions, deskWorkspaceId: null, hasTools: (agent) => agent.agentType === "claude", queuedAt: () => null })
}

test("ask_owner takes a title, no options or 2 to 4, an optional why and a priority", () => {
  expect(checkAskOwnerInput({ title: "Which DB?", priority: "today" })).toEqual({ ok: true, input: { title: "Which DB?", options: [], why: "", priority: "today" } })
  expect(checkAskOwnerInput({ title: "Which DB?", options: ["Postgres", "SQLite"], why: "Both work.", priority: "blocking" })).toMatchObject({ ok: true, input: { options: ["Postgres", "SQLite"], why: "Both work." } })
  expect(checkAskOwnerInput({ title: "x", options: ["one"], priority: "today" }).ok).toBe(false)
  expect(checkAskOwnerInput({ title: "x", options: ["a", "A"], priority: "today" }).ok).toBe(false)
  expect(checkAskOwnerInput({ title: "", priority: "today" }).ok).toBe(false)
  expect(checkAskOwnerInput({ title: "x", priority: "now" }).ok).toBe(false)
})

test("a typed answer is cleaned like send_task text and capped", () => {
  expect(cleanAnswerText("  Use Postgres.\u200b\n")).toBe("Use Postgres.")
  expect(cleanAnswerText("   ")).toBeNull()
  expect(cleanAnswerText("x".repeat(MAX_ANSWER_TEXT + 1))).toBeNull()
  expect(cleanAnswerText(3)).toBeNull()
})

test("annotate takes a pick, a why and up to three assumptions", () => {
  expect(checkAnnotateInput({ cardId: "d1", why: "Simpler." })).toEqual({ ok: true, input: { cardId: "d1", pick: null, why: "Simpler.", assumed: [] } })
  expect(checkAnnotateInput({ cardId: "d1", pick: "SQLite", why: "w", assumed: ["Small data."] })).toMatchObject({ ok: true, input: { pick: "SQLite" } })
  expect(checkAnnotateInput({ cardId: "d1" }).ok).toBe(false)
  expect(checkAnnotateInput({ cardId: "d1", why: "w", assumed: ["a", "b", "c", "d"] }).ok).toBe(false)
})

test("asks are limited per agent in a moving window", () => {
  let now = 0
  const limiter = createAskLimiter(() => now)
  for (let index = 0; index < ASKS_PER_AGENT; index++) limiter.record("p1")
  expect(limiter.check("p1")).toBe(false)
  expect(limiter.check("p2")).toBe(true)
  now = 10 * 60_000
  expect(limiter.check("p1")).toBe(true)
})

test("an agent's cards: at most 3 open each, a repeat bumps; typed answers and the lead's note are saved and read back", async () => {
  let saved = ""
  let n = 0
  const desk = createMemoryLeadDesk(async (text) => void (saved = text), undefined, () => `d${++n}`)
  const card = (title: string, options: string[] = []) => agentCard(ALPHA, "api", { title, options, why: "", priority: "today" })
  for (const title of ["a?", "b?", "c?"]) expect((await desk.addDecision(card(title), 3)).ok).toBe(true)
  expect(await desk.addDecision(card("d?"), 3)).toEqual({ ok: false, error: "too_many_for_agent" })
  expect(await desk.addDecision(card("a?"), 3)).toMatchObject({ ok: true, bumped: true })
  expect(await desk.answer("d1", 0, "t", "x")).toEqual({ ok: false, error: "bad_option" })
  expect(await desk.annotate("d1", { pick: "x", why: "w", assumed: [] })).toEqual({ ok: false, error: "bad_pick" })
  expect(await desk.annotate("d1", { pick: null, why: "Say yes.", assumed: ["No rush."] })).toMatchObject({ ok: true, decision: { pick: null, leadWhy: "Say yes.", assumed: ["No rush."] } })
  expect(await desk.answer("d1", null, "t", "Yes, go.")).toMatchObject({ ok: true, decision: { answer: { option: null, text: "Yes, go.", at: "t" } } })
  const back = parseLeadDesk(saved).decisions[0]
  expect(back).toMatchObject({ raisedBy: { paneId: "w1:p1", name: "alpha" }, pick: null, leadWhy: "Say yes.", answer: { option: null, text: "Yes, go." } })
  await desk.addDecision({ ...card("e?", ["A", "B"]), about: { ...card("e?").about } }, 3)
  expect(await desk.annotate("d4", { pick: "b", why: "w", assumed: [] })).toMatchObject({ ok: true, decision: { pick: 1 } })
  const lead = await desk.addDecision({ ...card("lead?", ["A", "B"]), raisedBy: undefined, pick: 0 })
  expect(lead.ok && (await desk.annotate(lead.decision.id, { pick: null, why: "w", assumed: [] }))).toEqual({ ok: false, error: "not_agent_card" })
})

test("a question in a finished reply from an agent without Got6's tools becomes one card per reply", () => {
  const messages = [reply("r1", "w1:p1", "Done.\nShould I also update the docs?", "2026-12-01T10:00:00Z"), reply("r2", "w1:p2", "Ready to merge?", "2026-12-01T10:00:00Z")]
  const first = changes(messages)
  expect(first.add).toHaveLength(1)
  expect(first.add[0]).toMatchObject({ title: "Should I also update the docs?", options: [], pick: null, priority: "blocking", sourceId: "r1", raisedBy: { paneId: "w1:p1", name: "alpha" }, about: { paneId: "w1:p1", sessionId: "s1" } })
  expect(first.settle).toEqual([])
  const card: Decision = { ...(first.add[0] ?? agentCard(ALPHA, "api", { title: "x", options: [], why: "", priority: "today" })), id: "d1", at: "t", answer: null }
  expect(changes(messages, [card]).add).toEqual([])
})

test("an interim reply that asks goes to the lead once; a plain one doesn't; a later final reply still does", () => {
  expect(changes([reply("r3", "w1:p1", "Helpers running.\nShall I go on?", "2026-12-01T10:00:00Z", true)]).add).toMatchObject([{ title: "Shall I go on?", sourceId: "r3" }])
  expect(changes([reply("r4", "w1:p1", "Which DB should I use?\n\nHelpers still checking the schema.", "2026-12-01T10:00:00Z", true)]).add).toMatchObject([{ sourceId: "r4" }])
  expect(changes([reply("r5", "w1:p1", "Started two helpers; back soon.", "2026-12-01T10:00:00Z", true)]).add).toEqual([])
  const interim = reply("r3", "w1:p1", "Shall I go on?", "2026-12-01T10:00:00Z", true)
  const [first] = changes([interim]).add
  if (!first) throw new Error("no card")
  const card: Decision = { ...first, id: "d1", at: "t", answer: null }
  // Read again, e.g. after a restart: the same interim is not handed over twice.
  expect(changes([interim], [card])).toEqual({ add: [], settle: [] })
  const final = reply("r6", "w1:p1", "All done. Merge it?", "2026-12-01T10:05:00Z")
  expect(changes([interim, final], [card])).toMatchObject({ add: [{ sourceId: "r6" }], settle: [{ id: "d1", reason: "answered in the space" }] })
})

test("a question card keeps the whole question and what the reply said before it, and reads back", async () => {
  const long = `Should I ${"really ".repeat(30)}do it?`
  const text = "I found two ways.\n```\ncode()\n```\n**A**: keep the cache.\nB: drop it.\n" + long
  const [added] = changes([reply("r1", "w1:p1", text, "2026-12-01T10:00:00Z")]).add
  expect(added?.title).toBe(long)
  expect(added?.context).toBe("I found two ways.\nA: keep the cache.\nB: drop it.")
  expect(changes([reply("r1", "w1:p1", "Ship it?", "2026-12-01T10:00:00Z")]).add[0]).not.toHaveProperty("context")
  let saved = ""
  const desk = createMemoryLeadDesk(async (raw) => void (saved = raw))
  if (added) await desk.addDecision(added)
  expect(parseLeadDesk(saved).decisions[0]?.context).toBe("I found two ways.\nA: keep the cache.\nB: drop it.")
})

test("a question card closes once the question settles or its agent is gone", () => {
  const messages = [reply("r1", "w1:p1", "Should I also update the docs?", "2026-12-01T10:00:00Z")]
  const card: Decision = { ...agentCard(ALPHA, "api", { title: "Should I also update the docs?", options: [], why: "", priority: "blocking", sourceId: "r1" }), id: "d1", at: "t", answer: null }
  expect(changes(messages, [card]).settle).toEqual([])
  expect(changes([...messages, prompt("w1:p1", "2026-12-01T10:05:00Z")], [card]).settle).toEqual([{ id: "d1", reason: "answered in the space" }])
  expect(changes(messages, [card], { ...SNAP, agents: [] }).settle).toEqual([{ id: "d1", reason: "the agent ended" }])
})

test("ask_owner with a set: one set on the list; a repeat from another agent is refused and that agent gets the recap", async () => {
  let n = 0
  const desk = createMemoryLeadDesk(async () => undefined, undefined, () => `d${++n}`)
  const tool = (paneId: string) =>
    askOwnerTool({
      paneId,
      snapshot: () => SNAP,
      deskWorkspaceId: () => null,
      limiter: createAskLimiter(() => 0),
      addDecision: (card, perAgent) => desk.addDecision(card, perAgent),
      addSet: (set, cards, perAgent) => desk.addSet(set, cards, perAgent),
      refuseDuplicate: (questions, workspaceId, raiser) => desk.refuseDuplicate(questions, workspaceId, raiser),
      handToLead: (card, perAgent) => desk.handToLead(card, perAgent),
      added: async () => undefined,
      handed: async () => undefined,
    })
  const noOptions = await tool("w1:p1").call({ title: "Which database for the api?", options: ["Postgres", "SQLite"], priority: "today", set: { title: "Storage", more: [{ title: "Keep backups?" }] } })
  expect(noOptions).toMatchObject({ isError: true, text: "Every question in a set needs options." })
  const made = await tool("w1:p1").call({ title: "Which database for the api service?", options: ["Postgres", "SQLite"], priority: "today", set: { title: "Storage", more: [{ title: "Keep nightly backups of the database?", options: ["Yes", "No"] }] } })
  expect(made.isError).toBe(false)
  expect(made.text).toMatch(/^Set \S+ with 2 questions is on the owner's Decisions list\./)
  const [set] = desk.data().sets ?? []
  expect(set?.recipients.map((one) => one.name)).toEqual(["alpha"])
  const repeat = await tool("w1:p2").call({ title: "Which database for the api service?", options: ["Postgres", "MySQL"], priority: "today" })
  expect(repeat.isError).toBe(true)
  expect(repeat.text).toContain("You will get the recap")
  expect(repeat.text).toContain("distinct: true")
  expect(desk.data().sets?.[0]?.recipients.map((one) => one.name)).toEqual(["alpha", "beta"])
  const distinct = await tool("w1:p2").call({ title: "Which database for the api service?", options: ["Postgres", "MySQL"], priority: "today", distinct: true })
  expect(distinct.isError).toBe(false)
})
