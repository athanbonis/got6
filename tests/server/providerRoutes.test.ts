import { readFile, readdir } from "node:fs/promises"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { registerProviderRoutes, startProvider } from "../../src/server/settings/providerRoutes.js"
import { oldProviders } from "./oldProviders.js"
import { openProvidersStore } from "../../src/server/settings/providersStore.js"
import { removeTempDir, tempDir } from "./tempDir.js"

const KEY = "sk-test-0123456789abcdef"
const SNAPSHOT: EngineSnapshot = { spaces: [{ id: "w1", label: "Garden" }], agents: [{ paneId: "m1", tabId: "t1", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: null, cwd: "C:/x" }, { paneId: "m2", tabId: "t2", workspaceId: "w1", name: "other", agentType: "codex", status: "idle", sessionId: null, cwd: "C:/x" }] }

let dir: string
let app: FastifyInstance
let store: ReturnType<typeof openProvidersStore>
let clock = 1_000_000
let fetches = 0
let listUp = true
const LIST = JSON.stringify({ data: [{ id: "openai/gpt-5", name: "GPT-5", pricing: { prompt: "0.00000125", completion: "0.00001" } }] })

beforeEach(async () => {
  dir = await tempDir("got6-provider-routes-")
  app = Fastify()
  store = openProvidersStore({ dir: oldProviders(dir), env: () => ({ OR_KEY: KEY }) })
  registerProviderRoutes(app, { store, supports: (kind) => kind === "claude", kinds: ["claude"], withFreshSnapshot: (_reply, change) => change(SNAPSHOT), now: () => clock, fetch: async (url) => {
    fetches++
    if (!listUp) throw new Error("down")
    return { status: 200, body: new Response(url.endsWith("/user") ? JSON.stringify({ data: [] }) : LIST).body }
  } })
  await app.ready()
})
afterEach(async () => {
  await app.close()
  // A GET can start the first save of the list in the background; wait for it before removing the folder.
  await removeTempDir(dir, [store.settled()])
})

const call = (method: "GET" | "PUT", url: string, payload?: object, headers?: Record<string, string>) => app.inject({ method, url, payload, headers })

test("all off by default, with the beta and cost notes", async () => {
  const body = (await call("GET", "/api/providers")).json()
  expect(body.providers.map((p: { id: string; config: { enabled: boolean } }) => [p.id, p.config.enabled])).toEqual([["openrouter", false], ["bedrock", false], ["custom", false]])
  expect(body.providers[0]).toMatchObject({ label: "OpenRouter", keyPresent: true, type: "openrouter", keySet: false })
})

test("setting a provider up shows only the variable name and whether it has a value, never the key", async () => {
  expect((await call("PUT", "/api/providers/openrouter", { enabled: true, keyEnv: "OR_KEY" })).json()).toEqual({ keyCleared: false })
  const text = (await call("GET", "/api/providers")).body
  expect(text).toContain("OR_KEY")
  expect(text).toContain('"keyPresent":true')
  expect(text).not.toContain(KEY)
  await new Promise((resolve) => setTimeout(resolve, 50))
  for (const file of await readdir(dir)) expect(await readFile(path.join(dir, file), "utf8")).not.toContain(KEY)
})

test("a key pasted where a name goes is refused and never echoed or saved", async () => {
  const bad = await call("PUT", "/api/providers/openrouter", { keyEnv: KEY })
  expect(bad.statusCode).toBe(400)
  expect(bad.body).not.toContain(KEY)
  expect((await call("PUT", "/api/providers/custom", { baseUrl: "http://gw.example.com" })).statusCode).toBe(400)
  expect((await call("PUT", "/api/providers/nope", { enabled: true })).statusCode).toBe(404)
  await new Promise((resolve) => setTimeout(resolve, 50))
  for (const file of await readdir(dir)) expect(await readFile(path.join(dir, file), "utf8")).not.toContain(KEY)
})

test("space and agent choices need the provider on, a claude agent, and an agent that has not started", async () => {
  expect((await call("PUT", "/api/spaces/w1/provider", { provider: "openrouter" })).statusCode).toBe(409)
  await call("PUT", "/api/providers/openrouter", { enabled: true, keyEnv: "OR_KEY" })
  expect((await call("PUT", "/api/spaces/w1/provider", { provider: "openrouter" })).statusCode).toBe(204)
  expect((await call("GET", "/api/spaces/w1/provider")).json()).toEqual({ provider: "openrouter" })
  expect((await call("PUT", "/api/spaces/w9/provider", { provider: "openrouter" })).statusCode).toBe(404)
  expect((await call("PUT", "/api/agents/m1/provider", { provider: "openrouter" })).statusCode).toBe(204)
  expect((await call("PUT", "/api/agents/m2/provider", { provider: "openrouter" })).statusCode).toBe(409)
  expect((await call("PUT", "/api/spaces/w1/provider", { provider: "No Way!" })).statusCode).toBe(400)
  expect((await call("PUT", "/api/spaces/w1/provider", { provider: null })).statusCode).toBe(204)
})

test("the lead cannot change any of it", async () => {
  const headers = { [LEAD_HEADER]: "1" }
  expect((await call("PUT", "/api/providers/openrouter", { enabled: true }, headers)).statusCode).toBe(403)
  expect((await call("PUT", "/api/spaces/w1/provider", { provider: null }, headers)).statusCode).toBe(403)
  expect((await call("PUT", "/api/agents/m1/provider", { provider: null }, headers)).statusCode).toBe(403)
})

test("OpenRouter's live list: kept an hour, a failed read keeps the last good one, the lead cannot ask", async () => {
  clock = 1_000_000
  fetches = 0
  listUp = true
  await call("PUT", "/api/providers/openrouter", { enabled: true, keyEnv: "OR_KEY" })
  const first = (await call("GET", "/api/providers/openrouter/models")).json()
  expect(first).toEqual({ models: [{ id: "openai/gpt-5", name: "GPT-5", inM: 1.25, outM: 10, usable: true }], checkedAt: 1_000_000 })
  const asked = fetches
  clock += 30 * 60_000
  expect((await call("GET", "/api/providers/openrouter/models")).json().checkedAt).toBe(1_000_000)
  expect(fetches).toBe(asked)
  clock += 60 * 60_000
  listUp = false
  expect((await call("GET", "/api/providers/openrouter/models")).json().checkedAt).toBe(1_000_000)
  expect((await call("GET", "/api/providers/custom/models")).statusCode).toBe(502)
  expect((await call("GET", "/api/providers/openrouter/models", undefined, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
})
