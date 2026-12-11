import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { RunFresh } from "../../src/server/engine/freshGuard.js"
import { answerFate, createAnswerDelivery, deliveryAfter } from "../../src/server/lead/leadAnswers.js"
import { createMemoryLeadDesk, type LeadDesk } from "../../src/server/lead/leadDesk.js"
import type { SendOutcome } from "../../src/server/engine/sendPath.js"

const agent = (status: "idle" | "working", sessionId = "s1"): EngineSnapshot["agents"][number] => ({ paneId: "w1:p1", tabId: "t1", workspaceId: "w1", name: "alpha", agentType: "claude", status, sessionId, cwd: "C:/a" })
const MESSAGE: Message = { id: "m", kind: "prompt", paneId: "w1:p1", workspaceId: "w1", agentName: "alpha", agentType: "claude", text: "x", at: "t", queued: false }
const ABOUT = { workspaceId: "w1", space: "api", paneId: "w1:p1", agent: "alpha", sessionId: "s1", pr: null }

test("an answer goes only to the same agent in the same space and session, when it takes messages", () => {
  expect(answerFate(ABOUT, undefined, true)).toEqual({ act: "drop", why: "it ended" })
  expect(answerFate(ABOUT, { ...agent("idle"), workspaceId: "w2" }, true)).toEqual({ act: "drop", why: "it ended" })
  expect(answerFate(ABOUT, agent("idle", "s2"), true)).toEqual({ act: "send" })
  expect(answerFate(ABOUT, agent("working", "s2"), false)).toEqual({ act: "wait" })
  expect(answerFate({ ...ABOUT, agent: null }, agent("idle", "s2"), true)).toEqual({ act: "drop", why: "it started a new session" })
  expect(answerFate({ ...ABOUT, sessionId: null }, agent("idle", "s2"), true)).toEqual({ act: "send" })
  // Another agent in the pane after a new session: dropped.
  expect(answerFate(ABOUT, { ...agent("idle", "s2"), name: "beta" }, true)).toEqual({ act: "drop", why: "it ended" })
  // A reused pane with another agent in it, session unknown: dropped, never typed.
  expect(answerFate({ ...ABOUT, sessionId: null }, { ...agent("idle", "s2"), name: "beta" }, true)).toEqual({ act: "drop", why: "it ended" })
  expect(answerFate(ABOUT, agent("working"), false)).toEqual({ act: "wait" })
})

test("after a send: sent, unsure on a 502, queued again on a refusal that passes, else dropped", () => {
  expect(deliveryAfter({ ok: true, message: MESSAGE }, "t")).toEqual({ state: "sent", at: "t" })
  expect(deliveryAfter({ ok: false, status: 502, error: "engine_failed" }, "t")).toEqual({ state: "unsure", at: "t" })
  expect(deliveryAfter({ ok: false, status: 409, error: "agent_blocked" }, "t")).toEqual({ state: "queued", at: "t" })
  expect(deliveryAfter({ ok: false, status: 404, error: "not_found" }, "t")).toEqual({ state: "dropped", why: "it ended", at: "t" })
})

async function queuedDesk(): Promise<LeadDesk> {
  const desk = createMemoryLeadDesk(undefined, undefined, () => "d1")
  await desk.addDecision({ title: "Ship?", options: ["Ship", "Hold"], pick: 0, why: "w", assumed: [], priority: "today", about: ABOUT })
  await desk.answer("d1", 1, "t", "Hold", { state: "queued", at: "t" })
  return desk
}

function setup(desk: LeadDesk, snap: EngineSnapshot, outcome: () => SendOutcome) {
  const sent: string[] = []
  const notices: string[] = []
  const run: RunFresh = async (change) => ({ ok: true, value: await change(structuredClone(snap)) })
  const answers = createAnswerDelivery({
    desk,
    run,
    takesMessage: (candidate) => candidate.status === "idle",
    send: async (_agent, text) => {
      sent.push(text)
      return outcome()
    },
    notice: (text) => notices.push(text),
    now: () => 0,
  })
  return { answers, sent, notices }
}

