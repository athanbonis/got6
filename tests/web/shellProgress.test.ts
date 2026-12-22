import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { PlanItem } from "../../src/shared/leadPlan.js"
import type { Agent, FinishedJob, PendingPermission, Space, SpacePr } from "../../src/shared/types.js"
import { cardOrFirst, deckIdOfKey, firstCardIn, type DeckItem } from "../../web/src/deckCards.js"
import { cardsBySpace, doneLine, drawingSpot, foldMarks, leftShort, markDrift, MAX_MARKS, MAX_MARKS_WIDE, markPlace, markTap, panelMeta, projectProgress, type ProjectProgress } from "../../web/src/leadShell/shellProgress.js"
import { spaceRows } from "../../web/src/shell/shellSpaceRows.js"

const agent = (paneId: string, workspaceId: string, extra: Partial<Agent> = {}): Agent => ({ paneId, tabId: "t", workspaceId, name: paneId, agentType: "claude", status: "idle", sessionId: null, cwd: "/x", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null, ...extra })
const space = (id: string, extra: Partial<Space> = {}): Space => ({ id, label: `space-${id}`, homeFolder: null, homeLabel: null, topic: "", links: [], ...extra })
const decision = (id: string, about: Partial<Decision["about"]>, extra: Partial<Decision> = {}): Decision =>
  ({ id, title: "t", options: [], pick: null, why: "", assumed: [], priority: "today", about: { workspaceId: null, space: null, paneId: null, agent: null, sessionId: null, pr: null, ...about }, at: "2026-12-02T10:00:00.000Z", answer: null, ...extra }) as Decision
const ask = (id: string, paneId: string): PendingPermission => ({ id, paneId, toolName: "Bash", description: "npm test", at: 1 }) as PendingPermission
const step = (text: string, state: PlanItem["state"], extra: Partial<PlanItem> = {}): PlanItem => ({ text, state, at: "2026-12-22T09:00:00.000Z", ...extra })
const plan = (...items: PlanItem[]): Space["plan"] => ({ items, updatedAt: "2026-12-22T09:00:00.000Z" })

const NOW = new Date(2026, 11, 22, 15, 0).getTime()

function progress(spaces: Space[], agents: Agent[], asks: PendingPermission[] = [], decisions: Decision[] = []): ProjectProgress[] {
  const rows = spaceRows({ spaces, agents, asks, decisions, deskId: null })
  return projectProgress({ spaces, agents, rows, asks, decisions, deskId: null, now: NOW })
}

const project = (id: string, kind: ProjectProgress["kind"], cards = 0): ProjectProgress => ({ id, name: id, kind, short: kind, cards, repo: null, hasPlan: false, done: [], total: 0, now: [], next: [], queued: [], followUps: [], waiting: [], doneToday: [], quiet: "No agents", left: null })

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
  expect(p).toMatchObject({ id: "a", kind: "running", short: "1 running", hasPlan: true, total: 5 })
  expect(p?.done.map((part) => part.title)).toEqual(["Map the paths", "Move to a service"])
  expect(p?.now).toEqual([{ key: "2:Add the index", title: "Add the index", who: "migrator", state: "running", line: "Writing the migration", bar: { n: 2, of: 3 }, gate: false, detail: null, steps: null }])
  expect(p?.next).toEqual([
    { key: "3:Run the tests", title: "Run the tests", waits: "Add the index", detail: null },
    { key: "4:Ship it", title: "Ship it", waits: "Run the tests", detail: null },
  ])
  expect(doneLine(p!)).toBe("2 of 5 done · last: Move to a service")
  expect(panelMeta(p!)).toBe("Plan · 2 of 5 done")
})

test("no step list means no bar: nothing is made up", () => {
  const [p] = progress([space("a")], [agent("p1", "a", { status: "working", helpers: [{ id: "h", task: "Profiling the orders query" }] })])
  expect(p?.now).toEqual([{ key: "agent:p1", title: "p1", who: null, state: "running", line: "Helper: Profiling the orders query", bar: null, gate: false, detail: null, steps: null }])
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
  // a and c have nothing left in them but are not marked finished: unfinished.
  expect(out.map((p) => [p.id, p.kind])).toEqual([["a", "unfinished"], ["b", "idle"], ["c", "unfinished"]])
  expect(out[1]).toMatchObject({ kind: "idle", quiet: "No agents", next: [{ title: "Start", waits: null }] })
})

