import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { agoText, diffSnapshots, pillText, snapshotOf, startEvent } from "../../web/src/liveEvents.js"
import { anchors, buildGraph, CENTRE, DOT_COL, dotRect, textRect, labelY, lastActivity, MAX_SPACES, NODE_H, NODE_W, nodeDot, nodeState, pickSpaces, spokeAt, spokeKind, spokePath, STAGE_H, STAGE_W, stateText, summaryLine, textSide, topicLine } from "../../web/src/liveGraphModel.js"
import { backgroundAllowed, backgroundMoving, BACK_AFTER_MS, landingGraphShown, pausedNote, TYPING_PAUSE_MS } from "../../web/src/liveCalm.js"
import { readActivityMode, readLiveBackground, readLiveOnBattery, writeActivityMode, writeLiveBackground, writeLiveOnBattery } from "../../web/src/liveGraphPref.js"

function agent(extra: Partial<Agent> = {}): Agent {
  return { paneId: "p1", tabId: "t1", workspaceId: "w1", name: "alpha", agentType: "claude", status: "idle", sessionId: null, cwd: "C:/x", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null, ...extra }
}
function space(id: string, extra: Partial<Space> = {}): Space {
  return { id, label: `Space ${id}`, homeFolder: null, homeLabel: null, topic: "", links: [], ...extra }
}
const decision = (about: Partial<Decision["about"]>, extra: Partial<Decision> = {}): Decision =>
  ({ id: "d1", title: "t", options: [], pick: null, why: "", assumed: [], priority: "today", about: { workspaceId: null, space: null, paneId: null, agent: null, sessionId: null, pr: null, ...about }, at: "2026-12-02T10:00:00.000Z", answer: null, ...extra }) as Decision
const message = (extra: Record<string, unknown>): Message => ({ id: "m", workspaceId: "w1", paneId: "p1", agentName: "alpha", at: "2026-12-02T10:00:00.000Z", kind: "reply", text: "hi", transcriptPath: "", ...extra }) as Message
const empty = { asks: [], decisions: [], deskId: null }

test("states and their words", () => {
  expect(nodeState({ status: "working" }, false)).toBe("working")
  expect(nodeState({ status: "working", leadQueued: { text: "x", at: "" } }, false)).toBe("coordinating")
  expect(nodeState({ status: "idle" }, false)).toBe("idle")
  expect(nodeState({ status: "blocked" }, false)).toBe("waiting")
  expect(nodeState({ status: "working" }, true)).toBe("waiting")
  expect(nodeState({ status: "idle", subagents: ["Explore"] }, false)).toBe("working")
  expect(stateText("coordinating", 1, 0)).toBe("1 message queued")
  expect(stateText("working", 0, 2)).toBe("working · 2 helpers")
})

test("an idle agent with running helpers shows as working, with the helper count and its steps", () => {
  const one = agent({ status: "idle", subagents: ["Explore"], steps: { done: 2, total: 8, now: "Rebuild public docs" } })
  const graph = buildGraph({ spaces: [space("w1")], agents: [one, agent({ paneId: "p2", status: "idle", subagents: ["a", "b"] })], ...empty })
  const [first, second] = graph.spaces[0].agents
  expect(first.state).toBe("working")
  expect(first.text).toBe("working · 1 helper")
  expect(first.progress).toEqual({ percent: 25, text: "2/8 · Rebuild public docs" })
  expect(second.text).toBe("working · 2 helpers")
  expect(second.progress).toBeNull()
})

test("the desk space and the lead are left out; spaces get colours, never red", () => {
  const graph = buildGraph({ ...empty, deskId: "desk", spaces: [space("desk"), space("w1", { topic: "faster pay" }), space("w2")], agents: [agent({ paneId: "lead", workspaceId: "desk", deskLead: true }), agent({ paneId: "a" }), agent({ paneId: "b", workspaceId: "w2", gone: true })] })
  expect(graph.spaces.map((s) => s.id)).toEqual(["w1"])
  expect(graph.spaces[0].topic).toBe("faster pay")
  expect(graph.spaces[0].agents.map((a) => a.paneId)).toEqual(["a"])
  expect(graph.spaces.map((s) => s.tone)).not.toContain("red" as never)
})

