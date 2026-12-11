import { expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { canHibernate, createHibernator, createIdleClock, HIBERNATE_DEFAULT_MINUTES, type AgentFacts, type HibernateFacts, type HibernateOutcome } from "../../src/server/engine/hibernate.js"

const MIN = 60_000
const READY: HibernateFacts = { switchOn: true, minutes: 15, canStop: true, resumes: true, sessionId: "s1", sleeping: false, status: "idle", helpers: 0, asking: false, handingOver: false, switching: false, pendingWrite: false, queued: false, mine: false, lead: false, idleSince: 0, now: 15 * MIN }

test("default is 60 minutes, the 1h cache lifetime", () => {
  expect(HIBERNATE_DEFAULT_MINUTES).toBe(60)
})

test("an idle agent past the minutes, on a kind that resumes, sleeps", () => {
  expect(canHibernate(READY)).toBe(true)
  expect(canHibernate({ ...READY, now: 15 * MIN - 1 })).toBe(false)
})

test("setting off: the switch off, or 0 minutes, never hibernates", () => {
  expect(canHibernate({ ...READY, switchOn: false })).toBe(false)
  expect(canHibernate({ ...READY, minutes: 0 })).toBe(false)
})

test("engine or kind without resume, or without a session, is never hibernated", () => {
  expect(canHibernate({ ...READY, resumes: false })).toBe(false)
  expect(canHibernate({ ...READY, canStop: false })).toBe(false)
  expect(canHibernate({ ...READY, sessionId: null })).toBe(false)
})

test("never with an Allow / Deny pending", () => {
  expect(canHibernate({ ...READY, asking: true })).toBe(false)
  expect(canHibernate({ ...READY, status: "blocked" })).toBe(false)
})

test("never with a background job or subagent running", () => {
  expect(canHibernate({ ...READY, helpers: 1 })).toBe(false)
})

test("never mid-turn, with a message being written, or a lead message waiting", () => {
  expect(canHibernate({ ...READY, status: "working" })).toBe(false)
  expect(canHibernate({ ...READY, pendingWrite: true })).toBe(false)
  expect(canHibernate({ ...READY, queued: true })).toBe(false)
})

test("never during a handover or a switch", () => {
  expect(canHibernate({ ...READY, handingOver: true })).toBe(false)
  expect(canHibernate({ ...READY, switching: true })).toBe(false)
})

test("never one marked mine, never the lead, and not one already asleep", () => {
  expect(canHibernate({ ...READY, mine: true })).toBe(false)
  expect(canHibernate({ ...READY, lead: true })).toBe(false)
  expect(canHibernate({ ...READY, sleeping: true })).toBe(false)
})

test("the idle clock starts at first sight, restarts when busy or on a new session, and forgets gone agents", () => {
  const clock = createIdleClock()
  expect(clock.observe("p", "s1", false, 100)).toBe(100)
  expect(clock.observe("p", "s1", false, 500)).toBe(100)
  expect(clock.observe("p", "s1", true, 600)).toBe(600)
  expect(clock.observe("p", "s1", false, 900)).toBe(600)
  expect(clock.observe("p", "s2", false, 1000)).toBe(1000)
  expect(clock.peek("p", "s1")).toBeNull()
  clock.keep(new Set())
  expect(clock.peek("p", "s2")).toBeNull()
})

function snap(extra: Partial<EngineSnapshot["agents"][number]> = {}): EngineSnapshot {
  return { spaces: [], agents: [{ paneId: "p1", tabId: "t1", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: "s1", cwd: "C:/x", ...extra }] }
}

const PLAIN: AgentFacts = { canStop: true, resumes: true, helpers: 0, asking: false, handingOver: false, switching: false, pendingWrite: false, queued: false, mine: false, lead: false }

function setup(over: { facts?: Partial<AgentFacts>; fresh?: () => EngineSnapshot; activity?: number | null; on?: boolean } = {}) {
  let now = 0
  const calls: string[] = []
  const hibernator = createHibernator({
    run: async (change) => ({ ok: true, value: await change(over.fresh ? over.fresh() : snap()) }),
    hibernate: async (paneId, sessionId): Promise<HibernateOutcome> => {
      calls.push(`${paneId}:${sessionId}`)
      return { ok: true, savedBytes: 1 }
    },
    settings: () => ({ on: over.on ?? true, minutes: 15 }),
    facts: () => ({ ...PLAIN, ...over.facts }),
    lastActivityAt: () => over.activity ?? null,
    now: () => now,
  })
  return { hibernator, calls, at: (minutes: number) => void (now = minutes * MIN) }
}

test("hibernator: stops an agent once it has been idle for the minutes, once", async () => {
  const env = setup()
  await env.hibernator.check(snap())
  env.at(14)
  await env.hibernator.check(snap())
  expect(env.calls).toEqual([])
  env.at(15)
  await env.hibernator.check(snap())
  expect(env.calls).toEqual(["p1:s1"])
})

test("hibernator: a message since counts as activity and restarts the wait", async () => {
  const env = setup({ activity: 10 * MIN })
  await env.hibernator.check(snap())
  env.at(16)
  await env.hibernator.check(snap())
  expect(env.calls).toEqual([])
  env.at(25)
  await env.hibernator.check(snap())
  expect(env.calls).toEqual(["p1:s1"])
})

test("hibernator: busy at any look restarts the wait", async () => {
  const env = setup()
  await env.hibernator.check(snap())
  env.at(10)
  await env.hibernator.check(snap({ status: "working" }))
  env.at(20)
  await env.hibernator.check(snap())
  expect(env.calls).toEqual([])
  env.at(25)
  await env.hibernator.check(snap())
  expect(env.calls).toEqual(["p1:s1"])
})

test("hibernator: decides again on the fresh snapshot; a different session or a now-busy agent is left alone", async () => {
  const fresh = [() => snap({ sessionId: "s2" }), () => snap({ status: "working" }), () => snap({ name: "other" }), () => snap({ workspaceId: "w2" }), () => ({ spaces: [], agents: [] })]
  for (const one of fresh) {
    const env = setup({ fresh: one })
    await env.hibernator.check(snap())
    env.at(20)
    await env.hibernator.check(snap())
    expect(env.calls).toEqual([])
  }
})

test("hibernator: facts are read again on the fresh snapshot (an ask that arrived since)", async () => {
  const facts: Partial<AgentFacts> = {}
  const env = setup({ facts })
  await env.hibernator.check(snap())
  env.at(20)
  facts.asking = true
  await env.hibernator.check(snap())
  expect(env.calls).toEqual([])
})

test("hibernator: with the setting off nothing is stopped; the lead, mine and a kind without resume stay awake", async () => {
  for (const options of [{ on: false }, { facts: { lead: true } }, { facts: { mine: true } }, { facts: { resumes: false } }]) {
    const env = setup(options)
    await env.hibernator.check(snap())
    env.at(60)
    await env.hibernator.check(snap())
    expect(env.calls).toEqual([])
  }
})

test("hibernator: a busy guard leaves it for the next poll", async () => {
  let busy = true
  const calls: string[] = []
  let now = 0
  const hibernator = createHibernator({
    run: async (change) => (busy ? { ok: false, error: "busy" } : { ok: true, value: await change(snap()) }),
    hibernate: async (paneId) => {
      calls.push(paneId)
      return { ok: true, savedBytes: null }
    },
    settings: () => ({ on: true, minutes: 15 }),
    facts: () => PLAIN,
    lastActivityAt: () => null,
    now: () => now,
  })
  await hibernator.check(snap())
  now = 20 * MIN
  await hibernator.check(snap())
  expect(calls).toEqual([])
  busy = false
  await hibernator.check(snap())
  expect(calls).toEqual(["p1"])
})
