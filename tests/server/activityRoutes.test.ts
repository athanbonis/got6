import { rm } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { openActivityLog, type ActivityLog } from "../../src/server/messages/activityLog.js"
import { buildApp } from "../../src/server/http/app.js"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import { createPermissionHost, type PrivateFiles } from "../../src/server/permissions/permissionHost.js"
import { PERMISSION_MCP_ROUTE } from "../../src/server/permissions/permissionMcp.js"
import { createPermissionRequests } from "../../src/server/permissions/permissions.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { fakeEngine } from "./fakes.js"
import { sessionHeaders, TEST_HOST } from "./session.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-0123456789abcdef"
const COOKIE = sessionHeaders(KEY)
const RUN_TOKEN = "run-token-0123456789abcdef0123"
const NO_FILES: PrivateFiles = { write: () => undefined, remove: () => undefined, clear: () => undefined }

let dir: string
let app: FastifyInstance
let store: Store
let log: ActivityLog
let turns: number

beforeEach(async () => {
  dir = await tempDir("got6-activity-routes-")
  store = await openStore(dir)
  const engine = fakeEngine()
  const poller = createPoller(engine, store)
  await poller.tick()
  const requests = createPermissionRequests()
  const host = createPermissionHost({ requests, dir, url: () => `http://${TEST_HOST}${PERMISSION_MCP_ROUTE}`, files: NO_FILES, newToken: () => RUN_TOKEN })
  host.open("pp-1", CLAUDE_HEADLESS.permissions ?? missing(), () => undefined)
  turns = 0
  log = openActivityLog({ dir, placeOf: async () => null, secrets: () => [KEY, ...host.tokens()], newId: () => `turn${++turns}` })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir), sessionKey: KEY, hookToken: "hook-token", webRoot: null, activity: log })
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

function missing(): never {
  throw new Error("no permissions")
}

async function reply(activity?: string) {
  return store.add({ kind: "reply", workspaceId: "w1", paneId: "pp-1", agentName: "fixer", agentType: "claude", text: "Done.", transcriptPath: "", ...(activity === undefined ? {} : { activity }) })
}

const get = (url: string, headers: Record<string, string> = COOKIE) => app.inject({ method: "GET", url, headers })

test("a reply's log comes page by page; Got6's own tokens never show", async () => {
  for (let n = 0; n < 120; n++) log.record("pp-1", "", { kind: "tool", toolUseId: `t${n}`, name: "Read", category: "read", input: `cat engine-runs/x.json -> ${RUN_TOKEN} ${KEY}`, helper: null })
  const turn = log.endTurn("pp-1", "")
  await log.idle()
  const message = await reply(turn)
  const first = await get(`/api/messages/${message.id}/activity`)
  expect(first.statusCode).toBe(200)
  const page = first.json()
  expect(page.entries).toHaveLength(100)
  expect(page.next).toBe(100)
  expect(first.body).not.toContain(RUN_TOKEN)
  expect(first.body).not.toContain(KEY)
  const second = (await get(`/api/messages/${message.id}/activity?from=100`)).json()
  expect(second.entries).toHaveLength(20)
  expect(second.next).toBeNull()
}, 20_000) // 120 file appends; slow on Windows under the full suite.

test("no log, an unknown message or a bad page is refused", async () => {
  const plain = await reply()
  expect((await get(`/api/messages/${plain.id}/activity`)).statusCode).toBe(404)
  expect((await get("/api/messages/nope/activity")).statusCode).toBe(404)
  const gone = await reply("turn-without-file")
  expect((await get(`/api/messages/${gone.id}/activity`)).statusCode).toBe(404)
  log.record("pp-1", "", { kind: "error", text: "x" })
  const turn = log.endTurn("pp-1", "")
  await log.idle()
  const message = await reply(turn)
  expect((await get(`/api/messages/${message.id}/activity?from=-1`)).statusCode).toBe(400)
  expect((await get(`/api/messages/${message.id}/activity?from=abc`)).statusCode).toBe(400)
})

test("behind the session gate", async () => {
  const message = await reply("turn1")
  expect((await get(`/api/messages/${message.id}/activity`, { host: TEST_HOST })).statusCode).toBe(403)
  expect((await get("/api/agents/pp-1/screen", { host: TEST_HOST })).statusCode).toBe(403)
})