test("an open ask or card turns the agent and its space to waiting; answered cards do not", () => {
  const input = { spaces: [space("w1"), space("w2")], agents: [agent({ paneId: "a" }), agent({ paneId: "b", workspaceId: "w2" })], deskId: null }
  const withAsk = buildGraph({ ...input, asks: [{ id: "k", paneId: "a", toolName: "Bash", description: "", at: 1 }], decisions: [] })
  expect(withAsk.spaces[0].agents[0].state).toBe("waiting")
  expect(withAsk.spaces[0].needsOwner).toBe(true)
  expect(withAsk.spaces[1].needsOwner).toBe(false)
  expect(withAsk.needsOwner).toBe(1)
  const card = buildGraph({ ...input, asks: [], decisions: [decision({ paneId: "b", workspaceId: "w2" })] })
  expect(card.spaces[1].agents[0].state).toBe("waiting")
  const answered = buildGraph({ ...input, asks: [], decisions: [decision({ paneId: "b" }, { answer: { option: 0, at: "x" } })] })
  expect(answered.needsOwner).toBe(0)
  expect(answered.spaces[1].agents[0].state).toBe("idle")
})

test("the first eight spaces stay on the stage; every space with agents is shown up to the cap", () => {
  const spaces = Array.from({ length: 12 }, (_, i) => space(`w${i}`))
  const agents = spaces.flatMap((s, i) => Array.from({ length: i % 9 }, (_, j) => agent({ paneId: `${s.id}-${j}`, workspaceId: s.id })))
  const graph = buildGraph({ ...empty, spaces, agents })
  expect(graph.spaces).toHaveLength(10)
  expect(graph.hiddenSpaces).toBe(0)
  for (const s of graph.spaces.slice(0, 8)) {
    expect(s.agents.length).toBeLessThanOrEqual(6)
    for (const c of s.agents) {
      expect(c.x).toBeGreaterThanOrEqual(0)
      expect(c.y).toBeGreaterThanOrEqual(0)
      expect(c.x + NODE_W).toBeLessThanOrEqual(STAGE_W)
      expect(c.y + NODE_H).toBeLessThanOrEqual(STAGE_H)
    }
  }
  expect(graph.spaces.some((s) => s.hidden > 0)).toBe(true)
})

test("spokes: tinted when the agent needs the owner, dashed when idle", () => {
  expect(spokeKind("waiting")).toBe("needs")
  expect(spokeKind("idle")).toBe("idle")
  expect(spokeKind("working")).toBe("live")
  expect(spokeKind("coordinating")).toBe("live")
})

test("a spoke is a gentle curve from the lead to the agent's dot", () => {
  const to = { x: 300, y: 210 }
  expect(spokeAt(CENTRE, to, 0)).toEqual(CENTRE)
  expect(spokeAt(CENTRE, to, 1)).toEqual(to)
  const mid = spokeAt(CENTRE, to, 0.5)
  // Off the straight line, but not far.
  const straight = { x: (CENTRE.x + to.x) / 2, y: (CENTRE.y + to.y) / 2 }
  const off = Math.hypot(mid.x - straight.x, mid.y - straight.y)
  expect(off).toBeGreaterThan(5)
  expect(off).toBeLessThan(Math.hypot(to.x - CENTRE.x, to.y - CENTRE.y) * 0.1)
  expect(spokePath(CENTRE, to)).toMatch(/^M600 360 Q[\d.-]+ [\d.-]+ 300 210$/)
})

