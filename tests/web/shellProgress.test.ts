import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { PlanItem } from "../../src/shared/leadPlan.js"
import type { Agent, PendingPermission, Space } from "../../src/shared/types.js"
import { firstCardIn, type DeckItem } from "../../web/src/deckCards.js"
import { cardsBySpace, doneLine, drawingSpot, foldMarks, MAX_MARKS, markPlace, markTap, panelMeta, projectProgress, type ProjectProgress } from "../../web/src/leadShell/shellProgress.js"
import { spaceRows } from "../../web/src/shell/shellSpaceRows.js"

const agent = (paneId: string, workspaceId: string, extra: Partial<Agent> = {}): Agent => ({ paneId, tabId: "t", workspaceId, name: paneId, agentType: "claude", status: "idle", sessionId: null, cwd: "/x", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null, ...extra })
const space = (id: string, extra: Partial<Space> = {}): Space => ({ id, label: `space-${id}`, homeFolder: null, homeLabel: null, topic: "", links: [], ...extra })
const decision = (id: string, about: Partial<Decision["about"]>, extra: Partial<Decision> = {}): Decision =>
  ({ id, title: "t", options: [], pick: null, why: "", assumed: [], priority: "today", about: { workspaceId: null, space: null, paneId: null, agent: null, sessionId: null, pr: null, ...about }, at: "2026-12-02T10:00:00.000Z", answer: null, ...extra }) as Decision
const ask = (id: string, paneId: string): PendingPermission => ({ id, paneId, toolName: "Bash", description: "npm test", at: 1 }) as PendingPermission
const step = (text: string, state: PlanItem["state"], extra: Partial<PlanItem> = {}): PlanItem => ({ text, state, at: "2026-12-22T09:00:00.000Z", ...extra })
const plan = (...items: PlanItem[]): Space["plan"] => ({ items, updatedAt: "2026-12-22T09:00:00.000Z" })

function progress(spaces: Space[], agents: Agent[], asks: PendingPermission[] = [], decisions: Decision[] = []): ProjectProgress[] {
  const rows = spaceRows({ spaces, agents, asks, decisions, deskId: null })
  return projectProgress({ spaces, agents, rows, asks, decisions, deskId: null })
}

const project = (id: string, kind: ProjectProgress["kind"], cards = 0): ProjectProgress => ({ id, name: id, kind, short: kind, cards, hasPlan: false, done: [], total: 0, now: [], next: [], quiet: "No agents" })

test("a plan reads as done folded, now with the agent's own steps, next with what each waits on", () => {
  const spaces = [
    space("a", {
      plan: plan(
        step("Map the paths", "done"),
        step("Move to a service", "done"),
        step("Add the index", "open", { agent: "p1" }),
        step("Run the tests", "open", { after: ["Add the index"] }),
        step("Ship it", "open", { gate: true, after: ["Run the tests"] }),
        step("Old idea", "skipped"),
      ),
    }),
  ]
  const agents = [agent("p1", "a", { name: "migrator", status: "working", steps: { done: 2, total: 3, now: "Writing the migration" } })]
  const [p] = progress(spaces, agents)
  expect(p).toMatchObject({ id: "a", kind: "running", short: "1 running", hasPlan: true, done: ["Map the paths", "Move to a service"], total: 5 })
  expect(p?.now).toEqual([{ key: "2:Add the index", title: "Add the index", who: "migrator", state: "running", line: "Writing the migration", bar: { n: 2, of: 3 }, gate: false }])
  expect(p?.next).toEqual([
    { key: "3:Run the tests", title: "Run the tests", waits: "Add the index" },
    { key: "4:Ship it", title: "Ship it", waits: "Run the tests" },
  ])
  expect(doneLine(p!)).toBe("2 of 5 done · last: Move to a service")
  expect(panelMeta(p!)).toBe("Plan · 2 of 5 done")
})

test("no step list means no bar: nothing is made up", () => {
  const [p] = progress([space("a")], [agent("p1", "a", { status: "working", helpers: [{ id: "h", task: "Profiling the orders query" }] })])
  expect(p?.now).toEqual([{ key: "agent:p1", title: "p1", who: null, state: "running", line: "Helper: Profiling the orders query", bar: null, gate: false }])
})

test("a project with only an agent and no plan still gets a panel", () => {
  const [p] = progress([space("a")], [agent("p1", "a", { status: "working" })])
  expect(p).toMatchObject({ kind: "running", hasPlan: false, done: [], next: [] })
  expect(p?.now).toHaveLength(1)
  expect(panelMeta(p!)).toBe("No plan · 1 agent")
})

test("a failed step is stuck, red first, with its why", () => {
  const spaces = [space("a", { plan: plan(step("Fix the menu", "failed", { agent: "p1", result: { label: "Visual check failed at 390 px" } }), step("Notes", "open", { after: ["Fix the menu"] })) })]
  const [p] = progress(spaces, [agent("p1", "a", { name: "polish" }), agent("p2", "a", { status: "working" })])
  expect(p?.kind).toBe("stuck")
  expect(p?.short).toBe("stuck")
  expect(p?.now[0]).toMatchObject({ state: "stuck", title: "Fix the menu", who: "polish", line: "Visual check failed at 390 px" })
  expect(p?.now[1]).toMatchObject({ state: "running", title: "p2" })
})

