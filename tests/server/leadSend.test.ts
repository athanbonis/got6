import { expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { Guarded, RunFresh } from "../../src/server/engine/freshGuard.js"
import { AUTO_MODE_TEXT, createLeadSender, type LeadSendDeps } from "../../src/server/lead/leadSend.js"
import { createSendLimiter, SENDS_PER_AGENT } from "../../src/server/lead/leadTasks.js"
import { PAUSED_TEXT } from "../../src/server/lead/leadTools.js"
import type { SendOutcome } from "../../src/server/engine/sendPath.js"

type SnapshotAgent = EngineSnapshot["agents"][number]

const SNAP: EngineSnapshot = {
  spaces: [
    { id: "w1", label: "api" },
    { id: "desk", label: "Lead desk" },
  ],
  agents: [
    { paneId: "w1:p1", tabId: "t1", workspaceId: "w1", name: "alpha", agentType: "claude", status: "idle", sessionId: "s1", cwd: "C:/api" },
    { paneId: "w1:p2", tabId: "t2", workspaceId: "w1", name: "rev", agentType: "claude", status: "idle", sessionId: "s2", cwd: "C:/api" },
    { paneId: "desk:p1", tabId: "t3", workspaceId: "desk", name: "Boss", agentType: "claude", status: "working", sessionId: "s3", cwd: "C:/desk" },
  ],
}

function setup(change: Partial<LeadSendDeps> = {}, snapshot: EngineSnapshot = SNAP) {
  const sends: { paneId: string; text: string; lead: string }[] = []
  const notes: string[] = []
  const runs: string[] = []
  let answer: SendOutcome | null = null
  const run: RunFresh = async <T,>(work: (fresh: EngineSnapshot) => Promise<T>): Promise<Guarded<T>> => {
    runs.push("held")
    return { ok: true, value: await work(structuredClone(snapshot)) }
  }
  const deps: LeadSendDeps = {
    leadPaneId: "desk:p1",
    active: () => "ok",
    run,
    deskWorkspaceId: () => "desk",
    isMine: () => false,
    isIdle: (agent) => agent.status === "idle",
    permissionModeOf: () => "ask",
    leadMessagesIn: () => false,
    limiter: createSendLimiter(() => 0),
    send: async (agent: SnapshotAgent, text: string, lead: string) => {
      sends.push({ paneId: agent.paneId, text, lead })
      return answer ?? { ok: true, message: { kind: "prompt", id: "m1", workspaceId: agent.workspaceId, paneId: agent.paneId, agentName: agent.name, agentType: agent.agentType, at: "t", text, queued: false } }
    },
    deskNote: async (source, text) => void notes.push(`${source.workspaceId}/${source.name}: ${text}`),
    workFolder: async (agent) => `${agent.cwd}/.claude/worktrees/${agent.name}`,
    ...change,
  }
  return { sender: createLeadSender(deps), sends, notes, runs, setAnswer: (value: SendOutcome) => (answer = value) }
}

test("send_task sends once, under the guard, marked as from the lead, with a line in the desk", async () => {
  const { sender, sends, notes, runs } = setup()
  expect(await sender.sendTask({ agent: "w1:p1", space: null, text: "Run the tests." })).toEqual({ ok: true, text: "Sent to alpha in api; it shows in that chat as from you. Got6 tells you here when it replies, with its digest." })
  expect(sends).toEqual([{ paneId: "w1:p1", text: "Boss (lead): Run the tests.", lead: "Boss" }])
  expect(notes).toEqual(['desk/Boss: Sent to alpha in api: "Run the tests."'])
  expect(runs).toEqual(["held"])
})

test("send_task never goes to the desk, the lead itself, a mine agent or a busy one", async () => {
  const { sender, sends } = setup({ isMine: (agent) => agent.name === "rev" }, { ...SNAP, agents: SNAP.agents.map((agent) => (agent.name === "alpha" ? { ...agent, status: "working" } : agent)) })
  expect(await sender.sendTask({ agent: "desk:p1", space: null, text: "x" })).toMatchObject({ ok: false })
  expect(await sender.sendTask({ agent: "Boss", space: null, text: "x" })).toMatchObject({ ok: false })
  expect(await sender.sendTask({ agent: "rev", space: null, text: "x" })).toMatchObject({ ok: false, error: expect.stringContaining("marked mine by the owner; put it on Decisions") })
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "x" })).toMatchObject({ ok: false, error: expect.stringContaining("busy") })
  expect(await sender.sendTask({ agent: "nobody", space: null, text: "x" })).toMatchObject({ ok: false })
  expect(sends).toEqual([])
})

