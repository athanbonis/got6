import { rm } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { NOTEBOOK_ASK, notebookAsk, TAKEOVER_LINE } from "../../src/server/handover/handoverText.js"
import { memorySpaceDecisions, type SpaceDecisions } from "../../src/server/spaces/spaceDecisions.js"
import { memoryNotebooks } from "../../src/server/handover/notebooks.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createUsageTracker, type UsageTracker } from "../../src/server/usage/usage.js"
import type { Agent } from "../../src/shared/types.js"
import { sessionHeaders } from "./session.js"
import { fakeEngine, type FakeEngine, fakeEvents, type FakeEvents, pushReply, sampleSnapshot, withStatus } from "./fakes.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const NOTEBOOK = "## Goal\nShip the parser.\n## Current state\nTests pass; docs next."
const OLDER = "## Goal\nAn older note."
const EMPTY_FENCE = "```markdown\n```"

let dir: string
let store: Store
let engine: FakeEngine
let events: FakeEvents
let poller: Poller
let notebooks: ReturnType<typeof memoryNotebooks>
let app: FastifyInstance
let usage: UsageTracker

async function setup(options: { snap?: EngineSnapshot; waitMs?: number; decisions?: SpaceDecisions } = {}): Promise<void> {
  engine = fakeEngine(options.snap ?? sampleSnapshot())
  events = fakeEvents()
  poller = createPoller(engine, store)
  await poller.tick()
  notebooks = memoryNotebooks()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  usage = createUsageTracker()
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, replies: { events }, notebooks, handoverWaitMs: options.waitMs, usage, decisions: options.decisions })
}

beforeEach(async () => {
  dir = await tempDir("got6-handover-")
  store = await openStore(dir)
  await setup()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const json = { ...COOKIE, "content-type": "application/json" }

function handover(paneId = "w1:p1", expectName = "alpha") {
  return app.inject({ method: "POST", url: `/api/agents/${encodeURIComponent(paneId)}/handover`, headers: json, payload: JSON.stringify({ expectName }) })
}

function choose(choice: string, paneId = "w1:p1") {
  return app.inject({ method: "POST", url: `/api/agents/${encodeURIComponent(paneId)}/handover/choice`, headers: json, payload: JSON.stringify({ choice }) })
}

function send(text: string, paneId = "w1:p1") {
  return app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId, text } })
}

async function agentState(paneId = "w1:p1"): Promise<Agent | undefined> {
  const state: { agents: Agent[] } = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  return state.agents.find((agent) => agent.paneId === paneId)
}

const sentTexts = (): string[] => engine.prompts.map(([, text]) => text)
const noteTexts = (): string[] => store.notes().map((note) => note.text)

test("a handover asks once for the notebook, saves the reply and starts fresh with it; typed text waits and goes after", async () => {
  expect((await handover()).statusCode).toBe(202)
  expect(sentTexts()).toEqual([NOTEBOOK_ASK])
  expect((await agentState())?.handover).toMatchObject({ phase: "asking" })

  const held = await send("Also check the docs.")
  expect([held.statusCode, held.json()]).toEqual([202, { held: true }])
  expect(sentTexts()).toEqual([NOTEBOOK_ASK])

  await pushReply(events, "w1:p1", NOTEBOOK, "s-1")
  await poller.tick()

  expect(notebooks.files.get("w1:p1")).toBe(NOTEBOOK)
  expect(engine.fresh).toEqual([["w1:p1", null]])
  const [ask, first, after] = sentTexts()
  expect(ask).toBe(NOTEBOOK_ASK)
  expect(first.startsWith(TAKEOVER_LINE)).toBe(true)
  expect(first).toContain(NOTEBOOK)
  expect(after).toContain("Also check the docs.")
  expect(sentTexts()).toHaveLength(3)
  expect(store.notes().filter((note) => note.shift === true)).toHaveLength(1)
  expect(store.notes().find((note) => note.shift === true)?.handover?.kind).toBe("handover")
  expect(store.notes().find((note) => note.shift === true)?.handover?.foldIds).toHaveLength(3)
  expect(store.notes().find((note) => note.shift === true)?.handover?.sessionId).toBe("s-1")
  expect((await agentState())?.handover).toBeUndefined()

  // Nothing more on later polls.
  await poller.tick()
  expect(sentTexts()).toHaveLength(3)
  expect(engine.fresh).toHaveLength(1)
})