test("text sits away from the lead, and the dot keeps a hit column of at least 24px", () => {
  expect(textSide({ x: 170 })).toBe("left")
  expect(textSide({ x: 600 })).toBe("right")
  expect(textSide({ x: 1030 })).toBe("right")
  expect(DOT_COL).toBeGreaterThanOrEqual(24)
  const right = nodeDot({ x: 100, y: 50, side: "right" })
  const left = nodeDot({ x: 100, y: 50, side: "left" })
  expect(right.x).toBe(100 + DOT_COL / 2)
  expect(left.x).toBe(100 + NODE_W - DOT_COL / 2)
  const spaces = Array.from({ length: 8 }, (_, i) => space(`w${i}`))
  const graph = buildGraph({ ...empty, spaces, agents: spaces.map((s, i) => agent({ paneId: `p${i}`, workspaceId: s.id })) })
  for (const s of graph.spaces) {
    for (const a of s.agents) {
      const dot = nodeDot(a)
      // The dot is on the node's side nearer the lead.
      if (a.side === "left") expect(dot.x).toBeGreaterThan(a.x + NODE_W / 2)
      else expect(dot.x).toBeLessThan(a.x + NODE_W / 2)
    }
  }
  expect(graph.spaces.some((s) => s.agents[0].side === "left")).toBe(true)
})

test("the line under the lead counts work and needs", () => {
  const working = agent({ paneId: "a", status: "working" })
  const graph = buildGraph({ spaces: [space("w1")], agents: [working, agent({ paneId: "b", status: "working" }), agent({ paneId: "c" })], asks: [{ id: "k", paneId: "c", toolName: "Bash", description: "", at: 1 }], decisions: [], deskId: null })
  expect(summaryLine(graph)).toBe("2 working · 1 needs you")
  expect(summaryLine({ spaces: [], needsOwner: 2 })).toBe("2 need you")
  expect(summaryLine(buildGraph({ ...empty, spaces: [space("w1")], agents: [agent()] }))).toBe("all quiet")
  expect(summaryLine({ spaces: [], needsOwner: 0 })).toBe("no agents")
})

const NOW = Date.parse("2026-12-02T12:00:00.000Z")
const snap = (agents: Agent[], messages: Message[] = [], needs = 0) => snapshotOf(agents, messages, needs)

test("the first look has nothing before it, so nothing moves", () => {
  expect(diffSnapshots(null, snap([agent()]), NOW)).toEqual({ flows: [], events: [] })
  expect(diffSnapshots(snap([agent()]), snap([agent()]), NOW)).toEqual({ flows: [], events: [] })
  // Agents arriving after an empty first poll are not "joined" events.
  expect(diffSnapshots(snap([]), snap([agent()], [], 2), NOW)).toEqual({ flows: [], events: [] })
})

test("a lead message out, a reply in, helpers started", () => {
  const before = snap([agent()], [])
  const sent = diffSnapshots(before, snap([agent()], [message({ kind: "prompt", lead: "Got6", at: "2026-12-02T11:59:58.000Z" })]), NOW)
  expect(sent.flows).toEqual([{ paneId: "p1", kind: "out" }])
  expect(sent.events[0].text).toBe("lead sent a message to alpha")
  const queued = diffSnapshots(before, snap([agent({ leadQueued: { text: "x", at: "" } })]), NOW)
  expect(queued.flows).toEqual([{ paneId: "p1", kind: "out" }])
  const reply = diffSnapshots(before, snap([agent()], [message({})]), NOW)
  expect(reply.flows).toEqual([{ paneId: "p1", kind: "in" }])
  const helpers = diffSnapshots(before, snap([agent({ subagents: ["Explore", "Plan"] })]), NOW)
  expect(helpers.flows).toEqual([{ paneId: "p1", kind: "helpers" }])
  expect(helpers.events[0].text).toBe("alpha started 2 helpers")
})

test("an owner's own prompt is not a lead message; blocked and new needs are events", () => {
  const before = snap([agent()])
  expect(diffSnapshots(before, snap([agent()], [message({ kind: "prompt", text: "x", queued: false })]), NOW).flows).toEqual([])
  const blocked = diffSnapshots(before, snap([agent({ status: "blocked" })], [], 1), NOW)
  expect(blocked.events.map((e) => e.text)).toEqual(["alpha is waiting on you", "something needs you"])
})