test("a queued answer waits while busy, then goes once as the owner's words, before anything else that poll", async () => {
  const desk = await queuedDesk()
  const snap: EngineSnapshot = { spaces: [{ id: "w1", label: "api" }], agents: [agent("working")] }
  const { answers, sent, notices } = setup(desk, snap, () => ({ ok: true, message: MESSAGE }))
  await answers.deliver(snap)
  expect(sent).toEqual([])
  expect(answers.waiting("w1:p1")).toBe(true)
  snap.agents = [agent("idle")]
  await answers.deliver(snap)
  await answers.deliver(snap)
  expect(sent).toEqual(['Decision "Ship?": Hold'])
  expect(desk.data().decisions[0]?.delivery?.state).toBe("sent")
  expect(notices).toEqual(['Answer to "Ship?": Sent to alpha.'])
  expect(answers.waiting("w1:p1")).toBe(false)
})

test("a queued answer goes once to the new session of the same agent, even after two session changes", async () => {
  const desk = await queuedDesk()
  const snap: EngineSnapshot = { spaces: [], agents: [agent("working", "s2")] }
  const { answers, sent, notices } = setup(desk, snap, () => ({ ok: true, message: MESSAGE }))
  await answers.deliver(snap)
  expect(sent).toEqual([])
  snap.agents = [agent("idle", "s3")]
  await answers.deliver(snap)
  snap.agents = [agent("idle", "s4")]
  await answers.deliver(snap)
  expect(sent).toEqual(['Decision "Ship?": Hold'])
  expect(desk.data().decisions[0]?.delivery?.state).toBe("sent")
  expect(notices).toEqual(['Answer to "Ship?": Sent to alpha.'])
})

test("a queued answer is not typed into a different agent that took the pane in a new session", async () => {
  const desk = await queuedDesk()
  const snap: EngineSnapshot = { spaces: [], agents: [{ ...agent("idle", "s2"), name: "beta" }] }
  const { answers, sent, notices } = setup(desk, snap, () => ({ ok: true, message: MESSAGE }))
  await answers.deliver(snap)
  expect(sent).toEqual([])
  expect(desk.data().decisions[0]?.delivery).toMatchObject({ state: "dropped", why: "it ended" })
  expect(notices).toEqual(['Answer to "Ship?": Not delivered to alpha: it ended.'])
})

test("a 502 in a new session is never typed again", async () => {
  const desk = await queuedDesk()
  const snap: EngineSnapshot = { spaces: [], agents: [agent("idle", "s2")] }
  const failing = setup(desk, snap, () => ({ ok: false, status: 502, error: "engine_failed" }))
  await failing.answers.deliver(snap)
  snap.agents = [agent("idle", "s3")]
  await failing.answers.deliver(snap)
  expect(failing.sent).toHaveLength(1)
  expect(desk.data().decisions[0]?.delivery?.state).toBe("unsure")
})

test("a queued answer is dropped when its agent ended; a 502 is never typed again", async () => {
  const ended = await queuedDesk()
  const gone = setup(ended, { spaces: [], agents: [] }, () => ({ ok: true, message: MESSAGE }))
  await gone.answers.deliver({ spaces: [], agents: [] })
  expect(ended.data().decisions[0]?.delivery).toMatchObject({ state: "dropped", why: "it ended" })
  expect(gone.notices).toEqual(['Answer to "Ship?": Not delivered to alpha: it ended.'])

  const unsure = await queuedDesk()
  const snap: EngineSnapshot = { spaces: [], agents: [agent("idle")] }
  const failing = setup(unsure, snap, () => ({ ok: false, status: 502, error: "engine_failed" }))
  await failing.answers.deliver(snap)
  await failing.answers.deliver(snap)
  expect(failing.sent).toHaveLength(1)
  expect(unsure.data().decisions[0]?.delivery?.state).toBe("unsure")

  const blocked = await queuedDesk()
  const refusing = setup(blocked, snap, () => ({ ok: false, status: 409, error: "agent_blocked" }))
  await refusing.answers.deliver(snap)
  expect(blocked.data().decisions[0]?.delivery?.state).toBe("queued")
})
