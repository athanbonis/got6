import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createStandupLimiter, STANDUP_REPEAT_MS } from "../../src/server/lead/standup.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { isMessage } from "../../src/shared/guards.js"
import { STANDUP_PROMPT } from "../../src/shared/types.js"
import { pageHeaders, sessionHeaders, TEST_HOST } from "./session.js"
import { fakeEngine, pushReply, withStatus, type FakeEngine } from "./fakes.js"
import { createMemoryEngineEvents, type EngineEvents } from "../../src/server/engine/engineEvents.js"
import { createSubagentTracker, type SubagentTracker } from "../../src/server/engine/subagents.js"

const KEY = "session-key-123"
const TOKEN = "hook-token-456"
const COOKIE = sessionHeaders(KEY)
const HOOK = { "x-hook-token": TOKEN }

type SnapshotAgent = EngineSnapshot["agents"][number]

function agent(paneId: string, name: string, status: SnapshotAgent["status"], agentType = "claude", workspaceId = "w1"): SnapshotAgent {
  return { paneId, tabId: `${paneId}-tab`, workspaceId, name, agentType, status, sessionId: `s-${name}`, cwd: "C:/work/demo" }
}

function standupSnapshot(): EngineSnapshot {
  return {
    spaces: [
      { id: "w1", label: "alpha" },
      { id: "w 2", label: "other" },
    ],
    agents: [
      agent("w1:p1", "api-refactor", "idle"),
      agent("w1:p2", "search-index", "working"),
      agent("w1:p3", "gamma", "idle", "gemini"),
      agent("w1:p4", "release-notes", "blocked"),
      agent("w1:p5", "docs", "done"),
      agent("w2:p1", "elsewhere", "idle", "claude", "w 2"),
    ],
  }
}

let dir: string
let store: Store
let engine: FakeEngine
let app: FastifyInstance
let time: number
let events: EngineEvents
let subagents: SubagentTracker

async function setup(snap: EngineSnapshot = standupSnapshot()): Promise<void> {
  engine = fakeEngine(snap)
  events = createMemoryEngineEvents()
  subagents = createSubagentTracker()
  const poller = createPoller(engine, store)
  await poller.tick()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({
    engine,
    store,
    poller,
    spaceHomes: await openSpaceHomes(dir),
    profile,
    sessionKey: KEY,
    hookToken: TOKEN,
    webRoot: null,
    standups: createStandupLimiter(() => time),
    replies: { events },
    subagents,
  })
}

