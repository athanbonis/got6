import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Agent, PendingPermission, Space } from "../../src/shared/types.js"
import { buildList, findAgent, helperText } from "../../web/src/liveGraphListView.js"
import { buildGraph, summaryLine } from "../../web/src/liveGraphModel.js"

const agent = (paneId: string, workspaceId: string, extra: Partial<Agent> = {}): Agent => ({ paneId, tabId: "t", workspaceId, name: paneId, agentType: "claude", status: "idle", sessionId: null, cwd: "C:/x", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null, ...extra })
const space = (id: string, extra: Partial<Space> = {}): Space => ({ id, label: `Space ${id}`, homeFolder: null, homeLabel: null, topic: "", links: [], ...extra })
const none = { asks: [], decisions: [], deskId: null }

test("spaces that need the owner come first, then those at work, else their own order", () => {
  const list = buildList({
    ...none,
    spaces: ["a", "b", "c", "d", "e"].map((id) => space(id)),
    agents: [agent("a1", "a"), agent("b1", "b", { status: "working" }), agent("c1", "c"), agent("d1", "d", { status: "blocked" }), agent("e1", "e", { status: "working" })],
  })
  expect(list.spaces.map((item) => item.id)).toEqual(["d", "b", "e", "a", "c"])
  expect(list.spaces.map((item) => item.text)).toEqual(["1 waiting on you", "1 working", "1 working", "all quiet", "all quiet"])
})

test("the list leaves out what the graph leaves out: the desk, the lead, gone agents and spaces without agents", () => {
  const list = buildList({ ...none, deskId: "desk", spaces: [space("desk"), space("a"), space("empty")], agents: [agent("x", "desk"), agent("lead", "a", { deskLead: true }), agent("old", "a", { gone: true }), agent("a1", "a")] })
  expect(list.spaces.map((item) => [item.id, item.agents.map((one) => one.paneId)])).toEqual([["a", ["a1"]]])
})

test("the list has every agent and space, past the graph's limits, and says the same about each", () => {
  const spaces = Array.from({ length: 40 }, (_, i) => space(`s${i}`))
  const agents = spaces.flatMap((item) => Array.from({ length: 8 }, (_, i) => agent(`${item.id}-${i}`, item.id, { status: i === 0 ? "working" : "idle", subagents: i === 1 ? ["Explore"] : [], steps: { done: 1, total: 4, now: "Test" } })))
  const input = { ...none, spaces, agents }
  const list = buildList(input)
  expect(list.spaces).toHaveLength(40)
  expect(list.spaces.every((item) => item.agents.length === 8)).toBe(true)
  for (const drawn of buildGraph(input).spaces.flatMap((item) => item.agents)) {
    const { x: _x, y: _y, side: _side, ...facts } = drawn
    expect(findAgent(list, drawn.paneId)?.agent).toEqual(facts)
  }
})

test("asks and open decisions count for the owner, also one about a space alone", () => {
  const about = { workspaceId: "b", space: null, paneId: null, agent: null, sessionId: null, pr: null }
  const list = buildList({ ...none, spaces: [space("a"), space("b")], agents: [agent("a1", "a", { status: "working" }), agent("b1", "b")], asks: [{ paneId: "a1" } as PendingPermission], decisions: [{ id: "d", about, answer: null } as Decision] })
  expect(list.spaces.map((item) => item.text)).toEqual(["1 waiting on you", "needs you"])
  expect(summaryLine(list)).toBe("2 need you")
})

test("the open sheet follows its agent and ends when the agent is gone", () => {
  const spaces = [space("a")]
  expect(findAgent(buildList({ ...none, spaces, agents: [agent("a1", "a", { status: "working" })] }), "a1")?.agent.text).toBe("working")
  expect(findAgent(buildList({ ...none, spaces, agents: [agent("a1", "a", { gone: true })] }), "a1")).toBeNull()
  expect(findAgent(buildList({ ...none, spaces, agents: [agent("a1", "a")] }), null)).toBeNull()
})

test("a helper is its task, else its type, with its model", () => {
  expect(helperText({ task: "Map the API", type: "Explore", model: "haiku" })).toBe("Map the API · haiku")
  expect(helperText({ type: "Explore" })).toBe("Explore")
  expect(helperText({})).toBe("Helper")
})