test("the ask and the takeover message are stored as system prompts; typed text is not", async () => {
  await handover()
  await send("Also check the docs.")
  await pushReply(events, "w1:p1", NOTEBOOK, "s-1")
  await poller.tick()
  const prompts = store.all().filter((message) => message.kind === "prompt")
  expect(prompts.map((message) => message.kind === "prompt" && message.system === true)).toEqual([true, true, false])
})

test("with a decisions file, the ask names it and the first message has the entries since the old session started", async () => {
  await app.close()
  const decisions = memorySpaceDecisions()
  await setup({ decisions })
  const file = decisions.fileFor("w1", null)
  const entry = { answer: "yes", reason: "", who: "owner", link: "card d1" }
  await decisions.append(file, { ...entry, at: new Date(2020, 0, 1), question: "Old one" })
  await send("Start.")
  await pushReply(events, "w1:p1", "Started.", "s-1")
  await decisions.append(file, { ...entry, at: new Date(), question: "New one" })
  await new Promise((resolve) => setTimeout(resolve, 5))
  expect((await handover()).statusCode).toBe(202)
  expect(sentTexts().at(-1)).toBe(notebookAsk(file))
  await pushReply(events, "w1:p1", NOTEBOOK, "s-1")
  await poller.tick()
  const first = sentTexts().find((text) => text.startsWith(TAKEOVER_LINE)) ?? ""
  expect(first).toContain(NOTEBOOK)
  const since = first.slice(first.indexOf("during your earlier session"), first.indexOf("Older ones are in"))
  expect(since).toContain("New one → yes")
  expect(since).not.toContain("Old one")
  // The space context that follows lists only the older entries, so each decision goes once.
  expect(first).toContain("Earlier decisions in this space (newest last)")
  expect(first.split("New one → yes")).toHaveLength(2)
  expect(first.split("Old one")).toHaveLength(2)
  expect(first).not.toContain("Decisions made in this space (newest last)")
})

test("a handover is refused for a busy, renamed, unsupported or already handing-over agent", async () => {
  expect((await handover("w1:p2", "beta")).json()).toEqual({ error: "agent_busy" })
  expect((await handover("w1:p1", "someone")).json()).toEqual({ error: "changed" })
  expect((await handover("w1:p3", "gamma")).statusCode).toBe(422)
  expect((await handover("w9:p9", "x")).statusCode).toBe(404)
  expect((await handover()).statusCode).toBe(202)
  expect((await handover()).json()).toEqual({ error: "already" })
  expect(sentTexts()).toEqual([NOTEBOOK_ASK])
})

test("while handing over, a fresh start or other sends do not reach the old session", async () => {
  expect((await handover()).statusCode).toBe(202)
  const fresh = await app.inject({ method: "POST", url: "/api/agents/w1%3Ap1/fresh", headers: json, payload: JSON.stringify({ expectName: "alpha" }) })
  expect(fresh.json()).toEqual({ error: "agent_busy" })
  expect(engine.fresh).toEqual([])
  expect(sentTexts()).toEqual([NOTEBOOK_ASK])
})

test("a refused ask ends the claim and sends nothing more", async () => {
  engine.promptResult = { ok: false, error: "agent_blocked", detail: "blocked" }
  expect((await handover()).statusCode).toBe(409)
  expect((await agentState())?.handover).toBeUndefined()
  engine.promptResult = { ok: true }
  expect((await send("hello")).statusCode).toBe(200)
})