test("a project that needs the owner counts its cards and asks", () => {
  const agents = [agent("p1", "a", { status: "working" }), agent("p2", "b")]
  const asks = [ask("k1", "p1")]
  const decisions = [decision("d1", { workspaceId: "a" }), decision("d2", { paneId: "p1" }), decision("d3", { workspaceId: "a" }, { answer: { option: 0, at: "" } as never })]
  expect(cardsBySpace({ agents, asks, decisions }).get("a")).toBe(3)
  const [a, b] = progress([space("a"), space("b")], agents, asks, decisions)
  expect(a).toMatchObject({ id: "a", kind: "needs", short: "3 for you", cards: 3 })
  expect(a?.now[0]).toMatchObject({ state: "ask", line: "Waits on you", bar: null })
  expect(b).toMatchObject({ kind: "idle", short: "idle", quiet: "1 agent, idle" })
})

test("the desk, the lead and gone agents are left out; a plan alone is enough for a mark", () => {
  const spaces = [space("desk", { leadDesk: true }), space("a"), space("b", { plan: plan(step("Start", "open")) }), space("c")]
  const out = progress(spaces, [agent("l", "a", { deskLead: true }), agent("g", "c", { gone: true }), agent("x", "desk")])
  expect(out.map((p) => p.id)).toEqual(["b"])
  expect(out[0]).toMatchObject({ kind: "idle", quiet: "No agents", next: [{ title: "Start", waits: null }] })
})

test("folding: up to six marks show each project, most urgent first", () => {
  const six = [project("i1", "idle"), project("r1", "running"), project("s1", "stuck"), project("n1", "needs", 1), project("i2", "idle"), project("r2", "running")]
  expect(MAX_MARKS).toBe(6)
  const marks = foldMarks(six)
  expect(marks.shown.map((p) => p.id)).toEqual(["n1", "s1", "r1", "r2", "i1", "i2"])
  expect(marks.folded).toEqual([])
  expect(marks.foldLabel).toBeNull()
})

test("folding: at seven the idle ones fold into one +N idle mark", () => {
  const seven = [project("pay", "needs", 2), project("infra", "running"), project("web", "stuck"), project("api", "running"), project("docs", "idle"), project("mobile", "idle"), project("stats", "idle")]
  const marks = foldMarks(seven)
  expect(marks.shown.map((p) => p.id)).toEqual(["pay", "web", "infra", "api"])
  expect(marks.folded.map((p) => p.id)).toEqual(["docs", "mobile", "stats"])
  expect(marks.foldLabel).toBe("+3 idle")
})

test("folding: with too many busy ones the least urgent fold too, as +N more", () => {
  const many = [...Array.from({ length: 7 }, (_, i) => project(`r${i}`, "running")), project("n", "needs", 1), project("i", "idle")]
  const marks = foldMarks(many)
  expect(marks.shown).toHaveLength(MAX_MARKS - 1)
  expect(marks.shown[0]?.id).toBe("n")
  expect(marks.folded.map((p) => p.id)).toEqual(["r4", "r5", "r6", "i"])
  expect(marks.foldLabel).toBe("+4 more")
})

test("needs-you jump: a project waiting on the owner with a card goes straight to the card, not the panel", () => {
  expect(markTap(project("pay", "needs", 2))).toEqual({ kind: "card", spaceId: "pay" })
  // Waiting with nothing in the deck (a blocked agent): the panel says why.
  expect(markTap(project("pay", "needs", 0))).toEqual({ kind: "panel", id: "pay" })
  expect(markTap(project("web", "stuck"))).toEqual({ kind: "panel", id: "web" })
  expect(markTap(project("api", "running"))).toEqual({ kind: "panel", id: "api" })
})

test("needs-you jump: the deck pages to the first card about the project or its agents", () => {
  const cards: DeckItem[] = [
    { kind: "decision", id: "other", decision: decision("other", { workspaceId: "b" }) },
    { kind: "decision", id: "byAgent", decision: decision("byAgent", { paneId: "p1" }) },
    { kind: "decision", id: "bySpace", decision: decision("bySpace", { workspaceId: "a" }) },
  ]
  expect(firstCardIn(cards, "a", new Set(["p1"]))).toBe("byAgent")
  expect(firstCardIn(cards, "a", new Set())).toBe("bySpace")
  expect(firstCardIn(cards, "c", new Set())).toBeNull()
  const askCard = { kind: "ask", id: "ask-k1", advice: null, card: { kind: "ask", key: "ask-k1", ask: ask("k1", "p9"), agent: "x", space: "", workspaceId: null, at: 1 } } as DeckItem
  expect(firstCardIn([askCard], "a", new Set(["p9"]))).toBe("ask-k1")
})

test("marks sit round the drawing and follow it as it shrinks", () => {
  const spot = drawingSpot({ w: 400, h: 700 }, { w: 400, h: 400 }, { scale: 0.5, shift: -100 })
  expect(spot.cx).toBe(200)
  expect(spot.cy).toBe(250)
  const left = markPlace(0, spot)
  const right = markPlace(1, spot)
  expect(left.left).toBe(true)
  expect(right.left).toBe(false)
  expect(left.y).toBeLessThan(spot.cy)
})

test("a gate step nothing holds back waits on the owner: approve and skip show on it", () => {
  const spaces = [space("a", { plan: plan(step("Build", "done"), step("Merge to main", "open", { gate: true, why: "It changes main." }), step("Release", "open", { after: ["Merge to main"] })) })]
  const [p] = progress(spaces, [])
  expect(p).toMatchObject({ kind: "needs" })
  expect(p?.now).toEqual([{ key: "1:Merge to main", title: "Merge to main", who: null, state: "ask", line: "It changes main.", bar: null, gate: true }])
  expect(p?.next).toEqual([{ key: "2:Release", title: "Release", waits: "Merge to main" }])
})
