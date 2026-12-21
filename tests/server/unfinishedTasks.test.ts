import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { Guarded, RunFresh } from "../../src/server/engine/freshGuard.js"
import { createLeadWake, QUIET_LINE, type WakeState } from "../../src/server/lead/leadWake.js"
import { clockTime, restartNoteText, taskFinished, unfinishedTasks } from "../../src/server/lead/unfinishedTasks.js"

const prompt = (id: string, paneId: string, at: string, extra: Partial<Message> = {}): Message => ({ kind: "prompt", id, workspaceId: "w1", paneId, agentName: "x", agentType: "claude", at, text: "Go.", queued: false, ...extra }) as Message
const reply = (id: string, paneId: string, at: string, extra: Partial<Message> = {}): Message => ({ kind: "reply", id, workspaceId: "w1", paneId, agentName: "x", agentType: "claude", at, text: "ok", transcriptPath: "", ...extra }) as Message
const panes = new Set(["p1", "p2", "p3"])

test("an agent's last lead or owner task without a final reply is unfinished", () => {
  const messages = [
    prompt("a", "p1", "2026-12-01T10:00:00Z", { lead: "Boss" }),
    prompt("b", "p2", "2026-12-01T10:00:00Z"),
    reply("r2", "p2", "2026-12-01T10:05:00Z"),
    prompt("c", "p3", "2026-12-01T10:00:00Z"),
    reply("r3", "p3", "2026-12-01T10:01:00Z", { interim: true }),
  ]
  expect(unfinishedTasks(messages, panes).map((task) => [task.paneId, task.from])).toEqual([["p1", "lead"], ["p3", "owner"]])
})

test("commands, system, watchdog, Got6 and queued prompts are not tasks; a later task replaces an earlier one", () => {
  const messages = [
    prompt("a", "p1", "2026-12-01T10:00:00Z"),
    reply("r", "p1", "2026-12-01T10:01:00Z"),
    prompt("b", "p1", "2026-12-01T10:02:00Z", { command: true }),
    prompt("c", "p1", "2026-12-01T10:03:00Z", { system: true }),
    prompt("d", "p1", "2026-12-01T10:04:00Z", { watchdog: true }),
    prompt("e", "p1", "2026-12-01T10:05:00Z", { queued: true }),
    prompt("f", "p2", "2026-12-01T10:00:00Z"),
    prompt("g", "p2", "2026-12-01T10:06:00Z", { lead: "Boss" }),
  ]
  expect(unfinishedTasks(messages, panes).map((task) => [task.id, task.from])).toEqual([["g", "lead"]])
  expect(unfinishedTasks(messages, new Set(["p3"]))).toEqual([])
})

test("note text names the sender and local time", () => {
  const at = new Date(2026, 11, 1, 12, 58).toISOString()
  expect(clockTime(at)).toBe("12:58")
  expect(restartNoteText("prism", { paneId: "p1", id: "a", at, from: "lead" })).toBe("@prism had an unfinished task from the lead (12:58) when the app restarted.")
  expect(restartNoteText("prism", { paneId: "p1", id: "a", at, from: "owner" })).toContain("from the owner")
})

const SNAP: EngineSnapshot = {
  spaces: [{ id: "w1", label: "api" }, { id: "desk", label: "Lead desk" }],
  agents: [
    { paneId: "p1", tabId: "t1", workspaceId: "w1", name: "prism", agentType: "claude", status: "idle", sessionId: "s1", cwd: "C:/api" },
    { paneId: "lead", tabId: "t4", workspaceId: "desk", name: "Boss", agentType: "claude", status: "idle", sessionId: "s4", cwd: "C:/desk" },
  ],
}