test("no notebook in time: the owner chooses; cancel keeps the session and sends what was typed there", async () => {
  await app.close()
  await setup({ waitMs: 0 })
  expect((await handover()).statusCode).toBe(202)
  expect((await send("still there?")).statusCode).toBe(202)
  await poller.tick()
  expect((await agentState())?.handover).toMatchObject({ phase: "choose", reason: "timeout" })
  expect(noteTexts().some((text) => text.includes("did not reply with its notebook in time"))).toBe(true)
  expect((await choose("cancel")).statusCode).toBe(204)
  expect(engine.fresh).toEqual([])
  expect(sentTexts()).toEqual([NOTEBOOK_ASK, expect.stringContaining("still there?")])
  expect((await agentState())?.handover).toBeUndefined()
  expect((await choose("cancel")).json()).toEqual({ error: "not_waiting" })
})

test("an empty notebook: the owner hands over with the notebook as it is", async () => {
  notebooks.files.set("w1:p1", OLDER)
  expect((await handover()).statusCode).toBe(202)
  await pushReply(events, "w1:p1", EMPTY_FENCE, "s-1")
  await poller.tick()
  expect((await agentState())?.handover).toMatchObject({ phase: "choose", reason: "empty" })
  expect((await choose("go")).statusCode).toBe(204)
  expect(engine.fresh).toEqual([["w1:p1", null]])
  expect(sentTexts()[1]).toContain("An older note.")
  expect(notebooks.files.get("w1:p1")).toBe(OLDER)
})

test("a late notebook choice of go starts fresh with the saved notebook", async () => {
  await app.close()
  await setup({ waitMs: 0 })
  notebooks.files.set("w1:p1", "## Goal\nAn older note.")
  expect((await handover()).statusCode).toBe(202)
  await poller.tick()
  expect((await choose("go")).statusCode).toBe(204)
  expect(engine.fresh).toEqual([["w1:p1", null]])
  expect(sentTexts()[1]).toContain("An older note.")
  expect(notebooks.files.get("w1:p1")).toBe("## Goal\nAn older note.")
})

test("a notebook that comes after the time limit is still used on go", async () => {
  await app.close()
  await setup({ waitMs: 0 })
  expect((await handover()).statusCode).toBe(202)
  await poller.tick()
  await pushReply(events, "w1:p1", NOTEBOOK, "s-1")
  expect((await choose("go")).statusCode).toBe(204)
  expect(notebooks.files.get("w1:p1")).toBe(NOTEBOOK)
  expect(sentTexts()[1]).toContain(NOTEBOOK)
})

test("the fresh start waits while the agent is still busy, then goes once", async () => {
  expect((await handover()).statusCode).toBe(202)
  engine.snap = withStatus(sampleSnapshot(), "w1:p1", "working")
  await pushReply(events, "w1:p1", NOTEBOOK, "s-1")
  await poller.tick()
  expect(engine.fresh).toEqual([])
  expect((await agentState())?.handover).toMatchObject({ phase: "starting" })
  engine.snap = sampleSnapshot()
  await poller.tick()
  await poller.tick()
  expect(engine.fresh).toHaveLength(1)
  expect(sentTexts()).toHaveLength(2)
})

test("a session that changed meanwhile cancels the handover", async () => {
  expect((await handover()).statusCode).toBe(202)
  await pushReply(events, "w1:p1", NOTEBOOK, "s-1")
  engine.snap = { ...sampleSnapshot(), agents: sampleSnapshot().agents.map((agent) => (agent.paneId === "w1:p1" ? { ...agent, sessionId: "s-other" } : agent)) }
  await poller.tick()
  expect(engine.fresh).toEqual([])
  expect(noteTexts().some((text) => text.includes("handover failed"))).toBe(true)
  expect((await agentState())?.handover).toBeUndefined()
})

test("the notebook reads back for Details", async () => {
  expect((await app.inject({ method: "GET", url: "/api/agents/w1%3Ap1/notebook", headers: COOKIE })).json()).toEqual({ text: null })
  notebooks.files.set("w1:p1", NOTEBOOK)
  expect((await app.inject({ method: "GET", url: "/api/agents/w1%3Ap1/notebook", headers: COOKIE })).json()).toEqual({ text: NOTEBOOK })
  expect((await app.inject({ method: "GET", url: "/api/agents/w9%3Ap9/notebook", headers: COOKIE })).statusCode).toBe(404)
})

