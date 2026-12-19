import { expect, test } from "vitest"
import { createBusyCheck, createBusyGuard, LEAD_BUSY_NUDGE_TEXT, ownerWaiting, stepLabel } from "../../src/server/engine/leadBusy.js"

const at = (seconds: number): string => new Date(1_000_000 + seconds * 1000).toISOString()
const prompt = (id: string, seconds: number, extra: object = {}) => ({ kind: "prompt", paneId: "lead", id, at: at(seconds), text: "hi", ...extra })
const reply = (id: string, seconds: number, extra: object = {}) => ({ kind: "reply", paneId: "lead", id, at: at(seconds), ...extra })

test("the first owner message with no reply after it is the one that waits", () => {
  expect(ownerWaiting([prompt("m1", 0), prompt("m2", 5)], "lead")).toEqual({ id: "m1", at: 1_000_000 })
  expect(ownerWaiting([prompt("m1", 0), reply("r1", 3), prompt("m2", 5)], "lead")).toEqual({ id: "m2", at: 1_005_000 })
  expect(ownerWaiting([prompt("m1", 0), reply("r1", 3)], "lead")).toBeNull()
  expect(ownerWaiting([], "lead")).toBeNull()
})

test("Got6's notes, the lead's own messages, commands and other panes do not count; quiet and interim replies do not answer", () => {
  expect(ownerWaiting([prompt("m1", 0, { system: true }), prompt("m2", 1, { watchdog: true }), prompt("m3", 2, { command: true }), prompt("m4", 3, { source: "got6" }), prompt("m5", 4, { lead: "Got6" })], "lead")).toBeNull()
  expect(ownerWaiting([{ ...prompt("m1", 0), paneId: "other" }], "lead")).toBeNull()
  expect(ownerWaiting([prompt("m1", 0), reply("r1", 1, { quiet: true }), reply("r2", 2, { interim: true })], "lead")?.id).toBe("m1")
})

test("the nudge is due only while the lead works, after the wait, once per owner message", () => {
  const guard = createBusyGuard()
  const wait = { id: "m1", at: 1_000_000 }
  expect(guard.due("lead", wait, true, 1_029_999, 30_000)).toBe(false)
  expect(guard.due("lead", wait, false, 1_031_000, 30_000)).toBe(false)
  expect(guard.due("lead", null, true, 1_031_000, 30_000)).toBe(false)
  expect(guard.due("lead", wait, true, 1_030_000, 30_000)).toBe(true)
  guard.sent("lead", "m1")
  expect(guard.due("lead", wait, true, 1_090_000, 30_000)).toBe(false)
  expect(guard.due("lead", { id: "m2", at: 1_100_000 }, true, 1_130_000, 30_000)).toBe(true)
})

test("the view shows the step and whether the nudge went; nothing when idle or nobody waits", () => {
  const guard = createBusyGuard()
  const wait = { id: "m1", at: 1_000_000 }
  expect(guard.view("lead", wait, true)).toEqual({ step: null, since: new Date(1_000_000).toISOString(), nudged: false })
  guard.step("lead", "gh pr list")
  guard.sent("lead", "m1")
  expect(guard.view("lead", wait, true)).toMatchObject({ step: "gh pr list", nudged: true })
  expect(guard.view("lead", wait, false)).toBeNull()
  expect(guard.view("lead", null, true)).toBeNull()
  guard.step("lead", null)
  expect(guard.stepOf("lead")).toBeNull()
})

test("the nudge text names the wait", () => {
  expect(LEAD_BUSY_NUDGE_TEXT(30)).toBe("Got6: the owner has waited 30 s. After this step, hand the rest to a helper (start_agent) and answer the owner.")
})

test("a step label is the command for a shell call, else name and input, cut short", () => {
  expect(stepLabel({ name: "Bash", category: "command", input: "gh pr list\n  --label 0.14" })).toBe("gh pr list --label 0.14")
  expect(stepLabel({ name: "Read", category: "read", input: "/a/b.ts" })).toBe("Read /a/b.ts")
  expect(stepLabel({ name: "Task", category: "helper", input: "" })).toBe("Task")
  expect(stepLabel({ name: "Bash", category: "command", input: "x".repeat(200) })).toHaveLength(80)
})

type Agent = { paneId: string; sessionId: string | null; status: string; agentType: string }

function checkSetup(over: { fresh?: Agent | undefined; midTurn?: boolean; lead?: string | null } = {}) {
  const guard = createBusyGuard()
  const messages: object[] = [prompt("m1", 0)]
  let now = 1_000_000
  const sent: string[] = []
  const lead: Agent = { paneId: "lead", sessionId: "s1", status: "working", agentType: "claude" }
  let fresh: Agent | undefined = "fresh" in over ? over.fresh : lead
  let current: Agent = lead
  const check = createBusyCheck<Agent>({
    guard,
    leadPaneId: () => (over.lead === undefined ? "lead" : over.lead),
    current: (paneId) => (paneId === "lead" ? current : undefined),
    messages: () => messages as never,
    runFresh: async (change) => change({ agents: fresh === undefined ? [] : [fresh] }),
    takesMidTurn: () => over.midTurn !== false,
    send: async (_agent, text) => void sent.push(text),
    waitMs: () => 30_000,
    now: () => now,
  })
  return { check, sent, messages, guard, at: (seconds: number) => void (now = 1_000_000 + seconds * 1000), setFresh: (value: Agent | undefined) => void (fresh = value), setCurrent: (value: Agent) => void (current = value) }
}

test("one line after the wait, then never again for that message", async () => {
  const run = checkSetup()
  run.at(29)
  await run.check()
  expect(run.sent).toEqual([])
  run.at(31)
  await run.check()
  await run.check()
  run.at(120)
  await run.check()
  expect(run.sent).toEqual([LEAD_BUSY_NUDGE_TEXT(30)])
})

test("a new owner message gets its own line", async () => {
  const run = checkSetup()
  run.at(31)
  await run.check()
  run.messages.push(reply("r1", 40), prompt("m2", 50))
  run.at(70)
  await run.check()
  run.at(81)
  await run.check()
  expect(run.sent).toHaveLength(2)
})

test("nothing is sent once the lead replied, or when its kind takes no mid-turn text, or when it is idle", async () => {
  const replied = checkSetup()
  replied.messages.push(reply("r1", 10))
  replied.at(60)
  await replied.check()
  expect(replied.sent).toEqual([])
  const closed = checkSetup({ midTurn: false })
  closed.at(60)
  await closed.check()
  expect(closed.sent).toEqual([])
  const idle = checkSetup()
  idle.setCurrent({ paneId: "lead", sessionId: "s1", status: "idle", agentType: "claude" })
  idle.at(60)
  await idle.check()
  expect(idle.sent).toEqual([])
  const nobody = checkSetup({ lead: null })
  nobody.at(60)
  await nobody.check()
  expect(nobody.sent).toEqual([])
})

test("the fresh snapshot decides: another session, a finished turn or a gone lead sends nothing, and the message stays unmarked", async () => {
  for (const fresh of [{ paneId: "lead", sessionId: "s2", status: "working", agentType: "claude" }, { paneId: "lead", sessionId: "s1", status: "idle", agentType: "claude" }, undefined]) {
    const run = checkSetup({ fresh })
    run.at(60)
    await run.check()
    expect(run.sent).toEqual([])
    expect(run.guard.nudged("lead", "m1")).toBe(false)
  }
})
