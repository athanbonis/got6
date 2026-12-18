import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Agent, PendingPermission, Space } from "../../src/shared/types.js"
import { layerAtY } from "../../web/src/shell/shellGeometry.js"
import { SPACES_CLOSED, artSize, agentLine, openHint, pressSpaces, tapLayer, agentState, spaceRows, spacesSummary, stateText, topicLine, visibleRows } from "../../web/src/shell/shellSpaceRows.js"

const agent = (paneId: string, workspaceId: string, extra: Partial<Agent> = {}): Agent => ({ paneId, tabId: "t", workspaceId, name: paneId, agentType: "claude", status: "idle", sessionId: null, cwd: "C:/x", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null, ...extra })
const space = (id: string, extra: Partial<Space> = {}): Space => ({ id, label: `Space ${id}`, homeFolder: null, homeLabel: null, topic: "", links: [], ...extra })
const none = { asks: [], decisions: [], deskId: null }
const decision = (about: Partial<Decision["about"]>, extra: Partial<Decision> = {}): Decision =>
  ({ id: "d1", title: "t", options: [], pick: null, why: "", assumed: [], priority: "today", about: { workspaceId: null, space: null, paneId: null, agent: null, sessionId: null, pr: null, ...about }, at: "2026-12-02T10:00:00.000Z", answer: null, ...extra }) as Decision

test("states and their words", () => {
  expect(agentState({ status: "working" }, false)).toBe("working")
  expect(agentState({ status: "working", leadQueued: { text: "x", at: "" } }, false)).toBe("coordinating")
  expect(agentState({ status: "idle" }, false)).toBe("idle")
  expect(agentState({ status: "blocked" }, false)).toBe("waiting")
  expect(agentState({ status: "working" }, true)).toBe("waiting")
  expect(agentState({ status: "idle", subagents: ["Explore"] }, false)).toBe("working")
  expect(stateText("coordinating", 1, 0)).toBe("1 message queued")
  expect(stateText("working", 0, 2)).toBe("working · 2 helpers")
})

test("spaces that need the owner come first, then those at work, else their own order", () => {
  const view = spaceRows({
    ...none,
    spaces: ["a", "b", "c", "d", "e"].map((id) => space(id)),
    agents: [agent("a1", "a"), agent("b1", "b", { status: "working" }), agent("c1", "c"), agent("d1", "d", { status: "blocked" }), agent("e1", "e", { status: "working" })],
  })
  expect(view.rows.map((row) => row.id)).toEqual(["d", "b", "e", "a", "c"])
  expect(view.rows.map((row) => row.text)).toEqual(["1 waiting on you", "1 working", "1 working", "all quiet", "all quiet"])
  expect(view.rows.map((row) => row.needs)).toEqual([true, false, false, false, false])
})

test("the desk, the lead, gone agents and spaces without agents are left out", () => {
  const view = spaceRows({ ...none, deskId: "desk", spaces: [space("desk"), space("a"), space("empty")], agents: [agent("x", "desk"), agent("lead", "a", { deskLead: true }), agent("old", "a", { gone: true }), agent("a1", "a")] })
  expect(view.rows.map((row) => [row.id, row.agents.map((one) => one.paneId)])).toEqual([["a", ["a1"]]])
})

test("every space and agent is listed, with helpers and steps in the agent's line", () => {
  const spaces = Array.from({ length: 40 }, (_, i) => space(`s${i}`))
  const agents = spaces.flatMap((item) => Array.from({ length: 8 }, (_, i) => agent(`${item.id}-${i}`, item.id)))
  const view = spaceRows({ ...none, spaces, agents })
  expect(view.rows).toHaveLength(40)
  expect(view.rows.every((row) => row.agents.length === 8)).toBe(true)
  const busy = spaceRows({ ...none, spaces: [space("a")], agents: [agent("a1", "a", { status: "idle", subagents: ["Explore"], steps: { done: 2, total: 8, now: "Rebuild docs" } })] }).rows[0].agents[0]
  expect(busy.state).toBe("working")
  expect(agentLine(busy)).toBe("working · 1 helper · 2/8 · Rebuild docs")
})

test("asks and open decisions count for the owner, also one about a space alone; answered ones do not", () => {
  const about = { workspaceId: "b" }
  const input = { ...none, spaces: [space("a"), space("b")], agents: [agent("a1", "a", { status: "working" }), agent("b1", "b")] }
  const view = spaceRows({ ...input, asks: [{ paneId: "a1" } as PendingPermission], decisions: [decision(about)] })
  expect(view.rows.map((row) => row.text)).toEqual(["1 waiting on you", "decision waits"])
  expect(view.needsOwner).toBe(2)
  expect(spacesSummary(view)).toBe("2 need you")
  expect(spaceRows({ ...input, decisions: [decision(about, { answer: { option: 0, at: "x" } })] }).needsOwner).toBe(0)
})

test("the line above the rows counts work and needs", () => {
  const input = { ...none, spaces: [space("w1")], agents: [agent("a", "w1", { status: "working" }), agent("b", "w1", { status: "working" }), agent("c", "w1")] }
  expect(spacesSummary(spaceRows({ ...input, asks: [{ paneId: "c" } as PendingPermission] }))).toBe("2 working · 1 needs you")
  expect(spacesSummary(spaceRows({ ...input, agents: [agent("c", "w1")] }))).toBe("all quiet")
  expect(spacesSummary({ rows: [], needsOwner: 0 })).toBe("no agents")
})