test("folding: up to six marks show each project, most urgent first", () => {
  const six = [project("i1", "idle"), project("r1", "running"), project("s1", "stuck"), project("n1", "needs", 1), project("i2", "idle"), project("r2", "running")]
  expect(MAX_MARKS).toBe(6)
  const marks = foldMarks(six)
  expect(marks.shown.map((p) => p.id)).toEqual(["n1", "s1", "r1", "r2", "i1", "i2"])
  expect(marks.folded).toEqual([])
  expect(marks.foldLabel).toBeNull()
})

test("folding: six stay on a phone and the rest fold, least urgent first", () => {
  const faint = Array.from({ length: 6 }, (_, i) => project(`u${i}`, "unfinished"))
  const marks = foldMarks([...faint, project("pay", "needs", 2), project("docs", "idle"), project("infra", "running"), project("web", "stuck"), project("api", "running")])
  expect(marks.shown.map((p) => p.id)).toEqual(["pay", "web", "infra", "api", "docs", "u0"])
  expect(marks.folded.map((p) => p.id)).toEqual(["u1", "u2", "u3", "u4", "u5"])
  expect(marks.foldLabel).toBe("+5 unfinished")
})

test("folding: the label says idle or more when that is what folds", () => {
  const running = Array.from({ length: MAX_MARKS }, (_, i) => project(`r${i}`, "running"))
  expect(foldMarks([...running, project("i", "idle"), project("j", "idle")]).foldLabel).toBe("+2 idle")
  expect(foldMarks([...running, project("i", "idle"), project("u", "unfinished")]).foldLabel).toBe("+2 more")
  expect(foldMarks([...running, project("r9", "running")]).foldLabel).toBe("+1 more")
})

test("folding: a wide screen shows ten before it folds", () => {
  const ten = Array.from({ length: 10 }, (_, i) => project(`u${i}`, "unfinished"))
  expect(foldMarks(ten, MAX_MARKS_WIDE)).toMatchObject({ folded: [], foldLabel: null })
  expect(foldMarks([...ten, project("last", "unfinished")], MAX_MARKS_WIDE)).toMatchObject({ foldLabel: "+1 unfinished", folded: [{ id: "last" }] })
})

