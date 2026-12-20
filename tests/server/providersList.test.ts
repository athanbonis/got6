import { readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { redactSecrets } from "../../src/server/core/redactText.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { PROBE_MAX_BYTES, type ProbeFetch } from "../../src/server/settings/providerProbe.js"
import { registerProviderRoutes } from "../../src/server/settings/providerRoutes.js"
import { openProvidersStore, type ProvidersStore } from "../../src/server/settings/providersStore.js"
import { oldProviders } from "./oldProviders.js"
import { removeTempDir, tempDir } from "./tempDir.js"

// The list of named entries: moving from the three fixed ones, several of a type, pasted keys, the Test button.

const KEY = "sk-leak-canary-7f3a9c0d1e2b"
const KEY2 = "sk-second-canary-4d5e6f708192"
const SPACE = { id: "w1", label: "Garden" }
const agent = { paneId: "m1", name: "fixer" }
const run = (patch: Partial<Parameters<ProvidersStore["startFor"]>[0]> = {}) => ({ kind: "claude", agent, space: SPACE, lead: false, fresh: true, ...patch })
const SNAPSHOT: EngineSnapshot = { spaces: [{ id: "w1", label: "Garden" }], agents: [{ paneId: "m1", tabId: "t1", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: null, cwd: "C:/x" }] }

let dir: string
let env: Record<string, string | undefined>
let opened: ReturnType<typeof openProvidersStore>[] = []
const open = (over: Partial<Parameters<typeof openProvidersStore>[0]> = {}) => {
  const store = openProvidersStore({ dir, env: () => env, ...over })
  opened.push(store)
  return store
}
const idOf = (store: ProvidersStore, label: string): string => store.view().find((one) => one.label === label)?.id ?? "missing"
const files = async (): Promise<Record<string, string>> => {
  const out: Record<string, string> = {}
  for (const name of await readdir(dir)) out[name] = await readFile(path.join(dir, name), "utf8").catch(() => "")
  return out
}

beforeEach(async () => {
  dir = await tempDir("got6-providers-list-")
  env = {}
  // An empty list, as after the owner removed everything (a folder with no file gets the two first entries).
  await writeFile(path.join(dir, "providers.json"), JSON.stringify({ providers: [], retired: [], spaces: [], agents: [] }))
})
afterEach(async () => {
  const waiting = opened.map((store) => store.settled())
  opened = []
  await removeTempDir(dir, waiting)
})

test("migration: the old three keep their ids, types and settings; an empty unpinned one is dropped and its id kept out of reuse", async () => {
  await writeFile(path.join(dir, "providers.json"), JSON.stringify({ providers: { openrouter: { enabled: true, keyEnv: "OR_KEY" }, custom: { enabled: true, keyEnv: "GW", baseUrl: "https://gw.example.com", model: "m" } }, spaces: [], agents: [] }))
  const store = open()
  expect(store.view().map((one) => [one.id, one.type, one.label, one.config.enabled])).toEqual([["openrouter", "openrouter", "OpenRouter", true], ["custom", "anthropic-compatible", "Your own API", true]])
  expect(store.view().some((one) => one.id === "bedrock")).toBe(false)
  await store.settled()
  const saved = JSON.parse((await files())["providers.json"] ?? "{}")
  expect(saved.retired).toContain("bedrock")
  expect(Object.keys(await files()).some((name) => name.startsWith("providers.json.before-list-"))).toBe(true)
  const made = await store.create({ type: "bedrock", region: "us-east-1" })
  expect(made?.id).not.toBe("bedrock")
})

test("migration: pins to an old id keep working, also for an entry that was empty", async () => {
  await writeFile(path.join(dir, "providers.json"), JSON.stringify({ providers: { openrouter: { enabled: true, keyEnv: "OR_KEY" }, bedrock: {}, custom: {} }, spaces: [{ ...SPACE, provider: "openrouter" }], agents: [{ ...agent, provider: "bedrock", started: true }] }))
  env = { OR_KEY: KEY }
  const store = open()
  expect(store.view().map((one) => one.id)).toEqual(["openrouter", "bedrock", "custom"])
  expect(store.spaceChoice(SPACE)).toBe("openrouter")
  expect(store.startFor(run({ agent: { paneId: "m2", name: "other" } }))).toMatchObject({ ok: true, label: "OpenRouter", secret: KEY })
  expect(store.startFor(run({ fresh: false }))).toMatchObject({ ok: false })
  expect(store.view().find((one) => one.id === "bedrock")?.usedBy).toEqual({ spaces: 0, agents: 1, lead: false })
})

test("migration: the lead's choice keeps an empty old entry, and a file read again is unchanged", async () => {
  await writeFile(path.join(dir, "providers.json"), JSON.stringify({ providers: {}, spaces: [], agents: [] }))
  const first = open({ leadChoice: () => ({ kind: "claude", provider: "openrouter", model: null }) })
  expect(first.view().map((one) => one.id)).toEqual(["openrouter", "custom"])
  await first.settled()
  const text = (await files())["providers.json"]
  const again = open()
  expect(again.view().map((one) => ({ ...one, usedBy: null }))).toEqual(first.view().map((one) => ({ ...one, usedBy: null })))
  await again.settled()
  expect((await files())["providers.json"]).toBe(text)
})

test("a file that cannot be read is kept as a copy, and the store starts empty", async () => {
  await writeFile(path.join(dir, "providers.json"), "{ not json")
  const store = open()
  expect(store.view()).toEqual([])
  expect(Object.keys(await files()).some((name) => name.startsWith("providers.json.broken-"))).toBe(true)
})

test("several entries of one type, each with its own key, and two of one name are told apart", async () => {
  const store = open()
  const a = await store.create({ type: "openrouter", label: "Work", key: KEY })
  const b = await store.create({ type: "openrouter", label: "Work", key: KEY2 })
  expect(a?.id).not.toBe(b?.id)
  expect(store.view().map((one) => one.shown)).toEqual(["Work", "Work (2)"])
  await store.setSpace(SPACE, b?.id ?? "")
  expect(store.startFor(run())).toMatchObject({ ok: true, label: "Work (2)", secret: KEY2, env: { ANTHROPIC_AUTH_TOKEN: KEY2 } })
  await store.setAgent({ paneId: "m3", name: "third" }, a?.id ?? "")
  expect(store.startFor(run({ agent: { paneId: "m3", name: "third" } }))).toMatchObject({ ok: true, secret: KEY })
})

test("a pin to an entry that is off or removed refuses and never falls back", async () => {
  const store = open()
  const made = await store.create({ type: "openrouter", key: KEY })
  const id = made?.id ?? ""
  await store.setSpace(SPACE, id)
  expect(store.startFor(run())).toMatchObject({ ok: true })
  await store.setConfig(id, { enabled: false })
  expect(store.startFor(run({ fresh: false }))).toMatchObject({ ok: false })
  await store.setConfig(id, { enabled: true })
  expect(await store.remove(id)).toBe(true)
  const gone = store.startFor(run({ fresh: false }))
  expect(gone).toMatchObject({ ok: false })
  expect(store.startedLabel(agent)).toBe("API (removed)")
  expect(JSON.stringify(gone)).not.toContain(KEY)
})

test("a pasted key: seen only as set and its ending; it wins over a variable; removed with the entry", async () => {
  env = { OR_KEY: "from-the-environment-0000" }
  const store = open()
  const id = (await store.create({ type: "openrouter", keyEnv: "OR_KEY" }))?.id ?? ""
  expect(store.view()[0]).toMatchObject({ keySet: false, keyEnding: null, keyPresent: true })
  expect(await store.setKey(id, KEY)).toBe(true)
  expect(store.view()[0]).toMatchObject({ keySet: true, keyEnding: KEY.slice(-4) })
  expect(store.startFor(run({ lead: false, fresh: true }))).toBeNull()
  await store.setSpace(SPACE, id)
  expect(store.startFor(run())).toMatchObject({ secret: KEY })
  expect(await store.setKey(id, "a b")).toBe(false)
  expect(await store.clearKey(id)).toBe(true)
  expect(store.view()[0]?.keySet).toBe(false)
  await store.setKey(id, KEY)
  await store.remove(id)
  expect((await files())["provider-secrets.json"]).not.toContain(KEY)
})

test("a short key is kept but its ending is not shown", async () => {
  const store = open()
  const id = (await store.create({ type: "openrouter" }))?.id ?? ""
  await store.setKey(id, "short-key-1")
  expect(store.view()[0]).toMatchObject({ keySet: true, keyEnding: null })
})

test("a key does not follow its entry to another address", async () => {
  const store = open()
  const id = (await store.create({ type: "anthropic-compatible", baseUrl: "https://gw.example.com", key: KEY, model: "m" }))?.id ?? ""
  expect(await store.setConfig(id, { model: "m2" })).toEqual({ keyCleared: false })
  expect(store.view()[0]?.keySet).toBe(true)
  expect(await store.setConfig(id, { baseUrl: "https://other.example.com" })).toEqual({ keyCleared: true })
  expect(store.view()[0]?.keySet).toBe(false)
  expect((await files())["provider-secrets.json"]).not.toContain(KEY)
})

test("one save takes the fields and a pasted key: the key is bound to the new address, a bad key saves nothing", async () => {
  const store = open()
  const id = (await store.create({ type: "anthropic-compatible", baseUrl: "https://gw.example.com", key: KEY, model: "m" }))?.id ?? ""
  expect(await store.setConfig(id, { baseUrl: "https://other.example.com", key: KEY2 })).toEqual({ keyCleared: false })
  expect(store.view()[0]).toMatchObject({ keySet: true, keyEnding: KEY2.slice(-4), config: { baseUrl: "https://other.example.com" } })
  await store.settled()
  expect((await files())["provider-secrets.json"]).not.toContain(KEY)
  expect(await store.setConfig(id, { model: "m2", key: "a b" })).toBeNull()
  expect(store.view()[0]).toMatchObject({ keyEnding: KEY2.slice(-4), config: { model: "m" } })
  expect(await store.setConfig(id, { key: KEY })).toEqual({ keyCleared: false })
  expect(store.view()[0]?.keyEnding).toBe(KEY.slice(-4))
})

// Windows ignores chmod on a folder, so a write cannot be made to fail this way there.
test.skipIf(process.platform === "win32")("a save whose key cannot be written changes nothing: the key goes first", async () => {
  const store = open()
  const id = (await store.create({ type: "anthropic-compatible", baseUrl: "https://gw.example.com", key: KEY }))?.id ?? ""
  await store.settled()
  const { chmod } = await import("node:fs/promises")
  await chmod(dir, 0o500)
  try {
    await expect(store.setConfig(id, { baseUrl: "https://other.example.com", key: KEY2 })).rejects.toBeTruthy()
  } finally {
    await chmod(dir, 0o700)
  }
  expect(store.view()[0]).toMatchObject({ keySet: true, keyEnding: KEY.slice(-4), config: { baseUrl: "https://gw.example.com" } })
})

// Windows has no Unix file modes, so 0600 cannot be checked there.
test.skipIf(process.platform === "win32")("the secrets file is mode 0600, also its rewrites, and the key is in no other file", async () => {
  const store = open()
  const id = (await store.create({ type: "openrouter", key: KEY }))?.id ?? ""
  await store.setKey(id, KEY2)
  await store.settled()
  expect((await stat(path.join(dir, "provider-secrets.json"))).mode & 0o777).toBe(0o600)
  for (const [name, text] of Object.entries(await files())) if (name !== "provider-secrets.json") expect(text).not.toContain(KEY)
  // Reopened, a file with loose rights is tightened.
  await (await import("node:fs/promises")).chmod(path.join(dir, "provider-secrets.json"), 0o644)
  open()
  expect((await stat(path.join(dir, "provider-secrets.json"))).mode & 0o777).toBe(0o600)
})

test("redaction knows every key held, every key replaced or removed since start, and the variables' values", async () => {
  env = { NAMED: "named-value-12345" }
  const store = open()
  const id = (await store.create({ type: "openrouter", keyEnv: "NAMED" }))?.id ?? ""
  await store.setKey(id, KEY)
  await store.setKey(id, KEY2)
  expect(store.secretValues()).toEqual(expect.arrayContaining([KEY, KEY2, "named-value-12345"]))
  await store.clearKey(id)
  expect(store.secretValues()).toEqual(expect.arrayContaining([KEY, KEY2]))
  expect(redactSecrets(`401 ${KEY} ${KEY2}`, store.secretValues())).toBe("401 [redacted] [redacted]")
})

test("an entry that is off still has its key redacted", async () => {
  const store = open()
  const id = (await store.create({ type: "openrouter", key: KEY }))?.id ?? ""
  await store.setConfig(id, { enabled: false })
  expect(store.secretValues()).toContain(KEY)
})

test("local: Ollama's address by default, a model to start, no key sent unless one is saved", async () => {
  const store = open()
  const id = (await store.create({ type: "local", label: "Ollama" }))?.id ?? ""
  expect(store.view()[0]?.config.baseUrl).toBe("http://127.0.0.1:11434")
  await store.setSpace(SPACE, id)
  expect(store.startFor(run())).toMatchObject({ ok: false, note: expect.stringContaining("needs a model") })
  await store.setConfig(id, { model: "llama3" })
  const out = store.startFor(run({ agent: { paneId: "m5", name: "x" } }))
  expect(out).toMatchObject({ ok: true, secret: null, env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:11434", ANTHROPIC_AUTH_TOKEN: "got6-local-no-key" } })
  expect(store.secretValues()).not.toContain("got6-local-no-key")
})

test("a bad entry is refused whole, and nothing is saved, key included", async () => {
  const store = open()
  expect(await store.create({ type: "nope" })).toBeNull()
  expect(await store.create({ type: "openrouter", key: "a b c d e f" })).toBeNull()
  expect(await store.create({ type: "anthropic-compatible", baseUrl: "http://gw.example.com", key: KEY })).toBeNull()
  expect(store.view()).toEqual([])
  expect(Object.values(await files()).join("")).not.toContain(KEY)
})

// ---- over HTTP ----

let app: FastifyInstance
const answers: { value: Awaited<ReturnType<ProbeFetch>> | Error } = { value: new Error("down") }
const seen: { url: string; auth: string | undefined }[] = []
const fakeFetch: ProbeFetch = async (url, init) => {
  seen.push({ url, auth: init.headers.authorization })
  if (answers.value instanceof Error) throw answers.value
  return answers.value
}
const reply = (status: number, body: unknown): Awaited<ReturnType<ProbeFetch>> => {
  const bytes = new TextEncoder().encode(typeof body === "string" ? body : JSON.stringify(body))
  return { status, body: new ReadableStream({ start: (c) => (c.enqueue(bytes), c.close()) }) }
}
const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown, headers?: Record<string, string>) => app.inject({ method, url, payload: payload as object | undefined, headers })

async function serve(): Promise<ProvidersStore> {
  const store = open()
  app = Fastify()
  registerProviderRoutes(app, { store, supports: () => true, kinds: ["claude"], withFreshSnapshot: (_reply, change) => change(SNAPSHOT), fetch: fakeFetch })
  await app.ready()
  return store
}
afterEach(async () => {
  await app?.close()
})

test("the routes never return a key: create, read, set, error and bad bodies", async () => {
  await serve()
  const made = await call("POST", "/api/providers", { type: "openrouter", label: "Mine", key: KEY })
  expect(made.statusCode).toBe(201)
  const id = made.json().id
  const outputs = [made.body, (await call("GET", "/api/providers")).body, (await call("PUT", `/api/providers/${id}/key`, { key: KEY2 })).body, (await call("PUT", `/api/providers/${id}/key`, { key: "a b" })).body]
  outputs.push((await call("PUT", `/api/providers/${id}/key`, `{"key":"${KEY}`, { "content-type": "application/json" })).body)
  outputs.push((await call("POST", "/api/providers", `{"type":"openrouter","key":"${KEY2}`, { "content-type": "application/json" })).body)
  outputs.push((await call("POST", "/api/providers", { type: "anthropic-compatible", baseUrl: "http://gw.example.com", key: KEY })).body)
  outputs.push((await call("PUT", `/api/providers/${id}`, { keyEnv: KEY })).body)
  outputs.push((await call("PUT", `/api/providers/${id}`, { model: "m", key: KEY2 })).body, (await call("PUT", `/api/providers/${id}`, { key: "a b" })).body)
  outputs.push((await call("PUT", `/api/providers/${id}/key`, { key: "x".repeat(9000) })).body)
  for (const body of outputs) {
    expect(body).not.toContain(KEY)
    expect(body).not.toContain(KEY2)
  }
  expect((await call("GET", "/api/providers")).body).toContain(KEY2.slice(-4))
  await new Promise((resolve) => setTimeout(resolve, 50))
  for (const [name, text] of Object.entries(await files())) if (name !== "provider-secrets.json") expect(text).not.toContain(KEY2)
})

test("the lead cannot touch the list or a key", async () => {
  await serve()
  const lead = { [LEAD_HEADER]: "1" }
  expect((await call("POST", "/api/providers", { type: "openrouter" }, lead)).statusCode).toBe(403)
  expect((await call("PUT", "/api/providers/openrouter/key", { key: KEY }, lead)).statusCode).toBe(403)
  expect((await call("DELETE", "/api/providers/openrouter", undefined, lead)).statusCode).toBe(403)
  expect((await call("POST", "/api/providers/openrouter/test", undefined, lead)).statusCode).toBe(403)
})

test("Test: ok with the models, the key sent as a bearer, and never a body or the key in the reply", async () => {
  await serve()
  const id = (await call("POST", "/api/providers", { type: "local", label: "Ollama", key: KEY })).json().id
  answers.value = reply(200, { data: [{ id: "llama3" }, { id: "qwen" }] })
  const ok = await call("POST", `/api/providers/${id}/test`)
  expect(ok.json()).toMatchObject({ ok: true, count: 2, models: ["llama3", "qwen"], text: "Answers: 2 models listed." })
  expect(seen.at(-1)).toEqual({ url: "http://127.0.0.1:11434/v1/models", auth: `Bearer ${KEY}` })
  expect(ok.body).not.toContain(KEY)
})

test("Test: refused key, redirect, timeout, no answer, too large, not a list; the reply holds a short line only", async () => {
  await serve()
  const id = (await call("POST", "/api/providers", { type: "local", label: "Ollama", key: KEY })).json().id
  const cases: [Awaited<ReturnType<ProbeFetch>> | Error, string][] = [
    [reply(401, `bad key ${KEY}`), "refused_key"],
    [reply(302, `moved to http://evil.example/${KEY}`), "redirect"],
    [new Error(`connect failed ${KEY}`), "no_answer"],
    [reply(200, "x".repeat(PROBE_MAX_BYTES + 1)), "too_large"],
    [reply(200, `<html>${KEY}</html>`), "not_a_list"],
    [reply(500, `oops ${KEY}`), "status"],
  ]
  for (const [value, error] of cases) {
    answers.value = value
    const out = await call("POST", `/api/providers/${id}/test`)
    expect(out.json()).toMatchObject({ ok: false, error })
    expect(out.body).not.toContain(KEY)
    expect(out.body).not.toContain("evil.example")
  }
})

test("Test: a list the size of OpenRouter's (about 1 MB) is read", async () => {
  await serve()
  const id = (await call("POST", "/api/providers", { type: "local", label: "Ollama", key: KEY })).json().id
  const data = Array.from({ length: 400 }, (_, i) => ({ id: `vendor/model-${i}`, description: "d".repeat(2400) }))
  answers.value = reply(200, JSON.stringify({ data }))
  const out = await call("POST", `/api/providers/${id}/test`)
  expect(out.json()).toMatchObject({ ok: true, count: 400 })
})

test("Test: a fetch that never answers ends within the limit", async () => {
  const store = await serve()
  const id = (await call("POST", "/api/providers", { type: "local", label: "Ollama" })).json().id
  const started = Date.now()
  const result = await store.test(id, () => new Promise(() => undefined))
  expect(result).toMatchObject({ ok: false, error: "timeout" })
  expect(Date.now() - started).toBeLessThan(8000)
}, 15_000)

test("Test: Bedrock has none, and an unknown entry is not found", async () => {
  await serve()
  const id = (await call("POST", "/api/providers", { type: "bedrock", region: "us-east-1" })).json().id
  expect((await call("POST", `/api/providers/${id}/test`)).statusCode).toBe(409)
  expect((await call("POST", "/api/providers/p-nope/test")).statusCode).toBe(404)
})

test("the old install's data in a seeded folder still opens through the helper", () => {
  expect(oldProviders(dir)).toBe(dir)
})

test("a first start has OpenRouter and Your own API, both off; a removed one stays removed", async () => {
  const fresh = await tempDir("got6-providers-fresh-")
  try {
    const store = openProvidersStore({ dir: fresh, env: () => env })
    opened.push(store)
    expect(store.view().map((one) => [one.id, one.type, one.config.enabled])).toEqual([["openrouter", "openrouter", false], ["custom", "anthropic-compatible", false]])
    expect(await store.setConfig("openrouter", { enabled: true, keyEnv: "OR_KEY" })).toEqual({ keyCleared: false })
    expect(await store.remove("custom")).toBe(true)
    await store.settled()
    const again = openProvidersStore({ dir: fresh, env: () => env })
    opened.push(again)
    expect(again.view().map((one) => one.id)).toEqual(["openrouter"])
  } finally {
    await removeTempDir(fresh, [])
  }
})

test("a pin saved while a key is being cleared is not lost, in memory or in the file", async () => {
  const store = open()
  const id = (await store.create({ type: "anthropic-compatible", baseUrl: "https://gw.example.com", key: KEY }))?.id ?? ""
  await store.setSpace(SPACE, id)
  const changing = store.setConfig(id, { baseUrl: "https://other.example.com" })
  expect(store.startFor(run())).toMatchObject({ ok: true })
  expect(await changing).toEqual({ keyCleared: true })
  expect(store.startedProvider(agent)).toBe(id)
  await store.settled()
  expect(JSON.parse((await files())["providers.json"] ?? "{}").agents).toContainEqual(expect.objectContaining({ paneId: "m1", provider: id, started: true }))
})

// Windows ignores chmod on a folder, so a write cannot be made to fail this way there.
test.skipIf(process.platform === "win32")("removing deletes the key first, and an entry stays when its key cannot be deleted", async () => {
  const store = open()
  const id = (await store.create({ type: "openrouter", key: KEY }))?.id ?? ""
  await store.settled()
  const { chmod } = await import("node:fs/promises")
  // Make the folder unwritable: the key file cannot be rewritten.
  await chmod(dir, 0o500)
  try {
    await expect(store.remove(id)).rejects.toBeTruthy()
  } finally {
    await chmod(dir, 0o700)
  }
  expect(store.view().map((one) => one.id)).toContain(id)
  expect(await store.remove(id)).toBe(true)
  expect(store.view().map((one) => one.id)).not.toContain(id)
})

// Windows ignores chmod on a folder, so a write cannot be made to fail this way there.
test.skipIf(process.platform === "win32")("a create that fails leaves no entry and no key, and a retry makes one", async () => {
  const store = open()
  const { chmod } = await import("node:fs/promises")
  await chmod(dir, 0o500)
  try {
    await expect(store.create({ type: "openrouter", key: KEY })).rejects.toBeTruthy()
  } finally {
    await chmod(dir, 0o700)
  }
  expect(store.view()).toEqual([])
  expect(store.secretValues()).not.toContain(KEY)
  expect(await store.create({ type: "openrouter", key: KEY })).not.toBeNull()
  expect(store.view()).toHaveLength(1)
})

test("a key whose entry is gone is dropped when the list reads cleanly, never when it does not", async () => {
  const { writeFile: write } = await import("node:fs/promises")
  const bound = JSON.stringify(["openrouter", "", ""])
  await write(path.join(dir, "provider-secrets.json"), JSON.stringify({ keys: { "p-gone": { key: KEY, bound }, "p-here": { key: KEY2, bound } } }), { mode: 0o600 })
  await write(path.join(dir, "providers.json"), JSON.stringify({ providers: [{ id: "p-here", label: "Here", type: "openrouter", enabled: false, keyEnv: "", baseUrl: "", region: "", profile: "", model: "" }], retired: [], spaces: [], agents: [] }))
  const store = open()
  store.view()
  await store.settled()
  const kept = JSON.parse((await files())["provider-secrets.json"] ?? "{}").keys
  expect(Object.keys(kept)).toEqual(["p-here"])
  expect(store.secretValues()).toContain(KEY)
  // A list that cannot be read drops nothing.
  await write(path.join(dir, "provider-secrets.json"), JSON.stringify({ keys: { "p-gone": { key: KEY, bound } } }), { mode: 0o600 })
  await write(path.join(dir, "providers.json"), "{ broken")
  const other = open()
  other.view()
  await other.settled()
  expect(Object.keys(JSON.parse((await files())["provider-secrets.json"] ?? "{}").keys)).toEqual(["p-gone"])
})

test("the same unreadable file is kept once, not at every start", async () => {
  await writeFile(path.join(dir, "providers.json"), "{ not json")
  open().view()
  open().view()
  expect((await readdir(dir)).filter((name) => name.startsWith("providers.json.broken-"))).toHaveLength(1)
})

test("Test: a refusal with no key sent says it wants a key", async () => {
  await serve()
  const id = (await call("POST", "/api/providers", { type: "local", label: "Ollama" })).json().id
  answers.value = reply(401, "no")
  expect((await call("POST", `/api/providers/${id}/test`)).json()).toMatchObject({ ok: false, text: "That address wants a key. Add one and test again." })
})

test("a fresh start lists OpenRouter and Your own API, off, and their fields can be saved by id", async () => {
  await rm(path.join(dir, "providers.json"))
  const store = await serve()
  expect(store.view().map((one) => [one.id, one.label, one.config.enabled])).toEqual([["openrouter", "OpenRouter", false], ["custom", "Your own API", false]])
  expect((await call("GET", "/api/providers")).statusCode).toBe(200)
  const saved = await call("PUT", "/api/providers/openrouter", { keyEnv: "OR_KEY", enabled: true })
  expect(saved.statusCode).toBe(200)
  expect(store.view().find((one) => one.id === "openrouter")?.config.keyEnv).toBe("OR_KEY")
})
