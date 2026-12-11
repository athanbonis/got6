import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import { createPermissionHost, type PrivateFiles } from "../../src/server/permissions/permissionHost.js"
import { type PermissionHost } from "../../src/server/engine/headless.js"
import { PERMISSION_MCP_ROUTE } from "../../src/server/permissions/permissionMcp.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine } from "./fakes.js"
import { pageHeaders, sessionHeaders, TEST_HOST } from "./session.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const NO_FILES: PrivateFiles = { write: () => undefined, remove: () => undefined, clear: () => undefined }

let dir: string
let app: FastifyInstance
let requests: PermissionRequests
let host: PermissionHost

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-permission-routes-"))
  const store = await openStore(dir)
  const engine = fakeEngine()
  const poller = createPoller(engine, store)
  await poller.tick()
  requests = createPermissionRequests()
  let token = 0
  const endpoint = createPermissionHost({ requests, dir, url: () => `http://${TEST_HOST}${PERMISSION_MCP_ROUTE}`, files: NO_FILES, newToken: () => `run-token-${++token}` })
  host = endpoint
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir), sessionKey: KEY, hookToken: "hook-token", webRoot: null, permissions: { endpoint, requests } })
})
afterEach(async () => {
  requests.cancelAll()
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

function mcp(payload: unknown, headers: Record<string, string> = { authorization: "Bearer run-token-1" }) {
  return app.inject({ method: "POST", url: PERMISSION_MCP_ROUTE, headers: { host: TEST_HOST, "content-type": "application/json", ...headers }, payload: JSON.stringify(payload) })
}

const CALL = { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "approve", arguments: { tool_name: "Bash", input: { command: "rm -rf build" } } } }

test("a run's tool call waits; the page sees it in the state and answers Allow once", async () => {
  host.open("p1", CLAUDE_HEADLESS.permissions ?? missingPermissions(), () => undefined)
  const pending = mcp(CALL)
  await waitFor(() => requests.pending().length === 1)
  const state = await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })
  const [ask] = state.json().permissions
  expect(ask).toMatchObject({ paneId: "p1", toolName: "Bash", description: "rm -rf build" })
  const answer = (decision: string) => app.inject({ method: "POST", url: `/api/permissions/${ask.id}`, headers: COOKIE, payload: { decision } })
  expect((await answer("allow")).json()).toEqual({ ok: true })
  expect((await answer("deny")).statusCode).toBe(404)
  const response = await pending
  expect(response.statusCode).toBe(200)
  expect(JSON.parse(response.json().result.content[0].text)).toEqual({ behavior: "allow" })
})

test("answering needs the session: no cookie, a foreign page or the run's token are refused", async () => {
  host.open("p1", CLAUDE_HEADLESS.permissions ?? missingPermissions(), () => undefined)
  const pending = mcp(CALL)
  await waitFor(() => requests.pending().length === 1)
  const url = `/api/permissions/${requests.pending()[0].id}`
  for (const headers of [pageHeaders(), { ...COOKIE, origin: "http://evil.example", "sec-fetch-site": "cross-site" }, { host: TEST_HOST, authorization: "Bearer run-token-1" }]) {
    expect((await app.inject({ method: "POST", url, headers, payload: { decision: "allow" } })).statusCode).toBe(403)
  }
  expect((await app.inject({ method: "POST", url, headers: COOKIE, payload: { decision: "maybe" } })).statusCode).toBe(400)
  expect((await app.inject({ method: "POST", url: "/api/permissions/not-an-id", headers: COOKIE, payload: { decision: "allow" } })).statusCode).toBe(400)
  expect((await app.inject({ method: "POST", url: `/api/permissions/${"0".repeat(32)}`, headers: COOKIE, payload: { decision: "allow" } })).statusCode).toBe(404)
  expect((await app.inject({ method: "POST", url, headers: COOKIE, payload: { decision: "deny" } })).statusCode).toBe(200)
  expect(JSON.parse((await pending).json().result.content[0].text)).toMatchObject({ behavior: "deny" })
})

test("Allow / Deny never takes the hook token or a run token, and refuses the lead's in-process calls", async () => {
  host.open("p1", CLAUDE_HEADLESS.permissions ?? missingPermissions(), () => undefined)
  const pending = mcp(CALL)
  await waitFor(() => requests.pending().length === 1)
  const url = `/api/permissions/${requests.pending()[0].id}`
  const attempts = [
    { ...pageHeaders(), "x-hook-token": "hook-token" },
    { ...pageHeaders(), authorization: "Bearer run-token-1" },
    { ...pageHeaders(), "x-hook-token": "hook-token", authorization: "Bearer run-token-1", cookie: "hc_key=hook-token" },
    { ...COOKIE, "x-got6-lead": "1" },
  ]
  for (const headers of attempts) expect((await app.inject({ method: "POST", url, headers, payload: { decision: "allow" } })).statusCode).toBe(403)
  expect(requests.pending()).toHaveLength(1)
  expect((await app.inject({ method: "POST", url, headers: COOKIE, payload: { decision: "deny" } })).statusCode).toBe(200)
  await pending
})

test("the MCP endpoint takes only a live run's token, never from a browser, and only on 127.0.0.1", async () => {
  expect((await mcp(CALL)).statusCode).toBe(403)
  host.open("p1", CLAUDE_HEADLESS.permissions ?? missingPermissions(), () => undefined)
  expect((await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, {})).statusCode).toBe(403)
  expect((await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: "Bearer wrong" })).statusCode).toBe(403)
  expect((await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: "Bearer run-token-1", origin: `http://${TEST_HOST}` })).statusCode).toBe(403)
  expect((await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: "Bearer run-token-1", host: "evil.example" })).statusCode).toBe(403)
  expect((await mcp({ jsonrpc: "2.0", id: 1, method: "ping" })).json()).toEqual({ jsonrpc: "2.0", id: 1, result: {} })
  expect((await mcp({ jsonrpc: "2.0", method: "notifications/initialized" })).statusCode).toBe(202)
  expect((await app.inject({ method: "GET", url: PERMISSION_MCP_ROUTE, headers: { host: TEST_HOST, authorization: "Bearer run-token-1" } })).statusCode).toBe(405)
})

test("with nothing waiting the state has an empty list", async () => {
  const state = await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })
  expect(state.json().permissions).toEqual([])
})

function missingPermissions(): never {
  throw new Error("claude has no permission tool")
}

async function waitFor(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(check()).toBe(true)
}
