import { expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { NewDoneEntry } from "../../src/shared/leadDone.js"
import type { Message } from "../../src/shared/types.js"
import { createLeadSettings } from "../../src/server/lead/leadSettings.js"
import { createStructural, createStructuralLimiter } from "../../src/server/lead/leadStructural.js"
import { createSendLimiter } from "../../src/server/lead/leadTasks.js"
import { findAgent, statusText } from "../../src/server/lead/leadTools.js"

const SNAP: EngineSnapshot = {
  spaces: [
    { id: "w1", label: "payments" },
    { id: "desk", label: "Lead desk" },
  ],
  agents: [
    { paneId: "p1", tabId: "t1", workspaceId: "w1", name: "athena", agentType: "claude", status: "idle", sessionId: "s1", cwd: "C:/a" },
    { paneId: "p2", tabId: "t2", workspaceId: "w1", name: "minerva", agentType: "claude", status: "idle", sessionId: "s2", cwd: "C:/b" },
    { paneId: "lead", tabId: "t9", workspaceId: "desk", name: "Got6", agentType: "claude", status: "idle", sessionId: "s9", cwd: "C:/d" },
  ],
}

const REPLY: Message = { kind: "reply", id: "r1", workspaceId: "w1", paneId: "p1", agentName: "athena", agentType: "claude", at: "2026-12-01T10:00:00.000Z", text: "Done. Ship it?", transcriptPath: "" }

type Call = { method: string; url: string; body: unknown }

function setup(answer: (call: Call) => { status: number; body?: unknown } = (call) => ({ status: call.url.endsWith("/handover") ? 202 : call.url.includes("/reactions") ? 200 : 204 }), options: { acked?: string[]; messages?: Message[] } = {}) {
  const calls: Call[] = []
  const done: NewDoneEntry[] = []
  const notes: string[] = []
  const route = async (method: string, url: string, body: unknown) => {
    calls.push({ method, url, body })
    const reply = answer({ method, url, body })
    return { status: reply.status, body: reply.body ?? null }
  }
  const structural = createStructural({
    route,
    active: () => null,
    leadPaneId: () => "lead",
    deskWorkspaceId: () => "desk",
    isMine: () => false,
    sends: createSendLimiter(() => 0),
    structural: createStructuralLimiter(() => 0),
    note: async (source, text) => void notes.push(`${source.workspaceId}: ${text}`),
    done: async (entry) => void done.push(entry),
  })
  const settings = createLeadSettings({
    route,
    structural,
    leadPaneId: () => "lead",
    isMine: (agent) => agent.name === "minerva",
    findAgent: (snapshot, agent, space) => findAgent(snapshot, "desk", agent, space),
    settingsOf: () => ({ model: "claude-sonnet-5-5", effort: null, delegate: false }),
    messages: () => options.messages ?? [REPLY],
    acknowledged: () => new Set(options.acked ?? []),
  })
  return { settings, calls, done, notes }
}

test("agent_setting goes through the owner's routes in order and logs an undo", async () => {
  const { settings, calls, done, notes } = setup()
  const set = await settings.agentSetting({ agent: "athena", delegate: true, model: "opus", effort: "high", fresh: true }, SNAP)
  expect(set).toEqual({ ok: true, text: "Set delegate on, model opus, effort high, a fresh session for athena." })
  expect(calls).toEqual([
    { method: "PUT", url: "/api/agents/p1/delegate", body: { on: true } },
    { method: "PUT", url: "/api/agents/p1/model", body: { expectName: "athena", model: "opus", effort: "high" } },
    { method: "POST", url: "/api/agents/p1/fresh", body: { expectName: "athena" } },
  ])
  expect(done).toEqual([expect.objectContaining({ tool: "agent_setting", result: "set", undo: "agent_setting athena delegate false, model claude-sonnet-5-5, effort default" })])
  expect(notes).toHaveLength(2)
  expect((await settings.agentSetting({ agent: "athena", handover: true }, SNAP)).ok).toBe(true)
  expect(calls.at(-1)).toEqual({ method: "POST", url: "/api/agents/p1/handover", body: { expectName: "athena" } })
})

test("agent_setting refuses mine agents, the lead, empty or mixed input, and says what the route refused", async () => {
  const { settings, calls, done } = setup((call) => (call.url.endsWith("/model") ? { status: 400, body: { error: "bad_model" } } : { status: 204 }))
  expect(await settings.agentSetting({ agent: "minerva", delegate: true }, SNAP)).toEqual({ ok: false, error: expect.stringContaining("mine") })
  expect((await settings.agentSetting({ agent: "Got6", delegate: true }, SNAP)).ok).toBe(false)
  expect((await settings.agentSetting({ agent: "athena" }, SNAP)).ok).toBe(false)
  expect((await settings.agentSetting({ agent: "athena", fresh: true, handover: true }, SNAP)).ok).toBe(false)
  expect(calls).toEqual([])
  const bad = await settings.agentSetting({ agent: "athena", model: "gpt" }, SNAP)
  expect(bad).toEqual({ ok: false, error: expect.stringContaining("Choices: claude-") })
  expect(done).toEqual([])
})

test("a mine refusal from the route itself comes back as mine", async () => {
  const { settings } = setup(() => ({ status: 403, body: { error: "mine" } }))
  expect(await settings.agentSetting({ agent: "athena", delegate: true }, SNAP)).toEqual({ ok: false, error: expect.stringContaining("mine") })
})

test("acknowledge puts a ✅ on the last reply once, logged; not on mine agents", async () => {
  const { settings, calls, done } = setup()
  expect(await settings.acknowledge({ agent: "athena" }, SNAP)).toEqual({ ok: true, text: "✅ on athena's last reply." })
  expect(calls).toEqual([{ method: "POST", url: "/api/messages/r1/reactions", body: { emoji: "✅" } }])
  expect(done).toEqual([expect.objectContaining({ tool: "acknowledge", result: "acknowledged" })])
  expect((await settings.acknowledge({ agent: "minerva" }, SNAP)).ok).toBe(false)
  const acked = setup(undefined, { acked: ["r1"] })
  expect(await acked.settings.acknowledge({ agent: "athena" }, SNAP)).toEqual({ ok: true, text: "athena's last reply already has a ✅." })
  expect(acked.calls).toEqual([])
  const none = setup(undefined, { messages: [] })
  expect((await none.settings.acknowledge({ agent: "athena" }, SNAP)).ok).toBe(false)
})

test("status shows each space's topic and PRs, and each agent's PR and context %", () => {
  const text = statusText({
    snapshot: SNAP,
    messages: [],
    acknowledged: new Set(),
    waiting: new Map(),
    deskWorkspaceId: "desk",
    cards: [],
    spaceInfo: () => ({ topic: "Retries for the card API", prs: ["#12: open, checks pass"], repo: " · repo: o/r at /g/o/r (shared with docs)" }),
    agentInfo: (agent) => (agent.paneId === "p1" ? { pr: "#12 https://github.com/o/r/pull/12", context: 63.4 } : { pr: null, context: null }),
  })
  expect(text).toContain("## payments · topic: Retries for the card API · PRs: #12: open, checks pass · repo: o/r at /g/o/r (shared with docs)")
  expect(text).toContain("- athena [p1] (claude, idle) · PR #12 https://github.com/o/r/pull/12 · context 63%")
  expect(text).toMatch(/- minerva \[p2\] \(claude, idle\)$/m)
})