test("the pill says what and how long ago", () => {
  expect(agoText(35_000)).toBe("35 s ago")
  expect(agoText(5 * 60_000)).toBe("5 min ago")
  expect(agoText(3 * 3600_000)).toBe("3 h ago")
  expect(pillText({ text: "alpha replied", at: NOW - 35_000 }, NOW)).toBe("alpha replied · 35 s ago")
  expect(pillText(null, NOW)).toBe("no events yet")
  expect(startEvent([agent()], [message({ at: "2026-12-02T11:00:00.000Z" }), message({ at: "2026-12-02T11:30:00.000Z" })])).toEqual({ text: "alpha replied", at: Date.parse("2026-12-02T11:30:00.000Z") })
  expect(startEvent([agent()], [])).toBeNull()
})

test("the landing graph: shown calm, gone while a card needs the owner or after typing, back after idle minutes", () => {
  expect(landingGraphShown({ lastActive: null, now: NOW })).toBe(true)
  expect(landingGraphShown({ lastActive: NOW - 1000, now: NOW })).toBe(false)
  expect(landingGraphShown({ lastActive: NOW - BACK_AFTER_MS, now: NOW })).toBe(true)
})

test("the background graph: off unless switched on, off with reduced motion or battery, paused while typing or hidden", () => {
  expect(backgroundAllowed({ on: false, reduceMotion: false, onBattery: false })).toBe(false)
  expect(backgroundAllowed({ on: true, reduceMotion: true, onBattery: false })).toBe(false)
  expect(backgroundAllowed({ on: true, reduceMotion: false, onBattery: true })).toBe(false)
  expect(backgroundAllowed({ on: true, reduceMotion: false, onBattery: false })).toBe(true)
  expect(backgroundAllowed({ on: true, reduceMotion: false, onBattery: true, showOnBattery: true })).toBe(true)
  expect(backgroundAllowed({ on: true, reduceMotion: true, onBattery: true, showOnBattery: true })).toBe(false)
  expect(backgroundMoving({ lastKey: NOW - 100, now: NOW, hidden: false })).toBe(false)
  expect(backgroundMoving({ lastKey: NOW - TYPING_PAUSE_MS, now: NOW, hidden: false })).toBe(true)
  expect(backgroundMoving({ lastKey: null, now: NOW, hidden: true })).toBe(false)
})

test("the Settings note says why the background is paused", () => {
  const base = { on: true, reduceMotion: false, onBattery: false, showOnBattery: false, windows: true }
  expect(pausedNote(base)).toBeNull()
  expect(pausedNote({ ...base, on: false, onBattery: true })).toBeNull()
  expect(pausedNote({ ...base, onBattery: true })).toBe("Paused on battery")
  expect(pausedNote({ ...base, onBattery: true, showOnBattery: true })).toBeNull()
  expect(pausedNote({ ...base, reduceMotion: true })).toBe("Paused: animations off in Windows")
  expect(pausedNote({ ...base, reduceMotion: true, windows: false })).toBe("Paused: animations off in your system settings")
  expect(pausedNote({ ...base, reduceMotion: true, onBattery: true })).toBe("Paused: animations off in Windows")
})

test("the preferences default to Live and background off, and survive blocked storage", () => {
  const data = new Map<string, string>()
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) }
  expect(readLiveBackground(store)).toBe(false)
  expect(readActivityMode(store)).toBe("live")
  writeLiveBackground(true, store)
  writeActivityMode("list", store)
  expect(readLiveBackground(store)).toBe(true)
  expect(readActivityMode(store)).toBe("list")
  writeActivityMode("jobs", store)
  expect(readActivityMode(store)).toBe("jobs")
  data.set("got6:activityMode", "nonsense")
  expect(readActivityMode(store)).toBe("live")
  const boom = (): never => {
    throw new Error("blocked")
  }
  const blocked = { getItem: boom, setItem: boom }
  expect(readLiveBackground(blocked)).toBe(false)
  expect(readActivityMode(blocked)).toBe("live")
  expect(() => writeActivityMode("live", blocked)).not.toThrow()
  expect(readLiveBackground(null)).toBe(false)
  expect(readLiveOnBattery(store)).toBe(false)
  writeLiveOnBattery(true, store)
  expect(readLiveOnBattery(store)).toBe(true)
  expect(readLiveOnBattery(blocked)).toBe(false)
})