test("drift: what needs the owner or is stuck stays still, running moves more than idle and unfinished", () => {
  expect(markDrift("needs", 0)).toBeNull()
  expect(markDrift("stuck", 3)).toBeNull()
  expect(markDrift("running", 0)?.px).toBe(6)
  expect(markDrift("idle", 0)?.px).toBe(2)
  expect(markDrift("unfinished", 0)?.px).toBe(2)
  const paces = Array.from({ length: 11 }, (_, i) => markDrift("running", i)).map((drift) => `${drift?.x}/${drift?.y}`)
  expect(new Set(paces).size).toBe(11)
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

test("waiting row jump: the deck pages to that row's own card, else the project's first card", () => {
  const cards: DeckItem[] = [
    { kind: "decision", id: "first", decision: decision("first", { workspaceId: "a" }) },
    { kind: "decision", id: "mine", decision: decision("mine", { workspaceId: "a" }) },
  ]
  expect(cardOrFirst(cards, deckIdOfKey("card-mine"), "a", new Set())).toBe("mine")
  expect(cardOrFirst(cards, deckIdOfKey("card-gone"), "a", new Set())).toBe("first")
  expect(cardOrFirst(cards, null, "a", new Set())).toBe("first")
  const askCard = { kind: "ask", id: "ask-k1", advice: null, card: { kind: "ask", key: "ask-k1", ask: ask("k1", "p9"), agent: "x", space: "", workspaceId: null, at: 1 } } as DeckItem
  expect(cardOrFirst([...cards, askCard], deckIdOfKey("ask-k1"), "a", new Set(["p9"]))).toBe("ask-k1")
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
  expect(p?.now).toEqual([{ key: "1:Merge to main", title: "Merge to main", who: null, state: "ask", line: "It changes main.", bar: null, gate: true, detail: null, steps: null }])
  expect(p?.next).toEqual([{ key: "2:Release", title: "Release", waits: "Merge to main", detail: null }])
})

test("a gate step whose own agent is at work shows the agent, not the buttons", () => {
  const spaces = [space("a", { plan: plan(step("Merge to main", "open", { gate: true, agent: "p1" })) })]
  expect(progress(spaces, [agent("p1", "a", { status: "working" })])[0]?.now).toMatchObject([{ state: "running", gate: false }])
  expect(progress(spaces, [agent("p1", "a")], [ask("x", "p1")])[0]?.now).toMatchObject([{ state: "ask", gate: false }])
  expect(progress(spaces, [agent("p1", "a")])[0]?.now).toMatchObject([{ state: "ask", gate: true }])
})

test("a step's details hold what its row does not already say", () => {
  const spaces = [
    space("a", {
      plan: plan(
        step("Map the paths", "done", { est: "~5 min", pr: { repo: "example/app", number: 12 }, result: { label: "Merged" } }),
        step("Add the index", "failed", { why: "Orders are slow.", branch: "add-index", result: { label: "Lock timeout" } }),
        step("Ship it", "open", { gate: true, why: "It changes main." }),
        step("Tell the team", "open", { after: ["Ship it"], why: "So they know.", est: "~2 min" }),
      ),
    }),
  ]
  const [p] = progress(spaces, [])
  expect(p?.done[0]?.detail).toEqual({ why: null, est: null, branch: null, pr: { label: "example/app/pull/12", url: "https://github.com/example/app/pull/12" }, result: { label: "Merged", url: null } })
  expect(p?.now[0]?.detail).toEqual({ why: "Orders are slow.", est: null, branch: "add-index", pr: null, result: null })
  expect(p?.now[1]).toMatchObject({ gate: true, line: "It changes main.", detail: null })
  expect(p?.next[0]?.detail).toEqual({ why: "So they know.", est: "~2 min", branch: null, pr: null, result: null })
})

test("an agent's written steps come with its part; counts alone give none", () => {
  const items = [{ text: "Read the query", state: "done" as const }, { text: "Try an index", state: "now" as const }]
  const listed = { done: 1, total: 2, items }
  const [p] = progress([space("a")], [agent("p1", "a", { status: "working", steps: listed }), agent("p2", "a", { status: "working", steps: { done: 1, total: 2 } })])
  expect(p?.now.map((part) => part.steps)).toEqual([listed, null])
})

const finished = (id: string, minutes: number, extra: Partial<FinishedJob> = {}): FinishedJob => ({ id, paneId: "old", name: "old", at: new Date(NOW - minutes * 60_000).toISOString(), said: "Added the index.", ...extra })

const pr = (n: number, state: SpacePr["state"]): SpacePr => ({ label: `#${n}`, url: `https://github.com/example/app/pull/${n}`, state })
const urls = (...prs: SpacePr[]): string[] => prs.map((one) => one.url)

test("a project with no agents, plan or follow-ups is unfinished, with today's jobs still in its panel", () => {
  const out = progress([space("a", { finished: [finished("r", 60)] }), space("b")], [])
  expect(out.map((p) => p.kind)).toEqual(["unfinished", "unfinished"])
  expect(out[0]).toMatchObject({ id: "a", short: "no agents", now: [], doneToday: [{ key: "r", text: "Added the index", who: "old" }] })
  expect(panelMeta(out[1]!)).toBe("No open PRs")
})

test("an unfinished project that waits on the owner is a normal mark", () => {
  const [p] = progress([space("a", { prs: [pr(1, "review")] })], [], [], [decision("d", { workspaceId: "a" })])
  expect(p).toMatchObject({ kind: "needs", left: null })
})

test("the words under an unfinished name say what its PRs wait for", () => {
  const words = (...prs: SpacePr[]): string => leftShort({ prs, merged: false, ask: false })
  expect(words(pr(1, "review"))).toBe("PR to review")
  expect(words(pr(1, "review"), pr(2, "review"), pr(3, "merged"))).toBe("2 PRs to review")
  expect(words(pr(1, "draft"))).toBe("PR in draft")
  expect(words(pr(1, "approved"))).toBe("PR approved")
  expect(words(pr(1, "draft"), pr(2, "review"))).toBe("2 PRs open")
  expect(words(pr(1, "unknown"))).toBe("PR open")
})

test("all merged asks Finished?; Keep stops asking until another PR is merged there", () => {
  const prs = [pr(1, "merged"), pr(2, "merged")]
  const [asked] = progress([space("a", { prs })], [])
  expect(asked).toMatchObject({ short: "finished?", left: { ask: true, merged: true } })
  expect(panelMeta(asked!)).toBe("2 of 2 PRs merged")
  const finish = { said: "keep" as const, seen: urls(...prs) }
  expect(progress([space("a", { prs, finish })], [])[0]).toMatchObject({ short: "all merged", left: { ask: false } })
  // A new one is open: not yet. Merged: it asks again.
  expect(progress([space("a", { prs: [...prs, pr(3, "review")], finish })], [])[0]).toMatchObject({ short: "PR to review", left: { ask: false } })
  expect(progress([space("a", { prs: [...prs, pr(3, "merged")], finish })], [])[0]).toMatchObject({ short: "finished?", left: { ask: true } })
})

test("Finished takes the mark off until a new PR, an agent or a plan comes", () => {
  const prs = [pr(1, "merged")]
  const finish = { said: "finished" as const, seen: urls(...prs) }
  expect(progress([space("a", { prs, finish })], [])).toEqual([])
  expect(progress([space("a", { prs: [...prs, pr(2, "draft")], finish })], [])[0]).toMatchObject({ kind: "unfinished", short: "PR in draft" })
  expect(progress([space("a", { prs, finish })], [agent("p1", "a", { status: "working" })])[0]).toMatchObject({ kind: "running" })
  expect(progress([space("a", { prs, finish, plan: plan(step("Start", "open")) })], [])[0]).toMatchObject({ kind: "idle" })
})

test("eight to eleven marks sit in rows that clear each other and the drawing", () => {
  const spot = { cx: 195, cy: 300, r: 100 }
  for (const count of [7, 8, 10, 11]) {
    const places = Array.from({ length: count }, (_, i) => markPlace(i, spot, count))
    for (const side of [true, false]) {
      const ys = places.filter((place) => place.left === side).map((place) => place.y)
      ys.slice(1).forEach((y, i) => expect(y - ys[i]!).toBeGreaterThanOrEqual(46))
    }
    // The words' nearest edge (16 px up or down) is outside the drawing.
    for (const place of places) expect(Math.hypot(place.x - spot.cx, Math.max(0, Math.abs(place.y - spot.cy) - 16))).toBeGreaterThan(spot.r)
  }
})

test("queued messages, follow-ups, waiting rows and done jobs come with their project", () => {
  const spaces = [space("a", { followUps: [{ id: "f", line: "After p1: run the tests", message: "m" }], finished: [finished("r", 190)] }), space("b")]
  const agents = [agent("p1", "a", { status: "working", leadQueue: [{ text: "rebase on #12", at: "t" }] }), agent("p2", "a"), agent("q", "b")]
  const cards = [decision("c", { paneId: "p1" }, { title: "Keep it?", options: ["Yes"] })]
  const [a, b] = progress(spaces, agents, [ask("x", "p2")], cards).sort((one, two) => one.id.localeCompare(two.id))
  expect(a?.queued.map((row) => row.text)).toEqual(["rebase on #12"])
  expect(a?.followUps.map((row) => row.line)).toEqual(["After p1: run the tests"])
  expect(a?.waiting.map((row) => row.key)).toEqual(["ask-x", "card-c"])
  expect(a?.doneToday.map((row) => row.text)).toEqual(["Added the index"])
  expect(b).toMatchObject({ queued: [], followUps: [], waiting: [], doneToday: [] })
})

test("a second tap on a project that waits on you opens its panel", () => {
  expect(markTap(project("a", "needs", 1), null)).toEqual({ kind: "card", spaceId: "a" })
  expect(markTap(project("a", "needs", 1), "a")).toEqual({ kind: "panel", id: "a" })
  expect(markTap(project("a", "needs", 1), "b")).toEqual({ kind: "card", spaceId: "a" })
})
