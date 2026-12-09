import { expect, test } from "vitest"
import type { Agent } from "../../src/shared/types.js"
import { helperEntryText, helperSummary, toggleOpen } from "../../web/src/helperChip.js"

function agent(extra: Partial<Agent> = {}): Agent {
  return {
    paneId: "w1:p1",
    tabId: "w1:t1",
    workspaceId: "w1",
    name: "api-refactor",
    agentType: "claude",
    status: "working",
    sessionId: null,
    cwd: "C:/work",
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

test("helperSummary is null with no helpers or when the agent is gone", () => {
  expect(helperSummary(agent())).toBeNull()
  expect(helperSummary(agent({ gone: true, subagents: ["Explore"] }))).toBeNull()
})

test("helperSummary counts helpers, singular and plural", () => {
  expect(helperSummary(agent({ subagents: ["Explore"] }))?.label).toBe("1 sub-agent")
  expect(helperSummary(agent({ subagents: ["Explore", "Plan", "Explore"] }))?.label).toBe("3 sub-agents")
})

test("helperSummary groups by type in the order they started, all working", () => {
  const summary = helperSummary(agent({ subagents: ["Plan", "Explore", "Plan", "reviewer", "Explore"] }))
  expect(summary?.working).toBe(true)
  expect(summary?.entries).toEqual([
    { type: "Plan", count: 2, state: "working" },
    { type: "Explore", count: 2, state: "working" },
    { type: "reviewer", count: 1, state: "working" },
  ])
})

test("helperSummary names the agent in its accessible label", () => {
  expect(helperSummary(agent({ subagents: ["Explore", "Plan"] }))?.buttonLabel).toBe("api-refactor has 2 sub-agents, 2 working")
})

test("helperSummary gives the quiet sub-row text", () => {
  expect(helperSummary(agent({ subagents: ["Explore"] }))?.rowText).toBe("1 sub-agent · 1 working")
  expect(helperSummary(agent({ subagents: ["Explore", "Plan", "Explore"] }))?.rowText).toBe("3 sub-agents · 3 working")
})

test("helperEntryText shows type, a count when more than one, and state", () => {
  expect(helperEntryText({ type: "Explore", count: 1, state: "working" })).toBe("Explore · working")
  expect(helperEntryText({ type: "Plan", count: 3, state: "working" })).toBe("Plan ×3 · working")
})

test("toggleOpen adds or removes the pane without changing the input", () => {
  const start: ReadonlySet<string> = new Set(["w1:p2"])
  const opened = toggleOpen(start, "w1:p1")
  expect([...opened].sort()).toEqual(["w1:p1", "w1:p2"])
  expect([...toggleOpen(opened, "w1:p2")]).toEqual(["w1:p1"])
  expect([...start]).toEqual(["w1:p2"])
})
