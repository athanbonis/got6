import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { registerAccountRoutes } from "../../src/server/usage/accountRoutes.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"

const SNAPSHOT: EngineSnapshot = { spaces: [{ id: "w1", label: "Garden" }], agents: [{ paneId: "m1", tabId: "t1", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: null, cwd: "C:/x" }] }

let dir: string
let app: FastifyInstance
let on: boolean

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-account-routes-"))
  on = true
  app = Fastify()
  registerAccountRoutes(app, { store: openAccountsStore({ dir, enabled: () => on }), kinds: () => ["claude"], withFreshSnapshot: (_reply, change) => change(SNAPSHOT) })
  await app.ready()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, headers?: Record<string, string>) => app.inject({ method, url, payload, headers })

test("off: the list is empty and every change is refused", async () => {
  on = false
  expect((await call("GET", "/api/accounts")).json()).toEqual({ enabled: false, kinds: [] })
  expect((await call("POST", "/api/accounts/claude", { label: "Work" })).statusCode).toBe(409)
})

test("add, list, remove, then delete login data only with a confirm", async () => {
  const added = await call("POST", "/api/accounts/claude", { label: "Work" })
  expect(added.statusCode).toBe(201)
  const id = added.json().id as string
  expect((await call("GET", "/api/accounts")).json().kinds[0]).toMatchObject({ kind: "claude", accounts: [{ id, label: "Work" }], kept: [] })
  expect((await call("POST", `/api/accounts/claude/${id}/delete-login-data`, { confirm: true })).statusCode).toBe(404)
  expect((await call("DELETE", `/api/accounts/claude/${id}`)).statusCode).toBe(204)
  expect((await call("GET", "/api/accounts")).json().kinds[0]).toMatchObject({ accounts: [], kept: [{ id }] })
  expect((await call("POST", `/api/accounts/claude/${id}/delete-login-data`, {})).json()).toEqual({ error: "confirm_needed" })
  expect((await call("POST", `/api/accounts/claude/${id}/delete-login-data`, { confirm: true })).statusCode).toBe(204)
  expect((await call("GET", "/api/accounts")).json().kinds[0]).toMatchObject({ accounts: [], kept: [] })
})

test("removing an account that agents use names them and needs a confirm", async () => {
  const id = (await call("POST", "/api/accounts/claude", { label: "Work" })).json().id as string
  await call("PUT", "/api/agents/m1/account", { accountId: id })
  const refused = await call("DELETE", `/api/accounts/claude/${id}`)
  expect(refused.statusCode).toBe(409)
  expect(refused.json()).toEqual({ error: "in_use", agents: ["fixer"] })
  expect((await call("GET", "/api/accounts")).json().kinds[0].accounts[0]).toMatchObject({ owner: "claude - Work", users: ["fixer"] })
  expect((await call("DELETE", `/api/accounts/claude/${id}`, { confirm: true })).statusCode).toBe(204)
})

test("bad labels, unknown kinds and the lead's calls are refused", async () => {
  expect((await call("POST", "/api/accounts/claude", { label: "" })).json()).toEqual({ error: "bad_label" })
  expect((await call("POST", "/api/accounts/other", { label: "A" })).statusCode).toBe(404)
  expect((await call("POST", "/api/accounts/claude", { label: "A" }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
})

test("a space's account and an agent's account are checked on the fresh snapshot; a started agent keeps its account", async () => {
  const id = (await call("POST", "/api/accounts/claude", { label: "Work" })).json().id as string
  expect((await call("PUT", "/api/spaces/w1/account", { kind: "claude", accountId: id })).statusCode).toBe(204)
  expect((await call("GET", "/api/spaces/w1/account")).json()).toEqual({ choices: { claude: id } })
  expect((await call("PUT", "/api/spaces/w9/account", { kind: "claude", accountId: id })).statusCode).toBe(404)
  expect((await call("PUT", "/api/spaces/w1/account", { kind: "claude", accountId: "abcdef" })).statusCode).toBe(404)
  expect((await call("PUT", "/api/agents/m1/account", { accountId: id })).statusCode).toBe(204)
  expect((await call("PUT", "/api/agents/m9/account", { accountId: id })).statusCode).toBe(404)
})
