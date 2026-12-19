import Fastify from "fastify"
import { rm } from "node:fs/promises"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createSendPath } from "../../src/server/engine/sendPath.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createStartContext } from "../../src/server/spaces/spaceContext.js"
import { createSpendCap, type SpendCap } from "../../src/server/usage/spendCap.js"
import { capHit, raisedCap, type CapLimits } from "../../src/server/usage/spendCapLogic.js"
import { registerSpendCapRoutes } from "../../src/server/usage/spendCapRoutes.js"
import { createSpending } from "../../src/server/usage/spending.js"
import { CAP_STEP } from "../../src/shared/spendCap.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { tempDir } from "./tempDir.js"

test("no cap, or a cap of 0, never hits; the agent's cap comes before the space's", () => {
  expect(capHit(10_000_000, 10_000_000, { agent: null, space: null })).toBeNull()
  expect(capHit(10, 10, { agent: 0, space: 0 })).toBeNull()
  expect(capHit(99, 99, { agent: 100, space: 100 })).toBeNull()
  expect(capHit(100, 100, { agent: 100, space: 100 })).toEqual({ kind: "agent", cap: 100, used: 100 })
  expect(capHit(50, 300, { agent: 100, space: 300 })).toEqual({ kind: "space", cap: 300, used: 300 })
})

test("raise goes a step above the cap, or above what a once-allowed turn used", () => {
  expect(raisedCap({ cap: 100_000, used: 100_000 })).toBe(100_000 + CAP_STEP)
  expect(raisedCap({ cap: 100_000, used: 140_000 })).toBe(140_000 + CAP_STEP)
})

let used: Map<string, number>
let limits: CapLimits
let set: [string, number][]
let stops: string[]
let clock: number
let cap: SpendCap

beforeEach(() => {
  used = new Map()
  limits = { agent: 1000, space: null }
  set = []
  stops = []
  clock = 1
  cap = createSpendCap({
    used: (paneId) => used.get(paneId) ?? 0,
    limitsOf: () => limits,
    setLimit: async (_space, kind, tokens) => {
      set.push([kind, tokens])
      limits = { ...limits, [kind]: tokens }
    },
    stop: async (paneId) => void stops.push(paneId),
    now: () => clock,
  })
})

test("under the cap nothing is paused and no card shows", () => {
  const snap = sampleSnapshot()
  used.set("w1:p1", 999)
  cap.sync(snap)
  expect(cap.cards()).toEqual([])
  expect(cap.pass(snap.agents[0])).not.toBeNull()
})

test("at its cap an agent is paused: one card, and no send passes", () => {
  const snap = sampleSnapshot()
  used.set("w1:p1", 1000)
  cap.sync(snap)
  cap.sync(snap)
  expect(cap.cards()).toHaveLength(1)
  expect(cap.cards()[0]).toMatchObject({ paneId: "w1:p1", task: "alpha", capTokens: 1000, space: "alpha" })
  expect(cap.pass(snap.agents[0])).toBeNull()
  // Another agent under its own cap is untouched.
  expect(cap.pass(snap.agents[1])).not.toBeNull()
})

test("the lead is never paused and gets no card, though its tokens count in the space total", () => {
  const snap = sampleSnapshot()
  const lead = createSpendCap({ used: (paneId) => used.get(paneId) ?? 0, limitsOf: () => ({ agent: 1000, space: 1500 }), setLimit: async () => undefined, stop: async () => undefined, exempt: (paneId) => paneId === "w1:p1" })
  used.set("w1:p1", 5000)
  used.set("w1:p2", 100)
  lead.sync(snap)
  // The space is over its cap with the lead's tokens in it: the other agent that spent is paused, the lead is not.
  expect(lead.cards().map((card) => card.paneId)).toEqual(["w1:p2"])
  expect(lead.pass(snap.agents[0])).not.toBeNull()
  expect(lead.pass(snap.agents[0])).not.toBeNull()
  expect(lead.pass(snap.agents[1])).toBeNull()
})

test("a space cap pauses only the agents that spent, each with a card", () => {
  const snap = sampleSnapshot()
  limits = { agent: null, space: 1500 }
  used.set("w1:p1", 1000)
  used.set("w1:p2", 600)
  cap.sync(snap)
  expect(cap.cards().map((card) => card.paneId).sort()).toEqual(["w1:p1", "w1:p2"])
  expect(cap.cards()[0]?.note).toContain("alpha's daily cap")
})