function reportContext(paneId: string, sessionId: string, percent: number, at = Date.now()): void {
  const agent = sampleSnapshot().agents.find((candidate) => candidate.paneId === paneId)
  if (!agent) throw new Error("no such agent")
  const context = { size: 200_000, usedPercentage: percent, inputTokens: null, outputTokens: null, compactWindow: null }
  usage.report(agent, { paneId, sessionId, modelId: null, context, limits: { fiveHour: null, sevenDay: null }, costUsd: null }, at)
}

function autoSwitch(on?: boolean) {
  const url = "/api/spaces/w1/auto-handover"
  return on === undefined ? app.inject({ method: "GET", url, headers: COOKIE }) : app.inject({ method: "PUT", url, headers: json, payload: JSON.stringify({ on }) })
}

test("at 85% an idle agent hands over on its own, says so, and only once per session", async () => {
  reportContext("w1:p1", "s-1", 90)
  await poller.tick()
  expect(sentTexts()).toEqual([NOTEBOOK_ASK])
  expect(noteTexts().some((text) => text.includes("alpha is 90% full"))).toBe(true)
  await pushReply(events, "w1:p1", NOTEBOOK, "s-1")
  await poller.tick()
  expect(engine.fresh).toEqual([["w1:p1", null]])
  expect(sentTexts()).toHaveLength(2)
  await poller.tick()
  expect(sentTexts()).toHaveLength(2)
})

test("not below the mark (60% of where Claude compacts), not while working, and not after the owner typed since that turn", async () => {
  reportContext("w1:p1", "s-1", 45)
  reportContext("w1:p2", "s-2", 95)
  await poller.tick()
  expect(sentTexts()).toEqual([])
  reportContext("w1:p1", "s-1", 90, Date.now() - 60_000)
  expect((await send("one more thing")).statusCode).toBe(200)
  await poller.tick()
  expect(sentTexts()).toHaveLength(1)
  expect(sentTexts()[0].startsWith("one more thing")).toBe(true)
})

test("the space's switch is on by default and turns the rule off", async () => {
  expect((await autoSwitch()).json()).toEqual({ on: true })
  expect((await autoSwitch(false)).statusCode).toBe(204)
  expect((await autoSwitch()).json()).toEqual({ on: false })
  reportContext("w1:p1", "s-1", 95)
  await poller.tick()
  expect(sentTexts()).toEqual([])
  expect((await app.inject({ method: "PUT", url: "/api/spaces/w1/auto-handover", headers: json, payload: JSON.stringify({ on: "yes" }) })).json()).toEqual({ error: "bad_value" })
})

test("an auto handover whose notebook does not come is cancelled and told, with no choice and no retry", async () => {
  await app.close()
  await setup({ waitMs: 0 })
  reportContext("w1:p1", "s-1", 90)
  await poller.tick()
  expect(sentTexts()).toEqual([NOTEBOOK_ASK])
  await poller.tick()
  await poller.tick()
  expect(engine.fresh).toEqual([])
  expect(noteTexts().some((text) => text.includes("so the handover is cancelled"))).toBe(true)
  expect((await agentState())?.handover).toBeUndefined()
  expect(sentTexts()).toEqual([NOTEBOOK_ASK])
})

