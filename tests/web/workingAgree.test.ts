import { expect, test } from "vitest"
import type { Agent, PendingPermission, Space } from "../../src/shared/types.js"
import { chooseLayers, overallState, shellSummary, spaceActivities } from "../../web/src/shell/shellLayers.js"
import { spaceRows, spacesSummary, workingBySpace } from "../../web/src/shell/shellSpaceRows.js"
import { tinyShellState } from "../../web/src/shell/shellState.js"

function agent(paneId: string, workspaceId: string, extra: Partial<Agent> = {}): Agent {
  return { paneId, tabId: `${workspaceId}:t`, workspaceId, name: paneId, agentType: "claude", status: "idle", sessionId: null, cwd: "/w", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null, ...extra }
}

const spaces: Space[] = ["w1", "w2", "w3"].map((id) => ({ id, label: id, homeFolder: null, homeLabel: null, topic: "", links: [] }))
const ask = { id: "k1", paneId: "a-asking" } as unknown as PendingPermission

const agents: Agent[] = [
  agent("a-status", "w1", { status: "working" }),
  agent("a-helper", "w1", { subagents: ["explore"] }), // idle by status, a helper runs
  agent("a-queued", "w1", { leadQueued: { at: "2026-11-25T10:00:00Z" } as Agent["leadQueued"] }), // idle by status, the lead queued work: coordinating
  agent("a-idle", "w1"),
  agent("a-asking", "w2", { status: "working" }), // working by status but an Allow / Deny waits: not working
  agent("a-blocked", "w2", { status: "blocked" }),
  agent("a-gone", "w3", { status: "working", gone: true }),
  agent("a-quiet", "w3"),
]

test("header, layer labels, busy flags and the screen-reader line agree on who is working", () => {
  const view = spaceRows({ spaces, agents, asks: [ask], decisions: [], deskId: null })
  const working = workingBySpace(view)
  const lines = spaces.map((s) => ({ id: s.id, name: s.label, tone: "ok" as const, state: "Working" }))
  const acts = spaceActivities(lines, agents, working)
  const layers = chooseLayers(acts).filter((l) => l.label !== null)
  const total = acts.reduce((n, a) => n + a.working, 0)

  expect(total).toBe(3)
  expect(acts.map((a) => a.working)).toEqual([3, 0, 0])
  expect(spacesSummary(view)).toBe(`3 working · 1 needs you`)
  // w2's blocked agent needs the owner, as the header says: its layer is orange, so is the shell.
  expect(layers.map((l) => l.sub)).toEqual(["3 of 4 working", "permission waits", "1 agent · idle"])
  expect(layers.map((l) => l.hot)).toEqual([false, true, false])
  expect(overallState(acts)).toBe("needs")
  expect(shellSummary(acts)).toBe("1 project needs you")
  expect(overallState(acts.filter((a) => a.id !== "w2"))).toBe("working")
  expect(shellSummary(acts.filter((a) => a.id !== "w2"))).toBe("3 agents working across 2 projects")
  // The lone tiny shell counts helpers and coordinating work too.
  expect(tinyShellState([agents[1]!], false)).toBe("working")
  expect(tinyShellState([agents[2]!], false)).toBe("working")
})