function wakeWith(messages: Message[], leadPane: string | null, initial: WakeState | null = null, options: { paused?: () => boolean; cutOff?: ReadonlySet<string>; fail?: () => boolean } = {}) {
  const sends: string[] = []
  const saved: WakeState[] = []
  const run: RunFresh = async <T,>(work: (fresh: EngineSnapshot) => Promise<T>): Promise<Guarded<T>> => ({ ok: true, value: await work(structuredClone(SNAP)) })
  const wake = createLeadWake({
    state: { initial, save: (state) => saved.push(state) },
    run,
    lead: () => ({ paneId: leadPane, workspaceId: "desk", paused: options.paused?.() ?? false }),
    isIdle: (agent) => agent.status === "idle",
    messages: () => messages,
    send: async (lead, text) => (options.fail?.() === true ? { ok: false, status: 409, error: "agent_blocked" } : (sends.push(text), { ok: true, message: reply("x", lead.paneId, "x") })),
    now: () => 0,
    ...(options.cutOff ? { cutOff: () => options.cutOff ?? new Set<string>() } : {}),
  })
  return { wake, sends, saved }
}

test("after a restart the lead gets one note per unfinished task, never repeated", async () => {
  const messages = [prompt("a", "p1", new Date(2026, 11, 1, 12, 58).toISOString(), { lead: "Boss" })]
  const first = wakeWith(messages, "lead")
  await first.wake.check(SNAP)
  await first.wake.check(SNAP)
  expect(first.sends).toEqual([`@prism had an unfinished task from the lead (12:58) when the app restarted.\n${QUIET_LINE}`])
  // A second restart with the same task: the saved state remembers it.
  const second = wakeWith(messages, "lead", first.saved.at(-1) ?? null)
  await second.wake.check(SNAP)
  expect(second.sends).toEqual([])
})

test("a restart note waits out a pause and a refused send, and goes once", async () => {
  const messages = [prompt("a", "p1", new Date(2026, 11, 1, 12, 58).toISOString(), { lead: "Boss" })]
  let paused = true
  let fail = false
  const first = wakeWith(messages, "lead", null, { paused: () => paused, fail: () => fail })
  await first.wake.check(SNAP)
  expect(first.sends).toEqual([])
  // Got6 restarts again while paused: the note is still kept.
  const second = wakeWith(messages, "lead", first.saved.at(-1) ?? null, { paused: () => paused, fail: () => fail })
  await second.wake.check(SNAP)
  paused = false
  fail = true
  await second.wake.check(SNAP)
  expect(second.sends).toEqual([])
  fail = false
  await second.wake.check(SNAP)
  await second.wake.check(SNAP)
  expect(second.sends).toEqual([`@prism had an unfinished task from the lead (12:58) when the app restarted.\n${QUIET_LINE}`])
})

test("an agent Got6 tells to continue gets no restart note", async () => {
  const messages = [prompt("a", "p1", "2026-12-01T10:00:00Z", { lead: "Boss" })]
  const { wake, sends, saved } = wakeWith(messages, "lead", null, { cutOff: new Set(["p1"]) })
  await wake.check(SNAP)
  expect(sends).toEqual([])
  // Noted all the same, so a later restart doesn't bring it up.
  expect(saved.at(-1)?.noted).toEqual(["a"])
})

test("no lead, no note", async () => {
  const { wake, sends } = wakeWith([prompt("a", "p1", "2026-12-01T10:00:00Z")], null)
  await wake.check(SNAP)
  expect(sends).toEqual([])
})

test("an agent finished its task when a real task has a later final reply", () => {
  expect(taskFinished([], "p1")).toBe(false)
  // Never tasked: a reply alone is not a finished task.
  expect(taskFinished([reply("r", "p1", "2026-12-01T10:00:00Z")], "p1")).toBe(false)
  const tasked = [prompt("a", "p1", "2026-12-01T10:00:00Z", { lead: "Boss" })]
  expect(taskFinished(tasked, "p1")).toBe(false)
  expect(taskFinished([...tasked, reply("r", "p1", "2026-12-01T10:01:00Z", { interim: true })], "p1")).toBe(false)
  const done = [...tasked, reply("r", "p1", "2026-12-01T10:02:00Z")]
  expect(taskFinished(done, "p1")).toBe(true)
  expect(taskFinished(done, "p2")).toBe(false)
  // A new task reopens it; commands and queued prompts are not tasks.
  expect(taskFinished([...done, prompt("b", "p1", "2026-12-01T10:03:00Z")], "p1")).toBe(false)
  expect(taskFinished([...done, prompt("c", "p1", "2026-12-01T10:03:00Z", { command: true }), prompt("d", "p1", "2026-12-01T10:04:00Z", { queued: true })], "p1")).toBe(true)
})