test("a message typed during a handover shows on the agent as held, and the new session is saved on the note once seen", async () => {
  await handover()
  expect((await agentState())?.handover?.held).toBeUndefined()
  await send("wait")
  expect((await agentState())?.handover).toMatchObject({ phase: "asking", sessionId: "s-1", held: true })
  await pushReply(events, "w1:p1", NOTEBOOK, "s-1")
  await poller.tick()
  const shift = () => store.notes().find((note) => note.shift === true)?.handover
  expect(shift()).toMatchObject({ sessionId: "s-1" })
  expect(shift()?.toSessionId).toBeUndefined()
  // The old session is still showing: nothing to save yet.
  await poller.tick()
  expect(shift()?.toSessionId).toBeUndefined()
  const now = sampleSnapshot()
  engine.snap = { ...now, agents: now.agents.map((agent) => (agent.paneId === "w1:p1" ? { ...agent, sessionId: "s-new" } : agent)) }
  await poller.tick()
  expect(shift()?.toSessionId).toBe("s-new")
})

// A restart between the notebook reply and the new session's first message.
async function restartWithoutSession(): Promise<void> {
  await app.close()
  const snap = sampleSnapshot()
  snap.agents[0] = { ...snap.agents[0], sessionId: null }
  await setup({ snap })
}

test("a restart that cut a handover off: the new session starts from the saved notebook, typed text waits and goes after, once", async () => {
  expect((await handover()).statusCode).toBe(202)
  await pushReply(events, "w1:p1", NOTEBOOK, "s-1")
  await restartWithoutSession()

  // Claimed at start: a message typed now is held, not refused and not sent into a session without the notebook.
  const held = await send("Also check the docs.")
  expect([held.statusCode, held.json()]).toEqual([202, { held: true }])
  expect(sentTexts()).toEqual([])

  await poller.tick()
  expect(engine.fresh).toEqual([["w1:p1", null]])
  const [first, after] = sentTexts()
  expect(first.startsWith(TAKEOVER_LINE)).toBe(true)
  expect(first).toContain(NOTEBOOK)
  expect(after).toContain("Also check the docs.")
  expect(store.notes().filter((note) => note.shift === true)).toHaveLength(1)

  await poller.tick()
  expect(sentTexts()).toHaveLength(2)
  expect(engine.fresh).toHaveLength(1)

  // The shift line closes it: another restart claims nothing.
  await restartWithoutSession()
  await poller.tick()
  expect(sentTexts()).toEqual([])
  expect(engine.fresh).toEqual([])
})

test("a restart before the notebook came, or an owner's own New session, claims nothing", async () => {
  expect((await handover()).statusCode).toBe(202)
  await restartWithoutSession()
  await poller.tick()
  expect(sentTexts()).toEqual([])
  expect(engine.fresh).toEqual([])
  expect((await send("hello")).statusCode).toBe(200)
})

test("an agent with no session id takes the owner's New session and a message; neither is refused", async () => {
  await restartWithoutSession()
  const fresh = await app.inject({ method: "POST", url: "/api/agents/w1:p1/fresh", headers: json, payload: JSON.stringify({ expectName: "alpha" }) })
  expect(fresh.statusCode).toBe(204)
  expect(engine.fresh).toEqual([["w1:p1", null]])
  expect((await send("hello")).statusCode).toBe(200)
  expect(sentTexts()).toEqual(["hello"].map((text) => expect.stringContaining(text)))
})

test("start does not wait on a poll: a tick listener that hangs leaves onReady quick, and the cut-off handover is still claimed", async () => {
  expect((await handover()).statusCode).toBe(202)
  await pushReply(events, "w1:p1", NOTEBOOK, "s-1")
  await app.close()
  const snap = sampleSnapshot()
  snap.agents[0] = { ...snap.agents[0], sessionId: null }
  engine = fakeEngine(snap)
  // As at boot: no poll yet, and a listener that would wait for the MCP address, which comes only after start.
  poller = createPoller(engine, store)
  poller.onTick(() => new Promise<void>(() => undefined))
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, replies: { events }, notebooks, usage })
  const ready = await Promise.race([app.ready().then(() => "ready"), new Promise((resolve) => setTimeout(() => resolve("stuck"), 1000))])
  expect(ready).toBe("ready")
  // The poll loop starts once Got6 listens; its snapshot is there even while the listener hangs.
  void poller.tick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  const held = await send("Also check the docs.")
  expect([held.statusCode, held.json()]).toEqual([202, { held: true }])
})
