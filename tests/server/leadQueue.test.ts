import { expect, test } from "vitest"
import type { AgentStatus } from "../../src/shared/types.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { Guarded, RunFresh } from "../../src/server/engine/freshGuard.js"
import { inGot6Turn, takesLeadMessage } from "../../src/shared/agentIdle.js"
import type { Message } from "../../src/shared/types.js"
import { createLeadQueue, MAX_QUEUED_PER_AGENT, parseLeadQueue, queuedFate, queuedLine, queuedLines, type QueuedTask } from "../../src/server/lead/leadQueue.js"
import { createLeadSender, type LeadSendDeps } from "../../src/server/lead/leadSend.js"
import { createSendLimiter, SENDS_PER_AGENT } from "../../src/server/lead/leadTasks.js"
import type { SendOutcome } from "../../src/server/engine/sendPath.js"

const SNAP: EngineSnapshot = {
  spaces: [
    { id: "w1", label: "api" },
    { id: "desk", label: "Lead desk" },
  ],
  agents: [
    { paneId: "w1:p1", tabId: "t1", workspaceId: "w1", name: "alpha", agentType: "claude", status: "working", sessionId: "s1", cwd: "C:/api" },
    { paneId: "desk:p1", tabId: "t3", workspaceId: "desk", name: "Boss", agentType: "claude", status: "idle", sessionId: "s3", cwd: "C:/desk" },
  ],
}

const TASK: QueuedTask = { paneId: "w1:p1", workspaceId: "w1", sessionId: "s1", name: "alpha", space: "api", text: "Run the tests.", at: "2026-11-30T10:00:00.000Z", leadPaneId: "desk:p1" }

test("a queued task goes only to the same agent, in any session, once it is idle", () => {
  const agent = SNAP.agents[0]
  expect(queuedFate(TASK, undefined, true)).toEqual({ act: "drop", why: "it ended" })
  expect(queuedFate(TASK, agent && { ...agent, name: "other" }, true)).toEqual({ act: "drop", why: "it ended" })
  expect(queuedFate(TASK, agent && { ...agent, sessionId: "s9" }, true)).toEqual({ act: "send" })
  expect(queuedFate(TASK, agent && { ...agent, sessionId: "s9" }, false)).toEqual({ act: "wait" })
  expect(queuedFate(TASK, agent, false)).toEqual({ act: "wait" })
  expect(queuedFate(TASK, agent, true)).toEqual({ act: "send" })
  expect(queuedLine(TASK)).toBe('- alpha #1 in api, since 10:00: "Run the tests."')
  expect(queuedLines([TASK, { ...TASK, text: "Two." }, { ...TASK, paneId: "w1:p2", name: "beta" }]).map((line) => line.slice(0, 11))).toEqual(["- alpha #1 ", "- alpha #2 ", "- beta #1 i"])
})

test("the queue keeps every task in order, up to the cap; cancel one by place or all", () => {
  const queue = createLeadQueue()
  const tasks = Array.from({ length: MAX_QUEUED_PER_AGENT }, (_, index) => ({ ...TASK, text: `T${index + 1}` }))
  for (const task of tasks) expect(queue.put(task)).toBe(true)
  expect(queue.put({ ...TASK, text: "one too many" })).toBe(false)
  expect(queue.get("w1:p1")?.text).toBe("T1")
  expect(queue.remove("w1:p1", 2).map((task) => task.text)).toEqual(["T2"])
  expect(queue.remove("w1:p1", 99)).toEqual([])
  expect(queue.take(tasks[0]!)).toBe(true)
  expect(queue.take(tasks[0]!)).toBe(false)
  queue.putBack(tasks[0]!)
  expect(queue.of("w1:p1").map((task) => task.text).slice(0, 3)).toEqual(["T1", "T3", "T4"])
  expect(queue.remove("w1:p1", null)).toHaveLength(MAX_QUEUED_PER_AGENT - 1)
  expect(queue.get("w1:p1")).toBeNull()
})

test("the queue is saved on each change and comes back in order", async () => {
  const saves: unknown[] = []
  const queue = createLeadQueue({ initial: [TASK], save: async (tasks) => void saves.push(structuredClone(tasks)) })
  queue.put({ ...TASK, text: "Two." })
  queue.take(TASK)
  await queue.saved()
  const back = createLeadQueue({ initial: parseLeadQueue({ tasks: [...(saves.at(-1) as unknown[]), { paneId: 1 }] }), save: async () => undefined })
  expect(back.list().map((task) => task.text)).toEqual(["Two."])
})

