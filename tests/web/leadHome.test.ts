import { describe, expect, test } from "vitest"
import type { Decision, LeadDeskView } from "../../src/shared/leadDesk.js"
import type { Agent, PendingPermission } from "../../src/shared/types.js"
import type { BoardCard } from "../../web/src/boardCards.js"
import {
  agentTask,
  cardChips,
  cardMessageId,
  cardQuestion,
  cardSource,
  digestLink,
  homeCardCount,
  homeCounts,
  homeSections,
  leadSentence,
  leadTabBadge,
  leadTabOpen,
  optionButtons,
  sourceLine,
  whyLines,
}from "../../web/src/leadHome.js"

const about = { workspaceId: "w1", space: "alpha", paneId: null, agent: null, sessionId: null, pr: null }
const card = (id: string, priority: Decision["priority"], at: string, extra: Partial<Decision> = {}): Decision => ({ id, title: id, options: ["a", "b"], pick: 1, why: "w", assumed: [], priority, about, at, answer: null, ...extra })
const ask = (id: string, paneId: string, at: number): PendingPermission => ({ id, paneId, toolName: "Bash", description: "ls", at })
const board = (paneId: string, column: BoardCard["column"], lastAt = 5): BoardCard => ({ paneId, spaceId: "w1", name: paneId, avatar: null, space: "alpha", column, closed: false, since: null, summary: null, pr: null, helpers: null, model: null, context: null, lastAt })
const agents = [{ paneId: "p1", name: "eta", workspaceId: "w1" }]
const spaces = [{ id: "w1", label: "alpha" }]

describe("homeSections", () => {
  test("asks, blocking cards and waiting agents are blocking, oldest first; today and whenever apart; closed and answered left out", () => {
    const decisions = [
      card("t2", "today", "2026-12-01T10:02:00Z"),
      card("b1", "blocking", "2026-12-01T10:00:00Z"),
      card("t1", "today", "2026-12-01T10:01:00Z"),
      card("w1", "whenever", "2026-12-01T09:00:00Z"),
      card("done", "blocking", "2026-12-01T08:00:00Z", { answer: { option: 0, at: "t" } }),
      card("gone", "today", "2026-12-01T08:00:00Z", { closed: { how: "dismissed", at: "t" } }),
    ]
    const sections = homeSections({ decisions, asks: [ask("a1", "p1", 1)], agents, spaces })
    expect(sections.blocking.map((item) => item.key)).toEqual(["ask-a1", "card-b1"])
    expect(sections.today.map((item) => item.key)).toEqual(["card-t1", "card-t2"])
    expect(sections.whenever.map((item) => item.id)).toEqual(["w1"])
    expect(homeCardCount(sections)).toBe(5)
    expect(leadTabBadge(sections)).toEqual({ needs: true, label: "decisions waiting" })
    expect(leadTabBadge({ blocking: [], today: [], whenever: sections.whenever })).toEqual({ needs: false, label: "decisions waiting" })
    expect(leadTabBadge({ blocking: [], today: [], whenever: [] })).toBeNull()
    // An open set counts as one item: it shows the dot alone, red when a question in it blocks.
    const none = { blocking: [], today: [], whenever: [] }
    const inSet = (priority: "blocking" | "today") => ({ cards: [{ answer: null, priority } as never] })
    expect(leadTabBadge(none, [inSet("today")])).toEqual({ needs: false, label: "decisions waiting" })
    expect(leadTabBadge(none, [inSet("today"), inSet("blocking")])).toEqual({ needs: true, label: "decisions waiting" })
    expect(leadTabBadge(none, [{ cards: [] }])).toBeNull()
    const first = sections.blocking[0]
    expect(first?.kind === "ask" && first.agent).toBe("eta")
  })

  test("a question without options never reaches the owner: no card, no dot", () => {
    const decisions = [card("q", "blocking", "2026-12-01T10:00:00Z", { options: [], pick: null, raisedBy: { paneId: "p2", name: "x" }, sourceId: "m1" })]
    const sections = homeSections({ decisions, asks: [], agents, spaces })
    expect(homeCardCount(sections)).toBe(0)
    expect(leadTabBadge(sections)).toBeNull()
  })

  test("agents waiting on a reply get no card: the lead handles them", () => {
    const sections = homeSections({ decisions: [], asks: [], agents, spaces })
    expect(sections).toEqual({ blocking: [], today: [], whenever: [] })
    expect(sections.blocking.some((item) => (item.kind as string) === "reply")).toBe(false)
  })
})

