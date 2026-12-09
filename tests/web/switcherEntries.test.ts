import { expect, test } from "vitest"
import type { Agent, Space } from "../../src/shared/types.js"
import { entryLabel, switcherEntries } from "../../web/src/switcherEntries.js"

function agent(paneId: string, name: string, extra: Partial<Agent> = {}): Agent {
  return {
    paneId,
    tabId: paneId.replace(":p", ":t"),
    workspaceId: paneId.split(":")[0],
    name,
    agentType: "claude",
    status: "idle",
    sessionId: null,
    cwd: "",
    managed: true,
    gone: false,
    subagents: [],
    usage: null,
    delegate: false,
    model: null,
    avatar: null,
    ...extra,
  }
}

const spaces: Space[] = [
  { id: "w1", label: "billing", homeFolder: null, homeLabel: null, topic: "", links: [] },
  { id: "w2", label: "Search-API", homeFolder: null, homeLabel: null, topic: "", links: [] },
]
const agents = [agent("w1:p1", "planner"), agent("w2:p1", "searcher"), agent("w2:p2", "old", { gone: true }), agent("w9:p1", "stray")]

test("an empty query lists Activity, then spaces, then live agents in known spaces", () => {
  expect(switcherEntries("", spaces, agents).map(entryLabel)).toEqual([
    "Activity",
    "billing",
    "Search-API",
    "planner · billing",
    "searcher · Search-API",
  ])
})

test("filters by case-insensitive substring, spaces before agents", () => {
  expect(switcherEntries("SEARCH", spaces, agents).map(entryLabel)).toEqual(["Search-API", "searcher · Search-API"])
  expect(switcherEntries("  plan ", spaces, agents).map(entryLabel)).toEqual(["planner · billing"])
  expect(switcherEntries("act", spaces, agents).map(entryLabel)).toEqual(["Activity"])
  expect(switcherEntries("nothing", spaces, agents)).toEqual([])
})

test("agent entries carry what picking needs", () => {
  expect(switcherEntries("planner", spaces, agents)).toEqual([{ kind: "agent", name: "planner", spaceId: "w1", spaceLabel: "billing" }])
})