function setup(change: Partial<LeadSendDeps> = {}) {
  let snapshot = structuredClone(SNAP)
  const sends: { paneId: string; text: string }[] = []
  const notices: string[] = []
  const notes: string[] = []
  let answer: SendOutcome | null = null
  let paused = false
  const run: RunFresh = async <T,>(work: (fresh: EngineSnapshot) => Promise<T>): Promise<Guarded<T>> => ({ ok: true, value: await work(structuredClone(snapshot)) })
  const queue = createLeadQueue()
  const deps: LeadSendDeps = {
    leadPaneId: "desk:p1",
    active: () => (paused ? "paused" : "ok"),
    run,
    deskWorkspaceId: () => "desk",
    isMine: () => false,
    isIdle: (agent) => agent.status === "idle",
    permissionModeOf: () => "ask",
    leadMessagesIn: () => false,
    limiter: createSendLimiter(() => 0),
    send: async (agent, text) => {
      sends.push({ paneId: agent.paneId, text })
      return answer ?? { ok: true, message: { kind: "prompt", id: "m1", workspaceId: agent.workspaceId, paneId: agent.paneId, agentName: agent.name, agentType: agent.agentType, at: "t", text, queued: false } }
    },
    deskNote: async (_source, text) => void notes.push(text),
    workFolder: async (agent) => agent.cwd,
    queue,
    notice: (text) => void notices.push(text),
    ...change,
  }
  const sender = createLeadSender(deps)
  const set = (status: AgentStatus, sessionId = "s1") => (snapshot = { ...snapshot, agents: snapshot.agents.map((agent) => (agent.paneId === "w1:p1" ? { ...agent, status, sessionId } : agent)) })
  return {
    sender,
    queue,
    sends,
    notices,
    notes,
    set,
    end: () => (snapshot = { ...snapshot, agents: snapshot.agents.filter((agent) => agent.paneId !== "w1:p1") }),
    tick: () => sender.deliver(snapshot),
    setAnswer: (value: SendOutcome) => (answer = value),
    setPaused: (value: boolean) => (paused = value),
  }
}

test("send_task to a busy agent queues it, and it is sent once when the agent goes idle", async () => {
  const { sender, queue, sends, notes, set, tick } = setup()
  const queued = await sender.sendTask({ agent: "alpha", space: null, text: "Run the tests." })
  expect(queued).toMatchObject({ ok: true, text: expect.stringContaining("held as #1") })
  expect(queue.list()).toHaveLength(1)
  expect(notes).toEqual(["Queued for alpha in api (#1)."])
  await tick()
  expect(sends).toEqual([])
  set("idle")
  await tick()
  await tick()
  expect(sends).toEqual([{ paneId: "w1:p1", text: "Boss (lead): Run the tests." }])
  expect(queue.list()).toEqual([])
})

test("every send_task is kept in order; cancel_queued drops one by index or all", async () => {
  const { sender, queue, sends, set, tick } = setup()
  for (const text of ["First.", "Second.", "Third."]) expect((await sender.sendTask({ agent: "alpha", space: null, text })).ok).toBe(true)
  expect(queue.list().map((task) => task.text)).toEqual(["First.", "Second.", "Third."])
  expect(await sender.cancelQueued({ agent: "alpha", space: null, index: 4 })).toMatchObject({ ok: false, error: "Only 3 held for alpha; index 1 is the oldest." })
  expect(await sender.cancelQueued({ agent: "alpha", space: null, index: 2 })).toMatchObject({ ok: true, text: "Cancelled #2 held for alpha. Nothing of it was sent." })
  expect(queue.list().map((task) => task.text)).toEqual(["First.", "Third."])
  set("idle")
  await tick()
  expect(sends.map((send) => send.text)).toEqual(["Boss (lead): First."])
  set("working")
  await tick()
  expect(sends).toHaveLength(1)
  set("idle")
  // An idle agent with messages held gets a new one after them, not before.
  expect((await sender.sendTask({ agent: "alpha", space: null, text: "Fourth." })).ok).toBe(true)
  expect(sends).toHaveLength(1)
  await tick()
  expect(sends.map((send) => send.text)).toEqual(["Boss (lead): First.", "Boss (lead): Third."])
  expect(await sender.cancelQueued({ agent: "alpha", space: null, index: null })).toMatchObject({ ok: true, text: "Cancelled all 1 held for alpha. Nothing of it was sent." })
  expect(await sender.cancelQueued({ agent: "alpha", space: null, index: null })).toMatchObject({ ok: false, error: "Nothing is queued for alpha." })
})

test("at most 10 held per agent; more is refused and nothing is lost", async () => {
  const { sender, queue } = setup()
  for (let index = 0; index < MAX_QUEUED_PER_AGENT; index++) expect((await sender.sendTask({ agent: "alpha", space: null, text: `T${index}` })).ok).toBe(true)
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "late" })).toMatchObject({ ok: false, error: expect.stringContaining("10 messages are already held") })
  expect(queue.list()).toHaveLength(MAX_QUEUED_PER_AGENT)
})

test("a kind that takes input mid-turn gets it while working, once; never while it waits on Allow / Deny", async () => {
  const { sender, queue, sends, set, tick } = setup({ takesNow: (agent) => takesLeadMessage(agent, true) })
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "Also check the docs." })).toMatchObject({ ok: true, text: expect.stringContaining("Sent to alpha") })
  expect(sends).toEqual([{ paneId: "w1:p1", text: "Boss (lead): Also check the docs." }])
  set("blocked")
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "Held." })).toMatchObject({ ok: true, text: expect.stringContaining("held as #1") })
  await tick()
  expect(sends).toHaveLength(1)
  set("working")
  await tick()
  await tick()
  expect(sends.map((send) => send.text)).toEqual(["Boss (lead): Also check the docs.", "Boss (lead): Held."])
  expect(queue.list()).toEqual([])
})