test("raise: the cap that was hit goes up, the card goes away and the agent can send", async () => {
  const snap = sampleSnapshot()
  used.set("w1:p1", 1000)
  cap.sync(snap)
  const id = cap.cards()[0]?.id ?? ""
  expect(await cap.answer(id, "raise", snap)).toBe("ok")
  expect(set).toEqual([["agent", 1000 + CAP_STEP]])
  expect(cap.cards()).toEqual([])
  expect(cap.pass(snap.agents[0])).not.toBeNull()
  // A second tap finds nothing and raises nothing more.
  expect(await cap.answer(id, "raise", snap)).toBe("gone")
  expect(set).toHaveLength(1)
})

test("allow once lets one send through, then the agent is capped again with a new card", async () => {
  const snap = sampleSnapshot()
  used.set("w1:p1", 1000)
  cap.sync(snap)
  const first = cap.cards()[0]?.id ?? ""
  expect(await cap.answer(first, "once", snap)).toBe("ok")
  expect(cap.cards()).toEqual([])
  const pass = cap.pass(snap.agents[0])
  expect(pass).not.toBeNull()
  // Only one: a second send meanwhile is refused.
  expect(cap.pass(snap.agents[0])).toBeNull()
  // The turn is running and spends tokens: no card while it works.
  const working = { ...snap.agents[0], status: "working" as const }
  used.set("w1:p1", 1400)
  cap.sync({ ...snap, agents: [working, snap.agents[1]] })
  expect(cap.cards()).toEqual([])
  // It ended: capped again, new card.
  cap.sync(snap)
  expect(cap.cards()).toHaveLength(1)
  expect(cap.cards()[0]?.id).not.toBe(first)
  expect(cap.pass(snap.agents[0])).toBeNull()
})

test("an allowed send the engine refused is not spent", async () => {
  const snap = sampleSnapshot()
  used.set("w1:p1", 1000)
  cap.sync(snap)
  await cap.answer(cap.cards()[0]?.id ?? "", "once", snap)
  cap.pass(snap.agents[0])?.giveBack()
  expect(cap.pass(snap.agents[0])).not.toBeNull()
})

test("stop ends the agent's run once and keeps it paused with no card", async () => {
  const snap = sampleSnapshot()
  used.set("w1:p1", 1000)
  cap.sync(snap)
  const id = cap.cards()[0]?.id ?? ""
  expect(await cap.answer(id, "stop", snap)).toBe("ok")
  expect(await cap.answer(id, "stop", snap)).toBe("gone")
  expect(stops).toEqual(["w1:p1"])
  cap.sync(snap)
  expect(cap.cards()).toEqual([])
  expect(cap.pass(snap.agents[0])).toBeNull()
  // The owner raises the cap in the settings: it can send again.
  limits = { agent: 5000, space: null }
  expect(cap.pass(snap.agents[0])).not.toBeNull()
})

test("a choice acts only on the same agent: a replaced session or a gone pane does nothing", async () => {
  const snap = sampleSnapshot()
  used.set("w1:p1", 1000)
  cap.sync(snap)
  const id = cap.cards()[0]?.id ?? ""
  const replaced = { ...snap, agents: [{ ...snap.agents[0], sessionId: "s-other" }, snap.agents[1]] }
  expect(await cap.answer(id, "raise", replaced)).toBe("changed")
  expect(set).toEqual([])
  expect(stops).toEqual([])
})

test("a failed choice leaves the card to try again", async () => {
  const snap = sampleSnapshot()
  used.set("w1:p1", 1000)
  const broken = createSpendCap({ used: (paneId) => (paneId === "w1:p1" ? 1000 : 0), limitsOf: () => limits, setLimit: async () => { throw new Error("disk") }, stop: async () => undefined })
  broken.sync(snap)
  expect(await broken.answer(broken.cards()[0]?.id ?? "", "raise", snap)).toBe("failed")
  expect(broken.cards()).toHaveLength(1)
})

test("the count is the measured tokens of the day, and a new day starts clean", () => {
  const spending = createSpending()
  const day = new Date(2026, 5, 1, 12).getTime()
  spending.add("w1:p1", 600, day)
  spending.add("w1:p1", 500, day)
  expect(spending.agentToday("w1:p1", day)).toBe(1100)
  expect(spending.agentToday("w1:p1", day + 24 * 3600_000)).toBe(0)
})