test("paused or replaced between the call and the guard, nothing is sent", async () => {
  let active: "ok" | "paused" | "off" = "paused"
  const { sender, sends } = setup({ active: () => active })
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "x" })).toEqual({ ok: false, error: PAUSED_TEXT })
  active = "off"
  expect((await sender.sendTask({ agent: "alpha", space: null, text: "x" })).ok).toBe(false)
  expect(sends).toEqual([])
})

test("a busy guard or a blind engine sends nothing", async () => {
  const { sender, sends } = setup({ run: async () => ({ ok: false, error: "busy" }) })
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "x" })).toEqual({ ok: false, error: "Got6 is busy. Try again in a moment." })
  expect(sends).toEqual([])
})

test("the limit counts sends that may have arrived, and a refusal is final for that call", async () => {
  const { sender, sends, setAnswer } = setup()
  setAnswer({ ok: false, status: 502, error: "engine_failed" })
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "x" })).toMatchObject({ ok: false, error: expect.stringContaining("Don't send it again") })
  expect(sends).toHaveLength(1)
  setAnswer({ ok: false, status: 409, error: "agent_blocked" })
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "x" })).toMatchObject({ ok: false, error: "alpha is waiting for the owner. Not sent." })
  // A resume its account refuses: the plain reason, not "gone", and it is not held to be tried again.
  setAnswer({ ok: false, status: 404, error: "start_refused", note: "Its login was deleted." })
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "x" })).toEqual({ ok: false, error: "alpha: Its login was deleted. Not sent." })
  setAnswer({ ok: true, message: { kind: "blocked", id: "b", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", at: "t" } })
  for (let index = 1; index < SENDS_PER_AGENT; index++) expect((await sender.sendTask({ agent: "alpha", space: null, text: "x" })).ok).toBe(true)
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "x" })).toMatchObject({ ok: false, error: expect.stringContaining("Limit reached") })
  expect(sends).toHaveLength(SENDS_PER_AGENT + 2)
})

test("ask_review sends the review request for a PR or another agent's work, never the reviewer's own", async () => {
  const { sender, sends } = setup()
  expect((await sender.askReview({ agent: "rev", space: null, about: { pr: "#12" }, note: "Auth only.", goal: "", authorReport: "" })).ok).toBe(true)
  expect(sends[0]?.text).toMatch(/^Boss \(lead\): Please review PR #12\.\n\nNo goal was given[^\n]*\n\nAuth only\.\n\nCheck it on your own:[^\n]*\n\nDon't change files/)
  expect((await sender.askReview({ agent: "rev", space: null, about: { agent: "alpha" }, note: "", goal: "", authorReport: "" })).ok).toBe(true)
  expect(sends[1]?.text).toContain("Please review the work of alpha in api, in C:/api/.claude/worktrees/alpha.")
  expect(await sender.askReview({ agent: "rev", space: null, about: { agent: "rev" }, note: "", goal: "", authorReport: "" })).toMatchObject({ ok: false })
  expect(await sender.askReview({ agent: "rev", space: null, about: { agent: "Boss" }, note: "", goal: "", authorReport: "" })).toMatchObject({ ok: false })
  expect(sends).toHaveLength(2)
})

test("an agent in Auto mode gets nothing unless its space lets the lead message it; a skip or bypass mode never", async () => {
  const modes: Record<string, string> = { "w1:p1": "auto", "w1:p2": "edits" }
  let allowed = false
  const { sender, sends } = setup({ permissionModeOf: (agent) => modes[agent.paneId] ?? "ask", leadMessagesIn: (space) => space.id === "w1" && allowed })
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "x" })).toEqual({ ok: false, error: AUTO_MODE_TEXT })
  expect(await sender.askReview({ agent: "alpha", space: null, about: { pr: "#1" }, note: "", goal: "", authorReport: "" })).toEqual({ ok: false, error: AUTO_MODE_TEXT })
  expect((await sender.sendTask({ agent: "rev", space: null, text: "x" })).ok).toBe(true)
  allowed = true
  expect((await sender.sendTask({ agent: "alpha", space: null, text: "x" })).ok).toBe(true)
  modes["w1:p1"] = "bypassPermissions"
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "x" })).toEqual({ ok: false, error: AUTO_MODE_TEXT })
  expect(sends.map((send) => send.paneId)).toEqual(["w1:p2", "w1:p1"])
})