// The handover's first message starts a turn Got6 owns. A lead message typed into it mid-turn was stored before the
// restart reply, so Got6 took "nothing changed" as the answer to the lead's job.
test("a job queued during a handover waits until the restart turn ends, then goes as its own turn", async () => {
  const at = (minute: number) => `2026-12-16T21:0${minute}:00.000Z`
  const base = { workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude" }
  const messages: Message[] = [
    { ...base, id: "job1", kind: "prompt", at: at(0), text: "Boss (lead): Earlier job.", queued: false, lead: "Boss" },
    { ...base, id: "r1", kind: "reply", at: at(1), text: "Done.", transcriptPath: "" },
    { ...base, id: "first", kind: "prompt", at: at(2), text: "You are taking over from your earlier session.", queued: false, system: true },
  ]
  const { sender, sends, set, tick } = setup({ takesNow: (agent) => takesLeadMessage(agent, !inGot6Turn(messages, agent.paneId)) })
  set("idle", "s2")
  set("working", "s2")
  expect(await sender.sendTask({ agent: "alpha", space: null, text: "Fix #158 on Windows." })).toMatchObject({ ok: true, text: expect.stringContaining("held as #1") })
  await tick()
  expect(sends).toEqual([])
  messages.push({ ...base, id: "r2", kind: "reply", at: at(3), text: "(quiet)", transcriptPath: "", quiet: true })
  // Still working on the poll the reply is stored in: the restart turn has its reply, so it may go.
  await tick()
  expect(sends.map((send) => send.text)).toEqual(["Boss (lead): Fix #158 on Windows."])
  expect(inGot6Turn(messages, "w1:p1")).toBe(false)
})

test("a session change still delivers the held messages, in order, once; an ended agent drops them", async () => {
  const first = setup()
  await first.sender.sendTask({ agent: "alpha", space: null, text: "x" })
  await first.sender.sendTask({ agent: "alpha", space: null, text: "y" })
  first.set("working", "s2")
  await first.tick()
  expect(first.sends).toEqual([])
  first.set("idle", "s2")
  await first.tick()
  await first.tick()
  await first.tick()
  expect(first.sends.map((send) => send.text)).toEqual(["Boss (lead): x", "Boss (lead): y"])
  expect(first.notices).toEqual([])
  expect(first.queue.list()).toEqual([])
  const second = setup()
  await second.sender.sendTask({ agent: "alpha", space: null, text: "x" })
  second.end()
  await second.tick()
  expect(second.notices).toEqual(["Queued message to alpha dropped: it ended. Not sent."])
  expect(second.queue.list()).toEqual([])
})

test("paused, it waits; marked mine meanwhile, it is dropped", async () => {
  let mine = false
  const { sender, sends, notices, set, tick, setPaused, queue } = setup({ isMine: () => mine })
  await sender.sendTask({ agent: "alpha", space: null, text: "x" })
  set("idle")
  setPaused(true)
  await tick()
  expect(sends).toEqual([])
  expect(queue.list()).toHaveLength(1)
  setPaused(false)
  mine = true
  await tick()
  expect(sends).toEqual([])
  expect(notices).toEqual(["Queued message to alpha dropped: the owner marked it as theirs. Not sent."])
})

test("the limit counts on delivery: over it, the message waits", async () => {
  const limiter = createSendLimiter(() => 0)
  for (let index = 0; index < SENDS_PER_AGENT; index++) limiter.record("w1:p1")
  const { sender, sends, set, tick, queue } = setup({ limiter })
  expect((await sender.sendTask({ agent: "alpha", space: null, text: "x" })).ok).toBe(true)
  set("idle")
  await tick()
  expect(sends).toEqual([])
  expect(queue.list()).toHaveLength(1)
})

test("a passing refusal keeps it queued; a plain failure is never typed again", async () => {
  const { sender, sends, notices, set, tick, setAnswer, queue } = setup()
  await sender.sendTask({ agent: "alpha", space: null, text: "x" })
  set("idle")
  setAnswer({ ok: false, status: 409, error: "switch_pending" })
  await tick()
  expect(queue.list()).toHaveLength(1)
  setAnswer({ ok: false, status: 502, error: "engine_failed" })
  await tick()
  await tick()
  expect(sends).toHaveLength(2)
  expect(queue.list()).toEqual([])
  expect(notices).toEqual([expect.stringContaining("could not confirm")])
})

test("another lead never sends what the old one queued", async () => {
  const old = setup()
  await old.sender.sendTask({ agent: "alpha", space: null, text: "x" })
  const next = setup({ leadPaneId: "desk:p9", queue: old.queue })
  next.set("idle")
  await next.tick()
  expect(old.queue.list()).toEqual([])
  expect(next.sends).toEqual([])
  expect(next.notices).toEqual(["Queued message to alpha dropped: the lead was restarted. Not sent."])
})
