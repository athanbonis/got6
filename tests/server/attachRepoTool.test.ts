import { expect, test } from "vitest"
import { ASKS_PER_AGENT, MAX_OPEN_PER_AGENT } from "../../src/shared/leadDesk.js"
import { createAskLimiter } from "../../src/server/agentTools/agentCards.js"
import { attachRepoTool } from "../../src/server/agentTools/attachRepoTool.js"
import { ATTACH_REPO_TOOL } from "../../src/server/engine/toolNames.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { AddDecision, NewDecision } from "../../src/server/lead/leadDesk.js"

const SNAP: EngineSnapshot = {
  spaces: [{ id: "w1", label: "api" }, { id: "desk", label: "Lead desk" }],
  agents: [
    { paneId: "w1:p1", tabId: "t1", workspaceId: "w1", name: "alpha", agentType: "claude", status: "idle", sessionId: "s1", cwd: "C:/a" },
    { paneId: "desk:p1", tabId: "t2", workspaceId: "desk", name: "lead", agentType: "claude", status: "idle", sessionId: "s2", cwd: "C:/d" },
  ],
}

const added = (bumped: boolean) => (card: NewDecision): AddDecision => ({ ok: true, decision: { ...card, id: "d1", at: "", answer: null }, bumped })
const refused = (error: "too_many" | "too_many_for_agent") => (): AddDecision => ({ ok: false, error })

function rig(over: { paneId?: string; snapshot?: EngineSnapshot | null; add?: (card: NewDecision) => AddDecision } = {}) {
  const cards: NewDecision[] = []
  const told: string[] = []
  const tool = attachRepoTool({
    paneId: over.paneId ?? "w1:p1",
    snapshot: () => (over.snapshot === undefined ? SNAP : over.snapshot),
    deskWorkspaceId: () => "desk",
    limiter: createAskLimiter(() => 0),
    addDecision: async (card) => {
      cards.push(card)
      return (over.add ?? added(false))(card)
    },
    added: async (decision) => void told.push(decision.id),
  })
  return { tool, cards, told }
}

test("the tool is named attach_repo and takes a GitHub org/repo", () => {
  const { tool } = rig()
  expect(tool.name).toBe(ATTACH_REPO_TOOL)
  expect(ATTACH_REPO_TOOL).toBe("attach_repo")
  expect(JSON.stringify(tool.inputSchema)).toContain("repo")
})

test("it puts a card on the owner's list with an action that adds the repo to the agent's own space; nothing is cloned", async () => {
  const { tool, cards, told } = rig()
  const result = await tool.call({ repo: "https://github.com/acme/api.git", why: "Needs its types." })
  expect(result.isError).toBe(false)
  expect(result.text).toContain("d1")
  expect(cards).toHaveLength(1)
  expect(cards[0]).toMatchObject({
    options: ["Add acme/api to api's Extra repos", "No"],
    actions: [{ kind: "attach_repo", workspaceId: "w1", space: "api", repo: "acme/api" }, null],
    why: "Needs its types.",
    priority: "today",
    about: { workspaceId: "w1", paneId: "w1:p1" },
    raisedBy: { paneId: "w1:p1", name: "alpha" },
  })
  expect(told).toEqual(["d1"])
})

test("a local folder, a bad repo or no repo is refused with a pointer to ask_owner", async () => {
  const { tool, cards } = rig()
  for (const repo of ["C:/code/api", "nonsense", undefined, 5]) {
    const result = await tool.call({ repo })
    expect(result.isError).toBe(true)
    expect(result.text).toContain("ask_owner")
  }
  expect(cards).toEqual([])
})

test("the lead desk, an unknown agent and a lost snapshot are refused", async () => {
  expect((await rig({ paneId: "desk:p1" }).tool.call({ repo: "acme/api" })).isError).toBe(true)
  expect((await rig({ paneId: "nope" }).tool.call({ repo: "acme/api" })).isError).toBe(true)
  expect((await rig({ snapshot: null }).tool.call({ repo: "acme/api" })).isError).toBe(true)
})

test("a full list, too many open cards and the ask limit are refused", async () => {
  expect((await rig({ add: refused("too_many") }).tool.call({ repo: "acme/api" })).text).toContain("full")
  expect((await rig({ add: refused("too_many_for_agent") }).tool.call({ repo: "acme/api" })).text).toContain(String(MAX_OPEN_PER_AGENT))
  const { tool } = rig()
  for (let index = 0; index < ASKS_PER_AGENT; index++) expect((await tool.call({ repo: `acme/r${index}` })).isError).toBe(false)
  expect((await tool.call({ repo: "acme/more" })).isError).toBe(true)
})

test("a repeat of an open card bumps it and says so", async () => {
  const { tool, told } = rig({ add: added(true) })
  const result = await tool.call({ repo: "acme/api" })
  expect(result.isError).toBe(false)
  expect(result.text).toContain("already open")
  expect(told).toEqual([])
})
