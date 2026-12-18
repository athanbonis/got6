import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Message } from "../../src/shared/types.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { QueuedTask } from "../../src/server/lead/leadQueue.js"
import { newStatusMemory } from "../../src/server/lead/statusDigest.js"
import { leadIntroText, leadMcpTools, statusText, type LeadToolDeps } from "../../src/server/lead/leadTools.js"
import { ownerProfileLines } from "../../src/shared/ownerProfile.js"

// A fixed desk: 4 spaces x 5 agents, 8 open cards, 4 held messages. Sizes are in characters.
const spaces = ["alpha", "beta", "gamma", "delta"].map((label, index) => ({ id: `w${index}`, label }))
const snapshot: EngineSnapshot = {
  spaces: [...spaces, { id: "desk", label: "Lead desk" }],
  agents: spaces.flatMap((space, s) => Array.from({ length: 5 }, (_, a) => ({ paneId: `p${s}${a}`, tabId: `t${s}${a}`, workspaceId: space.id, name: `agent${s}${a}`, agentType: "claude", status: "idle", sessionId: `s${s}${a}`, cwd: "C:/a" }))),
}
const messages: Message[] = snapshot.agents.map((agent) => ({ kind: "reply", id: `r-${agent.paneId}`, workspaceId: agent.workspaceId, paneId: agent.paneId, agentName: agent.name, agentType: "claude", at: "2026-11-30T10:00:00.000Z", text: `Finished ${agent.name}: ${"detail ".repeat(30)}`, transcriptPath: "" }))
const card = (index: number): Decision =>
  ({ id: `c${index}`, title: `Merge the change for agent${index}? ${"context ".repeat(5)}`, options: ["Yes", "No"], pick: 0, why: "", assumed: [], priority: "today", about: { workspaceId: "w0", space: "alpha", paneId: null, agent: `agent0${index % 5}`, sessionId: null, pr: null }, at: `2026-11-30T09:0${index}:00.000Z`, answer: null }) as unknown as Decision
const cards = Array.from({ length: 8 }, (_, index) => card(index))
const queued: QueuedTask[] = Array.from({ length: 4 }, (_, index) => ({ paneId: `p0${index}`, workspaceId: "w0", sessionId: `s0${index}`, name: `agent0${index}`, space: "alpha", text: `Run the checks again and report ${"x".repeat(60)}`, at: "2026-11-30T09:30:00.000Z", leadPaneId: "lead" }))

test("a second status call with nothing changed is a small fraction of the first", () => {
  const memory = newStatusMemory()
  const input = { snapshot, messages, acknowledged: new Set<string>(), waiting: new Map<string, number>(), deskWorkspaceId: "desk", cards, queued, memory, now: 1_000 }
  const first = statusText(input).length
  const second = statusText({ ...input, now: 2_000 }).length
  console.log(`status sizes: first ${first}, unchanged second ${second}, intro ${leadIntroText("Got6", "").length}, profile lines ${ownerProfileLines({ name: "Sam", length: "short", tone: "plain", projects: "got6, site", timezone: "Europe/Athens" }).length}`)
  expect(second).toBeLessThan(first * 0.15)
})

test("unchanged cards and queued messages shrink; a new one shows in full", () => {
  const memory = newStatusMemory()
  const input = { snapshot, messages, acknowledged: new Set<string>(), waiting: new Map<string, number>(), deskWorkspaceId: "desk", cards, queued, memory, now: 1_000 }
  statusText(input)
  const again = statusText({ ...input, now: 2_000 })
  expect(again).toContain("Your open Decision cards: 8")
  expect(again).toContain("unchanged: c0")
  expect(again).not.toContain("context context")
  expect(again).toContain("Queued messages: 4")
  expect(again).not.toContain("Run the checks")
  const changed = statusText({ ...input, now: 3_000, cards: [...cards, card(9)] })
  expect(changed).toContain("Your open Decision cards: 9")
  expect(changed).toContain("c9 (today)")
  expect(changed).not.toContain("c1 (today)")
  // full shows them all again.
  expect(statusText({ ...input, now: 4_000, full: true })).toContain("c1 (today)")
})

test("the lead is told to mention missing connections in its answer", () => {
  expect(leadIntroText("Got6", "")).toContain("connection that is missing")
})

test("the lead hands PR, CI and release mechanics to a project agent", () => {
  const text = leadIntroText("Got6", "")
  expect(text).toContain("Mechanics go to an agent in the project's space")
  expect(text).toContain("don't run gh run watch or gh pr create yourself")
  expect(text).toContain('never "local-run"')
})

test("scheduled_jobs stays a short tool: description and schema under 400 characters", () => {
  const deps = { scheduledJobs: async () => ({ ok: true as const, text: "" }) } as unknown as LeadToolDeps
  const tool = leadMcpTools(deps).find((one) => one.name === "scheduled_jobs")
  const size = JSON.stringify({ description: tool?.description, inputSchema: tool?.inputSchema }).length
  console.log(`scheduled_jobs tool size: ${size}`)
  expect(tool).toBeDefined()
  expect(size).toBeLessThan(400)
})