describe("leadSentence", () => {
  const counts = { permissions: 1, decisions: 3, blocking: 2, working: 4, stuck: 0 }
  test("names permissions and decisions, what blocks and who works; says nothing about stuck when nothing is", () => {
    expect(leadSentence(counts)).toEqual({ marked: "1 permission and 3 decisions need you", rest: ", 2 blocking an agent. 4 agents working." })
    expect(leadSentence({ ...counts, permissions: 0, decisions: 1, blocking: 1 })).toEqual({ marked: "1 decision needs you", rest: ", and it blocks an agent. 4 agents working." })
    expect(leadSentence({ ...counts, blocking: 0 }).rest).toBe(". 4 agents working.")
    expect(leadSentence({ ...counts, blocking: 4 }).rest).toBe(", all blocking an agent. 4 agents working.")
  })
  test("nothing to do, no one working, something stuck", () => {
    expect(leadSentence({ permissions: 0, decisions: 0, blocking: 0, working: 0, stuck: 0 })).toEqual({ marked: null, rest: "Nothing needs you. No agent working." })
    expect(leadSentence({ permissions: 0, decisions: 0, blocking: 0, working: 1, stuck: 2 }).rest).toBe("Nothing needs you. 1 agent working. 2 stuck.")
  })
})

test("held jobs count as stuck only when the lead is paused or not running", () => {
  const sections = { blocking: [], today: [], whenever: [] }
  const view: LeadDeskView = { workspaceId: "d", paneId: "l", paused: false, decisions: [], held: [{ id: "h", text: "x", workspaceId: null, space: null, at: "t" }] }
  const running: Agent = { paneId: "l", status: "idle", tabId: "t", workspaceId: "d", name: "Got6", agentType: "claude", sessionId: null, cwd: "", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null }
  expect(homeCounts(sections, [board("x", "working")], view, running)).toEqual({ permissions: 0, decisions: 0, blocking: 0, working: 1, stuck: 0 })
  expect(homeCounts(sections, [], view, undefined).stuck).toBe(1)
  expect(homeCounts(sections, [], { ...view, paused: true }, running).stuck).toBe(2)
})

test("counts split permissions from decisions, Whenever included", () => {
  const sections = homeSections({ decisions: [card("w", "whenever", "2026-12-01T09:00:00Z"), card("b", "blocking", "2026-12-01T09:00:00Z")], asks: [ask("a", "p1", 1)], agents, spaces })
  expect(homeCounts(sections, [], undefined, undefined)).toMatchObject({ permissions: 1, decisions: 2, blocking: 2, stuck: 0 })
})

test("the lead's pick comes first as the primary button", () => {
  expect(optionButtons({ options: ["Pin", "Port", "Wait"], pick: 1 })).toEqual([
    { index: 1, label: "Port", primary: true },
    { index: 0, label: "Pin", primary: false },
    { index: 2, label: "Wait", primary: false },
  ])
  expect(optionButtons({ options: ["a", "b"], pick: null }).some((button) => button.primary)).toBe(false)
})

test("the Why line is the lead's; an agent's own why shows as what it said", () => {
  const raisedBy = { paneId: "p1", name: "eta" }
  expect(whyLines({ why: "agent says", leadWhy: "lead says", raisedBy })).toEqual({ why: "lead says", agentWhy: "agent says" })
  expect(whyLines({ why: "", raisedBy })).toEqual({ why: null, agentWhy: null })
  expect(whyLines({ why: "w" })).toEqual({ why: "w", agentWhy: null })
  expect(whyLines({ why: " " })).toEqual({ why: null, agentWhy: null })
})