test("each send that may have arrived marks the agent as tasked, so its reply wakes the lead", async () => {
  const tasked: string[] = []
  const { sender, setAnswer } = setup({ tasked: (paneId, at) => void tasked.push(`${paneId}@${at}`) })
  await sender.sendTask({ agent: "alpha", space: null, text: "x" })
  setAnswer({ ok: false, status: 409, error: "agent_blocked" })
  await sender.askReview({ agent: "rev", space: null, about: { pr: "#1" }, note: "", goal: "", authorReport: "" })
  expect(tasked).toEqual(["w1:p1@t"])
})

test("a follow-up's send goes only to the agent it was set for", async () => {
  const { sender, sends } = setup()
  const wrong = await sender.sendTask({ agent: "w1:p1", space: null, text: "Go.", workspaceId: "other" })
  expect(wrong.ok).toBe(false)
  expect(sends).toEqual([])
  const right = await sender.sendTask({ agent: "w1:p1", space: null, text: "Go.", workspaceId: "w1" })
  expect(right.ok).toBe(true)
  expect(sends).toHaveLength(1)
})

const FINISHED = "alpha finished its task; start a fresh agent for new work, or pass follow_up: true for a follow-up."

test("send_task to an agent that finished its task is refused with one line unless follow_up is true", async () => {
  const { sender, sends } = setup({ finished: (agent) => agent.name === "alpha" })
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "More work." })).toEqual({ ok: false, error: FINISHED })
  expect(sends).toEqual([])
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "More work.", followUp: false })).toEqual({ ok: false, error: FINISHED })
  expect(sends).toEqual([])
  // An agent that has not finished is sent to as before.
  expect((await sender.sendTask({ agent: "rev", space: null, text: "Go." })).ok).toBe(true)
})

test("a follow_up send goes through and each use is logged", async () => {
  const logged: { tool: string; summary: string; result: string }[] = []
  const { sender, sends } = setup({ finished: () => true, done: async (entry) => void logged.push({ tool: entry.tool, summary: entry.summary, result: entry.result }) })
  expect((await sender.sendTask({ agent: "alpha", space: null, text: "One more thing.", followUp: true })).ok).toBe(true)
  expect(sends).toHaveLength(1)
  expect(logged.map((entry) => entry.result)).toEqual(["follow_up", "sent"])
  expect(logged[0]).toMatchObject({ tool: "send_task", summary: "Follow-up to alpha in api, which had finished its task" })
})

test("an agent that was never tasked is not finished, and ask_review is not a new task", async () => {
  const { sender } = setup({ finished: () => false })
  expect((await sender.sendTask({ agent: "alpha", space: null, text: "First task." })).ok).toBe(true)
  const review = setup({ finished: () => true })
  expect((await review.sender.askReview({ agent: "rev", space: null, about: { pr: "#12" }, note: "", goal: "", authorReport: "" })).ok).toBe(true)
})