test("spaces without agents are left out", () => {
  const graph = buildGraph({ ...empty, spaces: [space("brief"), space("w1")], agents: [agent()] })
  expect(graph.spaces.map((s) => s.id)).toEqual(["w1"])
  expect(graph.hiddenSpaces).toBe(0)
})

test("the cut keeps spaces that need the owner or work, then the most recent; a chip counts the rest", () => {
  const spaces = Array.from({ length: 40 }, (_, i) => space(`w${i}`))
  const agents = spaces.map((s, i) => agent({ paneId: `p${i}`, workspaceId: s.id, status: s.id === "w39" ? "working" : s.id === "w38" ? "blocked" : "idle" }))
  const activity = new Map([["w37", 5000], ["w36", 4000], ["w35", 3000]])
  const graph = buildGraph({ ...empty, spaces, agents, activity })
  const ids = graph.spaces.map((s) => s.id)
  expect(ids).toHaveLength(MAX_SPACES)
  expect(graph.hiddenSpaces).toBe(4)
  for (const id of ["w39", "w38", "w37", "w36", "w35"]) expect(ids).toContain(id)
  // Placed in the spaces' own order.
  expect(ids).toEqual([...ids].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))))
  expect(pickSpaces([{ id: "a" }, { id: "b" }], () => ({ needs: false, working: false, at: 0 }), 5)).toEqual({ used: [{ id: "a" }, { id: "b" }], cut: 0 })
})

test("last activity per space from messages", () => {
  const map = lastActivity([message({ workspaceId: "w1", at: "2026-12-02T10:00:00.000Z" }), message({ workspaceId: "w1", at: "2026-12-02T11:00:00.000Z" }), message({ workspaceId: "w2", at: "bad" })])
  expect(map.get("w1")).toBe(Date.parse("2026-12-02T11:00:00.000Z"))
  expect(map.has("w2")).toBe(false)
})

test("a topic is one short line, long pieces dropped", () => {
  expect(topicLine("")).toBe("")
  expect(topicLine("faster pay")).toBe("faster pay")
  expect(topicLine("PR #189 · marketdataprojectionsapi-service · open")).toBe("PR #189 · open")
  expect(topicLine("line one\nline two is here and long")).toBe("line one line two is here…")
  expect(Array.from(topicLine("x".repeat(80))).length).toBeLessThanOrEqual(26)
})

test("a label never sits on its own cards", () => {
  expect(labelY(200, 300)).toBe(160)
  expect(labelY(12, 66)).toBe(74)
  expect(labelY(12, STAGE_H - 4)).toBe(4)
})

test("anchors: the first ring is as before; more spaces fill outer rings without overlapping anchors", () => {
  expect(anchors(8)).toHaveLength(8)
  const many = anchors(MAX_SPACES)
  expect(many).toHaveLength(MAX_SPACES)
  const keys = new Set(many.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`))
  expect(keys.size).toBe(MAX_SPACES)
  expect(anchors(1)[0]).toEqual({ x: 600, y: 90 })
})

test("a node's dot square and text box sit side by side", () => {
  for (const side of ["left", "right"] as const) {
    const node = { x: 100, y: 50, side }
    const dot = dotRect(node)
    const text = textRect(node)
    expect(dot.w).toBeGreaterThanOrEqual(24)
    expect(dot.x + dot.w <= text.x || text.x + text.w <= dot.x).toBe(true)
    expect(nodeDot(node).x).toBe(dot.x + dot.w / 2)
  }
})
