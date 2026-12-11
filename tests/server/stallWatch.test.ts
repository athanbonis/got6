import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Message } from "../../src/shared/types.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { RunFresh } from "../../src/server/engine/freshGuard.js"
import { agentAsks, createOpenSteps, createStallWatch, NUDGE_TEXT, nudgedLine, stallAction, stalledLine, stalledReply, type StallWatchDeps } from "../../src/server/agentTools/stallWatch.js"
import { sampleSnapshot } from "./fakes.js"

const base = { idle: true, openSteps: 3, asks: false, nudges: 0 }

test("stallAction: one nudge, then a wake, then nothing", () => {
  expect(stallAction(base)).toBe("nudge")
  expect(stallAction({ ...base, nudges: 1 })).toBe("wake")
  expect(stallAction({ ...base, nudges: 2 })).toBe("none")
})

test("stallAction: never when busy, asking, or without open steps", () => {
  expect(stallAction({ ...base, idle: false })).toBe("none")
  expect(stallAction({ ...base, asks: true })).toBe("none")
  expect(stallAction({ ...base, openSteps: 0 })).toBe("none")
  expect(stallAction({ ...base, openSteps: null })).toBe("none")
})

test("lines for Activity", () => {
  expect(nudgedLine("alpha", 3)).toBe("Nudged alpha to continue (3 open steps)")
  expect(nudgedLine("alpha", 1)).toBe("Nudged alpha to continue (1 open step)")
  expect(stalledLine("alpha", true)).toBe("alpha stalled again; woke the lead")
})

const msg = (id: string, kind: "prompt" | "reply", text: string, at: string, paneId = "w1:p1"): Message =>
  kind === "prompt"
    ? { id, kind, paneId, workspaceId: "w1", agentName: "alpha", agentType: "claude", at, text, queued: false }
    : { id, kind, paneId, workspaceId: "w1", agentName: "alpha", agentType: "claude", at, text, transcriptPath: "" }

test("stalledReply: only when the pane's newest message is a reply", () => {
  const messages = [msg("1", "prompt", "Go.", "2026-01-01T00:00:01Z"), msg("2", "reply", "Done one.", "2026-01-01T00:00:02Z"), msg("3", "prompt", "x", "2026-01-01T00:00:03Z", "w1:p2")]
  expect(stalledReply(messages, "w1:p1")?.id).toBe("2")
  expect(stalledReply([...messages, msg("4", "prompt", "More.", "2026-01-01T00:00:04Z")], "w1:p1")).toBeNull()
})

test("agentAsks: a question line, a pending permission or an open card about it", () => {
  const asking = [msg("1", "prompt", "Go.", "2026-01-01T00:00:01Z"), msg("2", "reply", "Shall I merge?", "2026-01-01T00:00:02Z")]
  const quiet = [msg("1", "prompt", "Go.", "2026-01-01T00:00:01Z"), msg("2", "reply", "Done one.", "2026-01-01T00:00:02Z")]
  const agent = { paneId: "w1:p1" }
  expect(agentAsks(agent, asking, new Set(), [], [], null)).toBe(true)
  expect(agentAsks(agent, quiet, new Set(), [], [], null)).toBe(false)
  expect(agentAsks(agent, quiet, new Set(), [], [{ paneId: "w1:p1" }], null)).toBe(true)
  const card = { id: "c1", at: "2026-01-01T00:00:02Z", title: "Pick", options: [], pick: null, why: "", assumed: [], priority: "blocking", answer: null, about: { workspaceId: "w1", space: "alpha", paneId: "w1:p1", agent: "alpha", sessionId: null, pr: null } } satisfies Decision
  expect(agentAsks(agent, quiet, new Set(), [card], [], null)).toBe(true)
})

test("createOpenSteps: per session; unknown is null", () => {
  const steps = createOpenSteps()
  expect(steps.get({ paneId: "w1:p1", sessionId: "s-1" })).toBeNull()
  steps.set("w1:p1", "s-1", 2)
  expect(steps.get({ paneId: "w1:p1", sessionId: "s-1" })).toBe(2)
  expect(steps.get({ paneId: "w1:p1", sessionId: "s-9" })).toBeNull()
})

test("createOpenSteps: lists carry the time written; a new session keeps the last list until it is replaced", () => {
  const steps = createOpenSteps(() => 1234)
  steps.set("w1:p1", "s-1", 4, { done: 5, total: 9 })
  expect(steps.progress({ paneId: "w1:p1", sessionId: "s-1" })).toEqual({ done: 5, total: 9, at: 1234 })
  expect(steps.progress({ paneId: "w1:p1", sessionId: "s-2" })).toEqual({ done: 5, total: 9, at: 1234 })
  // The open count is the session's own: unknown in a new one.
  expect(steps.get({ paneId: "w1:p1", sessionId: "s-2" })).toBeNull()
  steps.set("w1:p1", "s-2", 1, { done: 0, total: 2 })
  expect(steps.progress({ paneId: "w1:p1", sessionId: "s-1" })).toEqual({ done: 0, total: 2, at: 1234 })
})

test("createOpenSteps: an update with no list keeps the last list", () => {
  const steps = createOpenSteps(() => 1)
  steps.set("w1:p1", "s-1", 2, { done: 1, total: 3 })
  steps.set("w1:p1", "s-1", 0)
  expect(steps.progress({ paneId: "w1:p1", sessionId: "s-1" })).toEqual({ done: 1, total: 3, at: 1 })
  expect(steps.get({ paneId: "w1:p1", sessionId: "s-1" })).toBe(0)
})