beforeEach(async () => {
  time = 1_000_000
  dir = await mkdtemp(path.join(os.tmpdir(), "standup-route-"))
  store = await openStore(dir)
  await setup()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

function standup(workspaceId: string, payload: unknown = {}, headers: Record<string, string> = COOKIE) {
  return app.inject({ method: "POST", url: `/api/spaces/${encodeURIComponent(workspaceId)}/standup`, headers: { ...headers, "content-type": "application/json" }, payload: JSON.stringify(payload) })
}

function promptedPanes(): string[] {
  return engine.prompts.map(([paneId]) => paneId)
}

test("needs the session cookie and a local Host", async () => {
  expect((await standup("w1", {}, {})).statusCode).toBe(403)
  expect((await standup("w1", {}, pageHeaders())).statusCode).toBe(403)
  expect((await standup("w1", {}, sessionHeaders("nope"))).statusCode).toBe(403)
  expect((await standup("w1", {}, HOOK)).statusCode).toBe(403)
  const foreign = await app.inject({ method: "POST", url: "/api/spaces/w1/standup", headers: { ...COOKIE, host: "evil.example" }, payload: {} })
  expect(foreign.statusCode).toBe(403)
  expect(engine.prompts).toEqual([])
})

test("a body-less POST from another local port types nothing", async () => {
  const cookie = { host: TEST_HOST, cookie: `hc_key=${KEY}` }
  const otherPort = { ...cookie, origin: "http://127.0.0.1:8000", "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" }
  expect((await app.inject({ method: "POST", url: "/api/spaces/w1/standup", headers: otherPort })).statusCode).toBe(403)
  const noFetchMetadata = { ...cookie, origin: "http://127.0.0.1:8000" }
  expect((await app.inject({ method: "POST", url: "/api/spaces/w1/standup", headers: noFetchMetadata })).statusCode).toBe(403)
  expect(engine.prompts).toEqual([])
  expect(store.all()).toEqual([])
})

test("a body-less POST from the page asks the standard question", async () => {
  const res = await app.inject({ method: "POST", url: "/api/spaces/w1/standup", headers: COOKIE })
  expect(res.statusCode).toBe(200)
  expect(promptedPanes()).toEqual(["w1:p1", "w1:p5"])
})

test("asks every idle agent of a supported type in the space, in snapshot order, and says why the rest were skipped", async () => {
  const res = await standup("w1")
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({
    asked: ["api-refactor", "docs"],
    skipped: [
      { name: "search-index", reason: "busy" },
      { name: "gamma", reason: "unsupported" },
      { name: "release-notes", reason: "blocked" },
    ],
  })
  expect(promptedPanes()).toEqual(["w1:p1", "w1:p5"])
  expect(engine.prompts.every(([, text]) => text.startsWith(STANDUP_PROMPT))).toBe(true)
})

test("each ask is stored as a normal prompt marked standup, so replies thread as usual", async () => {
  await standup("w1", { text: "anything blocking you?" })
  const prompts = store.all()
  expect(prompts.map((message) => [message.kind, message.paneId])).toEqual([
    ["prompt", "w1:p1"],
    ["prompt", "w1:p5"],
  ])
  expect(prompts.every((message) => message.kind === "prompt" && message.text === "anything blocking you?" && message.standup === true)).toBe(true)
  expect(store.isManaged("w1:p1")).toBe(true)
  await pushReply(events, "w1:p1", "All good, nothing blocking.", "s-api-refactor")
  const stored = store.all().at(-1)
  expect(stored?.kind === "reply" ? stored.replyTo : null).toBe(prompts[0].id)
})

test("the question gets the same instruction handling as a normal message", async () => {
  await standup("w1", { text: "anything blocking you?" })
  const [, text] = engine.prompts[0]
  expect(text.startsWith("anything blocking you?\n\n")).toBe(true)
})

test("old prompt lines without the standup field stay valid", () => {
  expect(isMessage({ id: "m1", workspaceId: "w1", paneId: "w1:p1", agentName: "a", agentType: "claude", at: "2026-01-01T00:00:00.000Z", kind: "prompt", text: "hi", queued: false })).toBe(true)
  expect(isMessage({ id: "m1", workspaceId: "w1", paneId: "w1:p1", agentName: "a", agentType: "claude", at: "2026-01-01T00:00:00.000Z", kind: "prompt", text: "hi", queued: false, standup: "yes" })).toBe(false)
})

test("unknown space is 404; a bad body is 400; a the engine failure is 502; nothing is typed", async () => {
  expect((await standup("w9")).statusCode).toBe(404)
  for (const payload of [{ text: "" }, { text: "   " }, { text: 5 }, { text: "x".repeat(20_001) }, []]) {
    const res = await standup("w1", payload)
    expect([res.statusCode, res.json()]).toEqual([400, { error: "invalid_body" }])
  }
  engine.snap = null
  expect((await standup("w1")).statusCode).toBe(502)
  expect(engine.prompts).toEqual([])
})

test("the space id in the path is decoded, so only that space's agents are asked", async () => {
  const res = await standup("w 2")
  expect(res.json()).toEqual({ asked: ["elsewhere"], skipped: [] })
  expect(promptedPanes()).toEqual(["w2:p1"])
})

test("idle means no running helpers", async () => {
  subagents.started("w1:p1", "s-api-refactor", "a-1", "Explore", Date.now())
  const res = await standup("w1")
  expect(res.json().skipped).toContainEqual({ name: "api-refactor", reason: "busy" })
  expect(promptedPanes()).toEqual(["w1:p5"])
})

test("idle means nothing being written to or from the pane", async () => {
  let release = (): void => undefined
  engine.promptGate = new Promise((resolve) => {
    release = resolve
  })
  const sending = app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p1", text: "please look at the logs" } })
  await new Promise((resolve) => setTimeout(resolve, 10))
  const asking = standup("w1")
  await new Promise((resolve) => setTimeout(resolve, 10))
  release()
  await sending
  const res = await asking
  expect(res.json().asked).toEqual(["docs"])
  expect(res.json().skipped).toContainEqual({ name: "api-refactor", reason: "busy" })
})

test("a failure for one agent does not stop the rest", async () => {
  const prompt = engine.prompt
  engine.prompt = async (paneId, text) => {
    if (paneId !== "w1:p1") return prompt(paneId, text)
    return { ok: false, error: "not_found", detail: "gone" }
  }
  const res = await standup("w1")
  expect(res.statusCode).toBe(200)
  expect(res.json().asked).toEqual(["docs"])
  expect(res.json().skipped).toContainEqual({ name: "api-refactor", reason: "failed" })
  expect(store.all().map((message) => message.paneId)).toEqual(["w1:p5"])
})

test("a plain the engine failure may have typed the text: unconfirmed, and the repeat block is set", async () => {
  engine.snap = withStatus(standupSnapshot(), "w1:p5", "working")
  engine.promptResult = { ok: false, error: "failed", detail: "timed out" }
  const res = await standup("w1")
  expect(res.json()).toMatchObject({ asked: [], skipped: expect.arrayContaining([{ name: "api-refactor", reason: "unconfirmed" }]) })
  engine.promptResult = { ok: true }
  setIdle()
  expect((await standup("w1")).json()).toEqual({ error: "too_soon" })
  expect(promptedPanes()).toEqual(["w1:p1"])
})

test("a store failure after the engine took the text is unconfirmed and blocks a repeat", async () => {
  engine.snap = withStatus(standupSnapshot(), "w1:p5", "working")
  store.add = async () => {
    throw new Error("disk full")
  }
  const res = await standup("w1")
  expect(res.json().skipped).toContainEqual({ name: "api-refactor", reason: "unconfirmed" })
  setIdle()
  expect((await standup("w1")).statusCode).toBe(409)
  expect(promptedPanes()).toEqual(["w1:p1"])
})

test("definite refusals do not block a retry", async () => {
  engine.promptResult = { ok: false, error: "not_found", detail: "gone" }
  expect((await standup("w1")).json().asked).toEqual([])
  engine.promptResult = { ok: true }
  expect((await standup("w1")).json().asked).toEqual(["api-refactor", "docs"])
})

test("each agent is re-read right before its own send", async () => {
  let release = (): void => undefined
  engine.promptGate = new Promise((resolve) => {
    release = resolve
  })
  const asking = standup("w1")
  await new Promise((resolve) => setTimeout(resolve, 10))
  engine.snap = withStatus(standupSnapshot(), "w1:p5", "working")
  release()
  const res = await asking
  expect(res.json().asked).toEqual(["api-refactor"])
  expect(res.json().skipped).toContainEqual({ name: "docs", reason: "busy" })
})

test("an agent that got any prompt since the standup started is skipped as busy", async () => {
  let release = (): void => undefined
  engine.promptGate = new Promise((resolve) => {
    release = resolve
  })
  const asking = standup("w1")
  await new Promise((resolve) => setTimeout(resolve, 10))
  await store.add({ kind: "prompt", workspaceId: "w1", paneId: "w1:p5", agentName: "docs", agentType: "claude", text: "fix the docs build", queued: false })
  release()
  const res = await asking
  expect(res.json().skipped).toContainEqual({ name: "docs", reason: "busy" })
  expect(promptedPanes()).toEqual(["w1:p1"])
})

test("a question that could start a special input mode is refused and nothing is typed", async () => {
  for (const text of ["/compact", "  /model opus", "/clear please", "!npm test", "#remember this", "\u200B/compact", "\u2060!ls", "\uFEFF #x"]) {
    const res = await standup("w1", { text })
    expect([res.statusCode, res.json()]).toEqual([400, { error: "bad_text" }])
  }
  expect(engine.prompts).toEqual([])
})

test("after one failed fresh read the rest are failed without reading the engine again", async () => {
  const snapshot = engine.snapshot
  let calls = 0
  engine.snapshot = async () => {
    calls++
    return calls === 1 ? snapshot() : null
  }
  const res = await standup("w1")
  expect(res.json()).toEqual({
    asked: [],
    skipped: [
      { name: "api-refactor", reason: "failed" },
      { name: "search-index", reason: "failed" },
      { name: "gamma", reason: "unsupported" },
      { name: "release-notes", reason: "failed" },
      { name: "docs", reason: "failed" },
    ],
  })
  expect(calls).toBe(2)
  expect(engine.prompts).toEqual([])
})

test("asks at most twelve agents; the rest are skipped as limit", async () => {
  const many: EngineSnapshot = { spaces: [{ id: "w1", label: "alpha" }], agents: Array.from({ length: 14 }, (_, i) => agent(`w1:p${i}`, `agent-${i}`, "idle")) }
  await app.close()
  await setup(many)
  const res = await standup("w1")
  expect(res.json().asked).toHaveLength(12)
  expect(res.json().skipped).toEqual([
    { name: "agent-12", reason: "limit" },
    { name: "agent-13", reason: "limit" },
  ])
})

test("a refusal because the agent is blocked counts as blocked", async () => {
  engine.promptResult = { ok: false, error: "agent_blocked", detail: "blocked" }
  const res = await standup("w1")
  expect(res.json().asked).toEqual([])
  expect(res.json().skipped).toContainEqual({ name: "docs", reason: "blocked" })
})

test("a second standup in the same space within a minute is too_soon; other spaces and later standups go ahead", async () => {
  expect((await standup("w1")).statusCode).toBe(200)
  setIdle()
  const again = await standup("w1", { text: "and now?" })
  expect([again.statusCode, again.json()]).toEqual([409, { error: "too_soon" }])
  expect((await standup("w 2")).statusCode).toBe(200)
  time += STANDUP_REPEAT_MS
  expect((await standup("w1")).statusCode).toBe(200)
  expect(promptedPanes()).toEqual(["w1:p1", "w1:p5", "w2:p1", "w1:p1", "w1:p5"])
})

test("a standup that asked nobody does not block the next one", async () => {
  engine.snap = withStatus(withStatus(standupSnapshot(), "w1:p1", "working"), "w1:p5", "working")
  expect((await standup("w1")).json().asked).toEqual([])
  engine.snap = standupSnapshot()
  expect((await standup("w1")).json().asked).toEqual(["api-refactor", "docs"])
})

test("only one standup or the engine change at a time", async () => {
  let release = (): void => undefined
  engine.promptGate = new Promise((resolve) => {
    release = resolve
  })
  const first = standup("w1")
  await new Promise((resolve) => setTimeout(resolve, 10))
  const second = await standup("w 2")
  expect([second.statusCode, second.json()]).toEqual([409, { error: "busy", reason: "standup" }])
  const space = await app.inject({ method: "POST", url: "/api/spaces", headers: COOKIE, payload: { name: "new", cwd: "C:/work" } })
  expect([space.statusCode, space.json()]).toEqual([409, { error: "busy", reason: "standup" }])
  const model = await app.inject({ method: "PUT", url: "/api/agents/w1%3Ap5/model", headers: COOKIE, payload: { model: "sonnet", expectName: "docs" } })
  expect([model.statusCode, model.json()]).toEqual([409, { error: "busy", reason: "standup" }])
  release()
  expect((await first).statusCode).toBe(200)
})

// Moves the clock past the standup limiter's window.
function setIdle(): void {
  time += 10_001
}