test("routes: the settings are read and saved, and a card answer goes through the fresh snapshot", async () => {
  const snap = sampleSnapshot()
  used.set("w1:p1", 1000)
  cap.sync(snap)
  const saved: unknown[] = []
  const app = Fastify()
  registerSpendCapRoutes(app, {
    poller: { current: () => snap },
    withFreshSnapshot: (_reply, change) => change(snap),
    spaceHomes: { spendCap: () => ({ agent: 1000, space: null }), setSpendCap: async (_space, value) => void saved.push(value) },
    spendCap: cap,
  })
  await app.ready()
  expect((await app.inject({ method: "GET", url: "/api/spaces/w1/spend-cap" })).json()).toEqual({ agent: 1000, space: null })
  expect((await app.inject({ method: "PUT", url: "/api/spaces/w1/spend-cap", payload: { agent: 2000, space: null } })).statusCode).toBe(204)
  expect(saved).toEqual([{ agent: 2000, space: null }])
  expect((await app.inject({ method: "PUT", url: "/api/spaces/w1/spend-cap", payload: { agent: -5, space: null } })).statusCode).toBe(400)
  expect((await app.inject({ method: "POST", url: "/api/spend-caps/nope", payload: { choice: "stop" } })).statusCode).toBe(404)
  expect((await app.inject({ method: "POST", url: "/api/spend-caps/x", payload: { choice: "dance" } })).statusCode).toBe(400)
  const id = cap.cards()[0]?.id ?? ""
  expect((await app.inject({ method: "POST", url: `/api/spend-caps/${id}`, payload: { choice: "once" } })).statusCode).toBe(204)
  expect((await app.inject({ method: "POST", url: `/api/spend-caps/${id}`, payload: { choice: "once" } })).statusCode).toBe(404)
  await app.close()
})

let dir: string
let store: Store
beforeEach(async () => {
  dir = await tempDir("got6-cap-")
  store = await openStore(dir)
})
afterEach(() => rm(dir, { recursive: true, force: true }))

test("send path: a paused agent gets nothing typed and nothing stored; an allowed send goes once", async () => {
  const snap = sampleSnapshot()
  const engine = fakeEngine(snap)
  used.set("w1:p1", 1000)
  cap.sync(snap)
  const path_ = createSendPath({ engine, store, subagents: createSubagentTracker(), startContext: createStartContext(), spaceContextOf: () => null, instructionOf: () => null, capPass: (agent) => cap.pass(agent) })
  const agent = snap.agents[0]
  expect(await path_.sendPrompt(agent, "Hello", undefined)).toEqual({ ok: false, status: 409, error: "spend_cap" })
  expect(await path_.sendSystem(agent, "Go on")).toEqual({ ok: false, status: 409, error: "spend_cap" })
  expect(engine.prompts).toEqual([])
  expect(store.all().filter((m) => m.kind === "prompt")).toHaveLength(0)
  await cap.answer(cap.cards()[0]?.id ?? "", "once", snap)
  expect((await path_.sendPrompt(agent, "Hello", undefined)).ok).toBe(true)
  expect(engine.prompts).toHaveLength(1)
  expect(await path_.sendPrompt(agent, "Again", undefined)).toEqual({ ok: false, status: 409, error: "spend_cap" })
  expect(engine.prompts).toHaveLength(1)
})

test("send path: an engine refusal gives the allowed send back", async () => {
  const snap = sampleSnapshot()
  const engine = fakeEngine(snap)
  used.set("w1:p1", 1000)
  cap.sync(snap)
  await cap.answer(cap.cards()[0]?.id ?? "", "once", snap)
  const path_ = createSendPath({ engine, store, subagents: createSubagentTracker(), startContext: createStartContext(), spaceContextOf: () => null, instructionOf: () => null, capPass: (agent) => cap.pass(agent) })
  engine.prompt = async () => ({ ok: false, error: "not_found", detail: "gone" })
  expect((await path_.sendPrompt(snap.agents[0], "Hello", undefined)).ok).toBe(false)
  expect(cap.pass(snap.agents[0])).not.toBeNull()
})