test("createOpenSteps: saved lists come back after a restart, with no open count; writes are saved", () => {
  const saved: [string, unknown][] = []
  const steps = createOpenSteps(() => 9, { initial: { "w1:p1": { done: 2, total: 4, at: 5 } }, save: (paneId, one) => void saved.push([paneId, one]) })
  expect(steps.progress({ paneId: "w1:p1", sessionId: "s-1" })).toEqual({ done: 2, total: 4, at: 5 })
  expect(steps.get({ paneId: "w1:p1", sessionId: "s-1" })).toBeNull()
  steps.set("w1:p1", "s-1", 1, { done: 3, total: 4 })
  expect(saved).toEqual([["w1:p1", { done: 3, total: 4, at: 9 }]])
})

const stamp = (n: number): string => `2026-01-01T00:01:${String(n).padStart(2, "0")}Z`

// alpha idle with open steps; each reply is a new stall.
function harness(open: number | null = 3) {
  const snapshot: EngineSnapshot = sampleSnapshot()
  const messages: Message[] = [msg("p0", "prompt", "Do the plan.", "2026-01-01T00:00:00Z")]
  const sent: string[] = []
  const woke: string[] = []
  const records: string[] = []
  let steps = open
  let seq = 0
  const run: RunFresh = async (change) => ({ ok: true, value: await change(structuredClone(snapshot)) })
  const deps: StallWatchDeps = {
    run,
    messages: () => messages,
    openSteps: (agent) => (agent.paneId === "w1:p1" ? steps : null),
    watched: () => true,
    isIdle: () => true,
    waiting: () => false,
    asks: (agent) => agentAsks(agent, messages, new Set(), [], [], null),
    send: async (agent, text) => {
      sent.push(`${agent.name}: ${text}`)
      const message = msg(`n${++seq}`, "prompt", text, stamp(seq), agent.paneId)
      messages.push(message)
      return { ok: true, message }
    },
    wakeLead: (agent) => {
      woke.push(agent.name)
      return true
    },
    record: async (_agent, summary) => void records.push(summary),
  }
  const watch = createStallWatch(deps)
  const reply = (text: string): void => {
    seq++
    messages.push(msg(`r${seq}`, "reply", text, stamp(seq)))
  }
  const prompt = (text: string): void => {
    seq++
    messages.push(msg(`o${seq}`, "prompt", text, stamp(seq)))
  }
  return { watch, snapshot, messages, sent, woke, records, reply, prompt, setSteps: (value: number) => void (steps = value) }
}

test("one nudge, then a wake on the second stall, never two nudges", async () => {
  const h = harness()
  h.reply("Step one done.")
  await h.watch.check(h.snapshot)
  await h.watch.check(h.snapshot)
  expect(h.sent).toEqual([`alpha: ${NUDGE_TEXT}`])
  h.reply("Step two looked at.")
  await h.watch.check(h.snapshot)
  expect(h.woke).toEqual(["alpha"])
  h.reply("Still here.")
  await h.watch.check(h.snapshot)
  expect(h.sent).toHaveLength(1)
  expect(h.woke).toHaveLength(1)
  expect(h.records).toEqual(["Nudged alpha to continue (3 open steps)", "alpha stalled again; woke the lead"])
})

test("progress (fewer open steps) or a new prompt starts the count again", async () => {
  const h = harness()
  h.reply("One done.")
  await h.watch.check(h.snapshot)
  h.setSteps(2)
  h.reply("Two done.")
  await h.watch.check(h.snapshot)
  expect(h.sent).toHaveLength(2)
  expect(h.woke).toEqual([])
  h.prompt("Keep going.")
  h.reply("Three looked at.")
  await h.watch.check(h.snapshot)
  expect(h.sent).toHaveLength(3)
  expect(h.woke).toEqual([])
})

test("no nudge for a question, without step data, or with no open steps", async () => {
  const asking = harness()
  asking.reply("Which branch should I use?")
  await asking.watch.check(asking.snapshot)
  expect(asking.sent).toEqual([])
  const none = harness(null)
  none.reply("Done.")
  await none.watch.check(none.snapshot)
  expect(none.sent).toEqual([])
  const done = harness(0)
  done.reply("All done.")
  await done.watch.check(done.snapshot)
  expect(done.sent).toEqual([])
})

test("createOpenSteps: progress keeps the step list, and where it grew from", () => {
  const steps = createOpenSteps(() => 7)
  const agent = { paneId: "w1:p1", sessionId: "s-1" }
  expect(steps.progress(agent)).toBeNull()
  steps.set("w1:p1", "s-1", 6, { done: 2, total: 8, now: "Reading" })
  expect(steps.progress(agent)).toEqual({ done: 2, total: 8, now: "Reading", at: 7 })
  steps.set("w1:p1", "s-1", 6, { done: 5, total: 11 })
  expect(steps.progress(agent)).toEqual({ done: 5, total: 11, at: 7, grewFrom: 8 })
  steps.set("w1:p1", "s-1", 5, { done: 6, total: 11 })
  expect(steps.progress(agent)).toEqual({ done: 6, total: 11, at: 7, grewFrom: 8 })
  steps.set("w1:p1", "s-1", 0, { done: 0, total: 0 })
  expect(steps.progress(agent)).toBeNull()
})