test("an agent's screen: its prompts, steps and replies, page by page, tokens hidden", async () => {
  await store.add({ kind: "prompt", workspaceId: "w1", paneId: "pp-1", agentName: "fixer", agentType: "claude", text: "look", queued: false })
  log.record("pp-1", "", { kind: "tool", toolUseId: "t1", name: "Bash", category: "command", input: `echo ${KEY}`, helper: null })
  const turn = log.endTurn("pp-1", "")
  await log.idle()
  const message = await reply(turn)
  const latest = await get("/api/agents/pp-1/screen")
  expect(latest.statusCode).toBe(200)
  expect(latest.body).not.toContain(KEY)
  const page = latest.json()
  expect(page.items.map((item: { kind: string }) => item.kind)).toEqual(["prompt", "step", "reply"])
  expect((await get(`/api/agents/pp-1/screen?after=${page.end.log}.${page.end.messages}`)).json().items).toEqual([])
  expect((await get(`/api/agents/pp-1/screen?message=${message.id}`)).json().items.map((item: { kind: string }) => item.kind)).toEqual(["step", "reply"])
  expect((await get("/api/agents/pp-1/screen?after=x")).statusCode).toBe(400)
  expect((await get("/api/agents/pp-1/screen?after=1.1&before=1.1")).statusCode).toBe(400)
  expect((await get("/api/agents/a.b/screen")).statusCode).toBe(404)
  expect((await get("/api/agents/pp-none/screen")).json().items).toEqual([])
})

test("the token readout: fresh tokens per agent today, cache reads apart; empty without usage", async () => {
  expect((await get("/api/token-readout")).json().today).toEqual({ total: 0, lead: null, agents: [], cacheReads: 0 })
  log.record("pp-1", "", { kind: "usage", ok: true, costUsd: null, inputTokens: 10, outputTokens: 5, durationMs: null, cacheReadTokens: 900 })
  await log.idle()
  const res = await get("/api/token-readout")
  expect(res.statusCode).toBe(200)
  const today = res.json().today
  expect(today.total).toBe(15)
  expect(today.cacheReads).toBe(900)
  expect(today.agents).toHaveLength(1)
  // 900 of 910 input tokens came from the cache.
  expect(today.agents[0].cachePercent).toBe(98)
  // Dollars are an estimate and need a known model: the fake engine reports none, so no dollars and no PR figure, not a made-up one.
  expect(res.json().cost).toMatchObject({ label: "estimate", leadTurn: null, today: { usd: null, partial: true }, perMergedPr: null })
  expect((await get("/api/token-readout", {})).statusCode).not.toBe(200)
  // The same tokens again, per space: this agent is in the fake engine's w1, so it is one group of 15.
  const spaces = res.json().spaces
  expect(spaces.today).toHaveLength(1)
  expect(spaces.today[0]).toMatchObject({ tokens: 15, agents: [{ paneId: "pp-1" }] })
  expect(spaces.today[0].buckets).toHaveLength(24)
  expect(spaces.week[0].buckets).toHaveLength(7)
})

test("the low-resources line is text or null, and needs the session", async () => {
  const res = await get("/api/low-resources")
  expect(res.statusCode).toBe(200)
  const { line } = res.json()
  expect(line === null || typeof line === "string").toBe(true)
  expect((await get("/api/low-resources", {})).statusCode).not.toBe(200)
})

test("a reply's measured usage is its usage steps added up; nothing measured is 404", async () => {
  log.record("pp-1", "", { kind: "usage", ok: true, costUsd: null, inputTokens: 100, outputTokens: 40, durationMs: null, cacheReadTokens: 800, cacheWriteTokens: 100 })
  const measured = await reply(log.endTurn("pp-1", ""))
  const ok = await get(`/api/messages/${measured.id}/usage`)
  expect(ok.statusCode).toBe(200)
  expect(ok.json()).toEqual({ input: 100, output: 40, cacheRead: 800, cacheWrite: 100, hitPercent: 80, costUsd: null })
  log.record("pp-1", "", { kind: "tool", toolUseId: null, name: "Read", category: "read", input: "x", helper: null })
  const bare = await reply(log.endTurn("pp-1", ""))
  expect((await get(`/api/messages/${bare.id}/usage`)).statusCode).toBe(404)
  expect((await get(`/api/messages/${(await reply()).id}/usage`)).statusCode).toBe(404)
  expect((await get(`/api/messages/${measured.id}/usage`, {})).statusCode).not.toBe(200)
})