test("a card's question and context come from its source reply when the page has it, else as stored", () => {
  const decision = { title: "Should I keep…", sourceId: "r1", context: "stored" }
  const messages = [{ id: "r1", text: "Two ways.\nShould I keep the cache for the API calls?" }]
  expect(cardQuestion(decision, messages)).toEqual({ question: "Should I keep the cache for the API calls?", context: "Two ways." })
  expect(cardQuestion(decision, [])).toEqual({ question: "Should I keep…", context: "stored" })
  expect(cardQuestion({ title: "Ship?" }, messages)).toEqual({ question: "Ship?", context: null })
})

test("a card's source names the agent, the space and what it works on", () => {
  const withPr = { paneId: "p1", folder: { repo: "r", branch: "fix-x", isWorktree: true }, pr: { number: 12, title: "Fix login", url: "u", isDraft: false } }
  const branchOnly = { paneId: "p1", folder: { repo: "r", branch: "fix-x", isWorktree: true }, pr: null }
  expect(agentTask({ pr: "#7" }, withPr)).toBe("PR #7")
  expect(agentTask({ pr: null }, withPr)).toBe("PR #12 Fix login")
  expect(agentTask({ pr: null }, branchOnly)).toBe("fix-x")
  expect(agentTask({ pr: null }, undefined)).toBeNull()
  const agentCard = card("d1", "blocking", "2026-12-01T10:00:00Z", { about: { ...about, paneId: "p1", agent: "eta" }, raisedBy: { paneId: "p1", name: "eta" } })
  expect(cardSource(agentCard, [withPr], Date.parse("2026-12-01T10:06:00Z"))).toBe("eta · alpha · PR #12 Fix login · 6 min")
  expect(cardSource(card("d2", "today", "x"), [], 0)).toBe("alpha")
})

test("at most three chips, a link counts as one", () => {
  const chips = [1, 2, 3, 4].map((n) => ({ text: `c${n}`, tone: "ok" as const }))
  expect(cardChips({ chips })).toHaveLength(3)
  expect(cardChips({ chips, link: { label: "l", url: "https://x.test" } })).toHaveLength(2)
  expect(cardChips({})).toEqual([])
})

test("a source line joins its parts and the age", () => {
  expect(sourceLine(["alpha", null, ""], 0, 10)).toBe("alpha")
  expect(sourceLine(["alpha · eta"], 1_000, 1_000 + 6 * 60_000)).toBe("alpha · eta · 6 min")
})

test("a card opens at its source reply, else the agent's last message by the card's time", () => {
  const messages = [
    { id: "m1", paneId: "p1", at: "2026-12-01T10:00:00Z" },
    { id: "m2", paneId: "p1", at: "2026-12-01T10:05:00Z" },
    { id: "m3", paneId: "p2", at: "2026-12-01T10:06:00Z" },
  ]
  expect(cardMessageId("p1", Date.parse("2026-12-01T10:03:00Z"), "m3", messages)).toBe("m3")
  expect(cardMessageId("p1", Date.parse("2026-12-01T10:03:00Z"), undefined, messages)).toBe("m1")
  expect(cardMessageId("p1", Date.parse("2026-12-01T09:00:00Z"), "gone", messages)).toBe("m2")
  expect(cardMessageId(null, 0, undefined, messages)).toBeNull()
})


test("an action line links to its agent, else its space", () => {
  expect(digestLink({ targets: [{ kind: "space", id: "w1", name: "alpha", workspaceId: "w1" }, { kind: "agent", id: "p1", name: "eta", workspaceId: "w1" }] })).toEqual({ label: "eta", paneId: "p1", workspaceId: "w1" })
  expect(digestLink({ targets: [{ kind: "space", id: "w1", name: "alpha", workspaceId: "w1" }] })).toEqual({ label: "alpha", paneId: null, workspaceId: "w1" })
  expect(digestLink({ targets: [] })).toBeNull()
})

describe("on Lead the owner talks only to the lead", () => {
  test("opening an agent opens the lead's chat, or another agent's space to read", () => {
    const list = [{ paneId: "p1", workspaceId: "w1" }]
    expect(leadTabOpen("lead", "lead", list)).toEqual({ kind: "chat" })
    expect(leadTabOpen("p1", "lead", list)).toEqual({ kind: "space", id: "w1" })
    expect(leadTabOpen("gone", "lead", list)).toBeNull()
  })
})
