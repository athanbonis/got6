import { expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { capRefusal, checkStartAgentInput, createLeadAgents, LEAD_AGENT_CAP_DEFAULT, leadAgentCap, liveStarted, pickKind, pickRun, type LeadAgentsDeps, type RouteCall, type EndInput } from "../../src/server/lead/leadAgents.js"
import type { LeadStarted } from "../../src/server/lead/leadDesk.js"
import { createSendLimiter, SENDS_PER_LEAD } from "../../src/server/lead/leadTasks.js"

const SNAP: EngineSnapshot = {
  spaces: [
    { id: "w1", label: "payments" },
    { id: "desk", label: "Lead desk" },
  ],
  agents: [
    { paneId: "p1", tabId: "t1", workspaceId: "w1", name: "athena", agentType: "codex", status: "idle", sessionId: "s1", cwd: "C:/a" },
    { paneId: "lead", tabId: "t9", workspaceId: "desk", name: "Got6", agentType: "claude", status: "idle", sessionId: "s9", cwd: "C:/d" },
  ],
}

test("start_agent input: a space is needed; task, name and kind are checked", () => {
  expect(checkStartAgentInput({ space: " payments ", task: " Fix it. " })).toEqual({ ok: true, input: { space: "payments", task: "Fix it.", name: null, kind: null, model: null, effort: null } })
  expect(checkStartAgentInput({ space: "a", model: " haiku ", effort: "low" })).toEqual({ ok: true, input: { space: "a", task: "", name: null, kind: null, model: "haiku", effort: "low" } })
  expect(checkStartAgentInput({ space: "a", model: 3 }).ok).toBe(false)
  expect(checkStartAgentInput({ space: "a", effort: true }).ok).toBe(false)
  expect(checkStartAgentInput({ task: "x" }).ok).toBe(false)
  expect(checkStartAgentInput({ space: "a", task: "x".repeat(4001) }).ok).toBe(false)
  expect(checkStartAgentInput({ space: "a", name: 3 }).ok).toBe(false)
  expect(checkStartAgentInput("x").ok).toBe(false)
})

test("the kind asked for, else the space's newest, else the first that can start", () => {
  expect(pickKind(null, ["claude", "codex"], ["claude", "codex"])).toEqual({ ok: true, kind: "codex" })
  expect(pickKind(null, ["gemini"], ["claude"])).toEqual({ ok: true, kind: "claude" })
  expect(pickKind("codex", [], ["claude"]).ok).toBe(false)
  expect(pickKind(null, [], []).ok).toBe(false)
})

test("only records whose pane is still in the same space count", () => {
  const started: LeadStarted[] = [
    { paneId: "p1", workspaceId: "w1", name: "athena", at: "t" },
    { paneId: "p1", workspaceId: "w2", name: "other", at: "t" },
    { paneId: "gone", workspaceId: "w1", name: "gone", at: "t" },
  ]
  expect(liveStarted(started, SNAP).map((entry) => entry.name)).toEqual(["athena"])
})

test("a renamed agent shows its current name, matched by pane, and still counts once", () => {
  const started: LeadStarted[] = [{ paneId: "p1", workspaceId: "w1", name: "shell-identity", at: "t" }]
  const renamed: EngineSnapshot = { ...SNAP, agents: SNAP.agents.map((agent) => (agent.paneId === "p1" ? { ...agent, name: "phone-haptics" } : agent)) }
  const live = liveStarted(started, renamed)
  expect(live.map((entry) => entry.name)).toEqual(["phone-haptics"])
  expect(live).toHaveLength(1)
  expect(capRefusal(live, 1)).toContain("(phone-haptics)")
})

function setup(route: RouteCall, change: Partial<LeadAgentsDeps> = {}) {
  let started: LeadStarted[] = []
  const notes: string[] = []
  const ends: EndInput[] = []
  const limiter = createSendLimiter(() => 0)
  // What happens while waiting for the guard, before the fresh snapshot is read.
  const guard = { beforeFresh: (): void => undefined }
  const agents = createLeadAgents({
    leadPaneId: () => "lead",
    deskWorkspaceId: () => "desk",
    started: () => started,
    addStarted: async (entry) => void (started = [...started, entry]),
    forgetStarted: async (ids) => void (started = started.filter((entry) => !ids.includes(entry.paneId))),
    isMine: () => false,
    isIdle: () => true,
    limiter,
    startable: () => ["claude", "codex"],
    route,
    run: async (go) => {
      guard.beforeFresh()
      return { ok: true, value: await go(SNAP) }
    },
    endAgent: async (_fresh, input) => {
      ends.push(input)
      return { ok: true }
    },
    active: () => null,
    find: (snapshot, target) => {
      const agent = snapshot.agents.find((candidate) => candidate.name === target.agent && candidate.workspaceId !== "desk")
      return agent ? { ok: true, agent, space: "payments" } : { ok: false, error: "No agent." }
    },
    note: async (_source, text) => void notes.push(text),
    now: () => 0,
    ...change,
  })
  return { agents, notes, limiter, ends, guard, started: () => started }
}

test("a space with no repo starts without a worktree; the start is counted and noted", async () => {
  const calls: unknown[] = []
  let n = 0
  const route: RouteCall = async (method, url, body) => {
    calls.push([method, url, body])
    if (calls.length === 1) return { status: 400, body: { error: "not_a_repo" } }
    return { status: 201, body: { paneId: `new${++n}` } }
  }
  const { agents, notes, started } = setup(route)
  const done = await agents.start({ space: "PAYMENTS", task: "", name: "helper", kind: null }, SNAP)
  expect(done).toMatchObject({ ok: true, text: "Started helper [new1] in payments (codex). 1 of 6 agents you started. Give it a task with send_task." })
  expect(calls).toEqual([
    ["POST", "/api/spaces/w1/agents", { name: "helper", kind: "codex", worktree: true }],
    ["POST", "/api/spaces/w1/agents", { name: "helper", kind: "codex", worktree: false }],
  ])
  expect(started()).toEqual([{ paneId: "new1", workspaceId: "w1", name: "helper", at: "1970-01-01T00:00:00.000Z" }])
  expect(notes).toEqual(["Started helper in payments.", "Got6 (lead) started helper."])
})

test("pickRun: an alias becomes the kind's id; a model or effort the kind lacks is refused with its choices", () => {
  expect(pickRun("claude", null, null)).toEqual({ ok: true, model: null, effort: null })
  expect(pickRun("claude", "haiku", "low")).toEqual({ ok: true, model: "claude-haiku-5-5", effort: "low" })
  const badModel = pickRun("claude", "gpt-6.2-sol", null)
  expect(badModel.ok).toBe(false)
  if (!badModel.ok) expect(badModel.error).toContain("claude-sonnet-5-5")
  const badEffort = pickRun("claude", null, "huge")
  expect(badEffort.ok).toBe(false)
  if (!badEffort.ok) expect(badEffort.error).toContain("medium")
  const noModels = pickRun("kimi", "sonnet", null)
  expect(noModels.ok).toBe(false)
  if (!noModels.ok) expect(noModels.error).toBe("kimi agents take no model choice; leave model out.")
})

test("a model and effort asked for go to the start route; a bad one starts nothing", async () => {
  const calls: unknown[] = []
  const route: RouteCall = async (method, url, body) => {
    calls.push([method, url, body])
    return { status: 201, body: { paneId: "new1" } }
  }
  const { agents } = setup(route)
  const done = await agents.start({ space: "payments", task: "", name: "quick", kind: "claude", model: "sonnet", effort: "low" }, SNAP)
  expect(done).toMatchObject({ ok: true, text: "Started quick [new1] in payments (claude, claude-sonnet-5-5, effort low). 1 of 6 agents you started. Give it a task with send_task." })
  expect(calls).toEqual([["POST", "/api/spaces/w1/agents", { name: "quick", kind: "claude", worktree: true, model: "claude-sonnet-5-5", effort: "low" }]])
  const bad = await agents.start({ space: "payments", task: "", name: "slow", kind: "claude", model: "nonsense" }, SNAP)
  expect(bad.ok).toBe(false)
  expect(calls).toHaveLength(1)
})

test("starts under way count against the cap, so two at once can't pass it", async () => {
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let n = 0
  const route: RouteCall = async () => {
    await gate
    return { status: 201, body: { paneId: `new${++n}` } }
  }
  const { agents } = setup(route)
  const runs = Array.from({ length: LEAD_AGENT_CAP_DEFAULT }, (_, index) => agents.start({ space: "payments", task: "", name: `a${index}`, kind: null }, SNAP))
  const over = await agents.start({ space: "payments", task: "", name: "over", kind: null }, SNAP)
  expect(over.ok).toBe(false)
  release()
  expect((await Promise.all(runs)).every((run) => run.ok)).toBe(true)
})

test("the cap is read at each start, so a Settings change takes effect at once", async () => {
  let cap = 1
  const snap: EngineSnapshot = { ...SNAP, agents: [...SNAP.agents, { ...SNAP.agents[0], paneId: "p2", name: "boreas" }] }
  const panes = ["p1", "p2"]
  const { agents } = setup(async () => ({ status: 201, body: { paneId: panes.shift() } }), { cap: () => cap })
  expect((await agents.start({ space: "payments", task: "", name: "a", kind: null }, snap)).ok).toBe(true)
  const refused = await agents.start({ space: "payments", task: "", name: "b", kind: null }, snap)
  expect(refused).toMatchObject({ ok: false })
  expect(JSON.stringify(refused)).toContain("1 agents")
  cap = 2
  expect((await agents.start({ space: "payments", task: "", name: "c", kind: null }, snap)).ok).toBe(true)
})

test("a bad or missing cap setting falls back to the default", () => {
  expect(leadAgentCap(3)).toBe(3)
  expect(leadAgentCap(0)).toBe(LEAD_AGENT_CAP_DEFAULT)
  expect(leadAgentCap(13)).toBe(LEAD_AGENT_CAP_DEFAULT)
  expect(leadAgentCap("x")).toBe(LEAD_AGENT_CAP_DEFAULT)
  expect(leadAgentCap(undefined)).toBe(LEAD_AGENT_CAP_DEFAULT)
})

test("a refused start says why, and the rate limit counts starts", async () => {
  const { agents, limiter } = setup(async () => ({ status: 409, body: { error: "name_taken" } }))
  expect(await agents.start({ space: "payments", task: "", name: "athena", kind: null }, SNAP)).toEqual({ ok: false, error: "An agent named athena is already in that space. Give another name." })
  for (let index = 0; index < SENDS_PER_LEAD; index++) limiter.record(`x${index}`)
  expect((await agents.start({ space: "payments", task: "", name: "b", kind: null }, SNAP)).ok).toBe(false)
})

const STARTS_P1: RouteCall = async () => ({ status: 201, body: { paneId: "p1" } })
const ATHENA = { agent: "athena", space: null }

test("end_agent ends any idle agent not marked mine, started by the lead or not, keeping worktrees with work", async () => {
  const other = setup(STARTS_P1)
  expect((await other.agents.end(ATHENA)).ok).toBe(true)
  expect(other.ends).toEqual([expect.objectContaining({ expectName: "athena", choice: { remove: true, anyway: false } })])
  const { agents, started, ends } = setup(STARTS_P1)
  await agents.start({ space: "payments", task: "", name: "athena", kind: null }, SNAP)
  const ended = await agents.end(ATHENA)
  expect(ended.ok).toBe(true)
  expect(ends).toEqual([{ paneId: "p1", expectName: "athena", choice: { remove: true, anyway: false } }])
  expect(started()).toEqual([])
})

test("end_agent refuses a busy agent and one marked mine", async () => {
  const busy = setup(STARTS_P1, { isIdle: () => false })
  await busy.agents.start({ space: "payments", task: "", name: "athena", kind: null }, SNAP)
  expect(await busy.agents.end(ATHENA)).toEqual({ ok: false, error: "athena is working or waiting for the owner. Not ended; try after its reply." })
  const mine = setup(STARTS_P1, { isMine: () => true })
  await mine.agents.start({ space: "payments", task: "", name: "athena", kind: null }, SNAP)
  expect((await mine.agents.end(ATHENA)).ok).toBe(false)
  expect([...busy.ends, ...mine.ends]).toEqual([])
})

test("end_agent decides under the guard: a mark, a new turn or a pause while it waits is seen, and nothing ends", async () => {
  let marked = false
  let working = false
  let paused = false
  const { agents, ends, guard } = setup(STARTS_P1, { isMine: () => marked, isIdle: () => !working, active: () => (paused ? "Paused." : null) })
  await agents.start({ space: "payments", task: "", name: "athena", kind: null }, SNAP)
  guard.beforeFresh = () => void (marked = true)
  expect((await agents.end(ATHENA)).ok).toBe(false)
  marked = false
  guard.beforeFresh = () => void (working = true)
  expect((await agents.end(ATHENA)).ok).toBe(false)
  working = false
  guard.beforeFresh = () => void (paused = true)
  expect(await agents.end(ATHENA)).toEqual({ ok: false, error: "Paused." })
  expect(ends).toEqual([])
})

test("end_agent says when Got6 is busy, and nothing ends", async () => {
  const { agents, ends } = setup(STARTS_P1, { run: async () => ({ ok: false, error: "busy" }) })
  await agents.start({ space: "payments", task: "", name: "athena", kind: null }, SNAP)
  expect(await agents.end(ATHENA)).toEqual({ ok: false, error: "Got6 is busy. Try again in a moment." })
  expect(ends).toEqual([])
})

test("a start not yet in the snapshot still counts toward the cap", async () => {
  let n = 0
  const route: RouteCall = async () => ({ status: 201, body: { paneId: `new${++n}` } })
  const { agents } = setup(route)
  for (let index = 0; index < LEAD_AGENT_CAP_DEFAULT; index++) expect((await agents.start({ space: "payments", task: "", name: `a${index}`, kind: null }, SNAP)).ok).toBe(true)
  expect((await agents.start({ space: "payments", task: "", name: "over", kind: null }, SNAP)).ok).toBe(false)
})

test("end_agent refuses an agent whose tab holds another pane, and nothing ends", async () => {
  const shared: EngineSnapshot = { ...SNAP, agents: [...SNAP.agents, { paneId: "p2", tabId: "t1", workspaceId: "w1", name: "mine-one", agentType: "claude", status: "idle", sessionId: "s2", cwd: "C:/a" }] }
  const { agents, ends } = setup(STARTS_P1, { run: async (go) => ({ ok: true, value: await go(shared) }) })
  await agents.start({ space: "payments", task: "", name: "athena", kind: null }, SNAP)
  const ended = await agents.end(ATHENA)
  expect(ended.ok).toBe(false)
  expect(ends).toEqual([])
})

test("a failed start gives the engine's reason; a space still cloning refuses without calling the route", async () => {
  const failing = setup(async () => ({ status: 502, body: { error: "start_failed", reason: "Too many agents running." } }))
  expect(await failing.agents.start({ space: "payments", task: "", name: "a", kind: null }, SNAP)).toEqual({ ok: false, error: "It did not start (start_failed: Too many agents running.). Don't retry at once; tell the owner." })
  const bare = setup(async () => ({ status: 502, body: { error: "start_failed" } }))
  expect(await bare.agents.start({ space: "payments", task: "", name: "a", kind: null }, SNAP)).toMatchObject({ ok: false, error: expect.stringContaining("The engine could not start it.") })
  let calls = 0
  const cloning = setup(async () => (calls++, { status: 201, body: { paneId: "n1" } }), { cloning: (id) => (id === "w1" ? ["org/news-etl"] : []) })
  expect(await cloning.agents.start({ space: "payments", task: "", name: "a", kind: null }, SNAP)).toMatchObject({ ok: false, error: expect.stringContaining("still cloning org/news-etl") })
  expect(calls).toBe(0)
})