test("a topic is one short line, long pieces dropped", () => {
  expect(topicLine("faster pay · acme-payments-service-repo")).toBe("faster pay")
  expect(topicLine("  ")).toBe("")
  expect(Array.from(topicLine("x".repeat(60))).length).toBeLessThanOrEqual(26)
})

test("with nothing picked the list holds what the header counts: waiting agents first, then working; idle only when a space has neither", () => {
  const view = spaceRows({ ...none, spaces: [space("a"), space("b"), space("c")], agents: [agent("a1", "a"), agent("a3", "a", { status: "working" }), agent("a2", "a", { status: "blocked" }), agent("b1", "b", { status: "working" }), agent("c1", "c")] })
  expect(visibleRows(view, null).map((row) => [row.id, row.agents.map((one) => one.paneId)])).toEqual([["a", ["a2", "a3"]], ["b", ["b1"]]])
  expect(visibleRows(view, "b").map((row) => [row.id, row.agents.length])).toEqual([["b", 1]])
  expect(visibleRows(view, "gone")).toEqual([])
  expect(visibleRows(spaceRows({ ...none, spaces: [space("b")], agents: [agent("b1", "b")] }), null)).toEqual([])
  const idleNeeds = spaceRows({ ...none, spaces: [space("d")], agents: [agent("d1", "d")], decisions: [decision({ paneId: null, workspaceId: "d" })] })
  expect(visibleRows(idleNeeds, null).map((row) => [row.id, row.agents.map((one) => one.paneId)])).toEqual([["d", ["d1"]]])
  expect(visibleRows(idleNeeds, null)[0].text).toBe("decision waits")
  expect(agentLine(visibleRows(idleNeeds, null)[0].agents[0])).toBe("")
  expect(agentLine(visibleRows(idleNeeds, "d")[0].agents[0])).toBe("idle")
})

test("a press lands on the nearest open layer, none outside the stack", () => {
  // 400x280: scale 0.5, step 28; five layers centred at y 140.
  expect([84, 112, 140, 168, 196].map((y) => layerAtY(y, 400, 280, 5))).toEqual([0, 1, 2, 3, 4])
  expect(layerAtY(150, 400, 280, 5)).toBe(2)
  expect(layerAtY(10, 400, 280, 5)).toBeNull()
  expect(layerAtY(270, 400, 280, 5)).toBeNull()
  expect(layerAtY(100, 400, 280, 0)).toBeNull()
  expect(layerAtY(140, 400, 280, 5, undefined, 200)).toBe(2)
  expect(layerAtY(140, 400, 280, 5, undefined, 20)).toBeNull()
  expect(layerAtY(140, 400, 280, 5, undefined, 390)).toBeNull()
})

test("artSize: a phone box sizes the drawing from its width, a wide box fits it inside", () => {
  expect(artSize({ w: 0, h: 0 })).toEqual({ w: 0, h: 0 })
  expect(artSize({ w: 350, h: 120 })).toEqual({ w: 455, h: 319 })
  expect(artSize({ w: 640, h: 360 })).toEqual({ w: 514, h: 360 })
})

test("pressSpaces: whole opens, a layer picks and unpicks, off the layers closes", () => {
  const open = pressSpaces(SPACES_CLOSED, "w1")
  expect(open).toEqual({ open: true, picked: null })
  const picked = pressSpaces(open, "w1")
  expect(picked).toEqual({ open: true, picked: "w1" })
  expect(pressSpaces(picked, "w2")).toEqual({ open: true, picked: "w2" })
  expect(pressSpaces(picked, "w1")).toEqual({ open: true, picked: null })
  expect(pressSpaces(picked, null)).toEqual(SPACES_CLOSED)
})

test("tapLayer: the first press picks, a second on the picked layer opens its space", () => {
  const open = pressSpaces(SPACES_CLOSED, null)
  expect(tapLayer(open, "w1")).toEqual({ kind: "pick", next: { open: true, picked: "w1" } })
  const picked = { open: true, picked: "w1" }
  expect(tapLayer(picked, "w1")).toEqual({ kind: "open", spaceId: "w1" })
  expect(tapLayer(picked, "w2")).toEqual({ kind: "pick", next: { open: true, picked: "w2" } })
  expect(tapLayer(picked, null)).toEqual({ kind: "pick", next: SPACES_CLOSED })
})

test("tapLayer: more only picks and unpicks", () => {
  expect(tapLayer({ open: true, picked: "more" }, "more")).toEqual({ kind: "pick", next: { open: true, picked: null } })
})

test("openHint: names the picked space, none for more or no rows", () => {
  expect(openHint({ id: "w1", label: "Alpha" }, 2)).toBe("Open Alpha")
  expect(openHint({ id: "more", label: "More" }, 2)).toBeNull()
  expect(openHint({ id: "w1", label: "Alpha" }, 0)).toBeNull()
  expect(openHint(undefined, 2)).toBeNull()
})
