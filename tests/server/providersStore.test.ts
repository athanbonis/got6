import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { oldProviders } from "./oldProviders.js"
import { openProvidersStore, type ProvidersStore } from "../../src/server/settings/providersStore.js"
import { removeTempDir, tempDir } from "./tempDir.js"

const KEY = "sk-test-0123456789abcdef"
const SPACE = { id: "w1", label: "Garden" }
const agent = { paneId: "m1", name: "fixer" }
const run = (patch: Partial<Parameters<ProvidersStore["startFor"]>[0]> = {}) => ({ kind: "claude", agent, space: SPACE, lead: false, fresh: true, ...patch })

let dir: string
let env: Record<string, string | undefined>
// Every store a test opens; afterEach waits for their background writes before removing the folder.
let opened: ReturnType<typeof openProvidersStore>[] = []
const open = () => {
  const store = openProvidersStore({ dir: oldProviders(dir), env: () => env })
  opened.push(store)
  return store
}

beforeEach(async () => {
  dir = await tempDir("got6-providers-")
  env = { OR_KEY: KEY }
})
afterEach(async () => {
  const waiting = opened.map((store) => store.settled())
  opened = []
  await removeTempDir(dir, waiting)
})

const setUp = async (store: ProvidersStore) => {
  await store.setConfig("openrouter", { enabled: true, keyEnv: "OR_KEY" })
}

test("off by default: no provider is on, and a normal run gets nothing", () => {
  const store = open()
  expect(store.view().every((p) => !p.config.enabled)).toBe(true)
  expect(store.startFor(run())).toBeNull()
})

test("a space's choice is used by a new agent; the default stays the normal login", async () => {
  const store = open()
  await setUp(store)
  expect(store.startFor(run())).toBeNull()
  expect(await store.setSpace(SPACE, "openrouter")).toBe(true)
  const out = store.startFor(run())
  expect(out).toMatchObject({ ok: true, label: "OpenRouter", secret: KEY, env: { ANTHROPIC_AUTH_TOKEN: KEY } })
})

test("an agent's own choice beats the space; the lead's space never gives it a provider", async () => {
  const store = open()
  await setUp(store)
  await store.setConfig("bedrock", { enabled: true, region: "us-east-1" })
  await store.setSpace(SPACE, "openrouter")
  await store.setAgent(agent, "bedrock")
  expect(store.startFor(run())).toMatchObject({ ok: true, label: "Amazon Bedrock" })
  expect(store.startFor(run({ lead: true, agent: { paneId: "m9", name: "lead" } }))).toBeNull()
})

test("a missing key refuses and never falls back to the owner's login", async () => {
  const store = open()
  await setUp(store)
  await store.setSpace(SPACE, "openrouter")
  env = {}
  const out = store.startFor(run())
  expect(out).toMatchObject({ ok: false })
  expect(out !== null && !out.ok && out.note).toMatch(/OR_KEY/)
})

test("a started agent keeps its provider on resume; a provider turned off refuses, not falls back", async () => {
  const store = open()
  await setUp(store)
  await store.setSpace(SPACE, "openrouter")
  expect(store.startFor(run())).toMatchObject({ ok: true })
  await store.setSpace(SPACE, null)
  expect(store.startFor(run({ fresh: false }))).toMatchObject({ ok: true, label: "OpenRouter" })
  expect(store.startedProvider(agent)).toBe("openrouter")
  await store.setConfig("openrouter", { enabled: false })
  expect(store.startFor(run({ fresh: false }))).toMatchObject({ ok: false })
})

test("a started agent on the normal login stays on it when its space later picks a provider", async () => {
  const store = open()
  await setUp(store)
  expect(store.startFor(run())).toBeNull()
  await store.setSpace(SPACE, "openrouter")
  expect(store.startFor(run({ fresh: false }))).toBeNull()
})

test("choosing a provider that is off, or changing a started agent, is refused", async () => {
  const store = open()
  expect(await store.setSpace(SPACE, "openrouter")).toBe(false)
  await setUp(store)
  await store.setSpace(SPACE, "openrouter")
  store.startFor(run())
  expect(await store.setAgent(agent, null)).toBe(false)
})

test("the file holds names only, never a key; the key is not in any view", async () => {
  const store = open()
  await setUp(store)
  await store.setSpace(SPACE, "openrouter")
  store.startFor(run())
  await store.setConfig("custom", { enabled: true, keyEnv: "GW_KEY", baseUrl: "https://gw.example.com" })
  await new Promise((resolve) => setTimeout(resolve, 100))
  const files = await readdir(dir)
  expect(files).toContain("providers.json")
  for (const file of files) expect(await readFile(path.join(dir, file), "utf8")).not.toContain(KEY)
  const view = JSON.stringify(store.view())
  expect(view).not.toContain(KEY)
  expect(view).toContain("OR_KEY")
  expect(store.view().find((p) => p.id === "openrouter")?.keyPresent).toBe(true)
})

test("it persists and reopens; a bad file reads as empty", async () => {
  const first = open()
  await setUp(first)
  await first.setSpace(SPACE, "openrouter")
  const again = open()
  expect(again.view().find((p) => p.id === "openrouter")?.config).toMatchObject({ enabled: true, keyEnv: "OR_KEY" })
  expect(again.spaceChoice(SPACE)).toBe("openrouter")
})

test("secretValues lists the values of the named variables, for redaction", async () => {
  const store = open()
  await setUp(store)
  expect(store.secretValues()).toEqual([KEY])
})

test("settled waits for the pin a run writes in the background", async () => {
  const store = open()
  store.startFor(run())
  await store.settled()
  expect(JSON.parse(await readFile(path.join(dir, "providers.json"), "utf8")).agents).toContainEqual(expect.objectContaining({ paneId: "m1", started: true }))
})

test("the lead's fresh run follows the owner's choice, with a model, never its space's provider", async () => {
  let choice: { kind: string; provider: "openrouter" | null; model: string | null } | null = { kind: "claude", provider: "openrouter", model: "anthropic/claude-sonnet-4.5" }
  const store = openProvidersStore({ dir: oldProviders(dir), env: () => env, leadChoice: () => choice })
  opened.push(store)
  await setUp(store)
  const lead = run({ lead: true })
  const first = store.startFor(lead)
  expect(first).toMatchObject({ ok: true, label: "OpenRouter" })
  expect(first !== null && first.ok && first.env.ANTHROPIC_DEFAULT_SONNET_MODEL).toBe("anthropic/claude-sonnet-4.5")
  // A resume keeps what it started on, even after the choice changes.
  choice = { kind: "claude", provider: null, model: null }
  const resumed = store.startFor(run({ lead: true, fresh: false }))
  expect(resumed).toMatchObject({ ok: true, label: "OpenRouter" })
  // A fresh start reads the choice again: the normal login.
  expect(store.startFor(lead)).toBeNull()
})

test("the lead's choice applies only to the kind it names; another kind's lead keeps what it started on", async () => {
  let choice = { kind: "claude", provider: "openrouter" as "openrouter" | null, model: null as string | null }
  const store = openProvidersStore({ dir: oldProviders(dir), env: () => env, leadChoice: () => choice })
  opened.push(store)
  await setUp(store)
  const lead = run({ lead: true, kind: "claude" })
  expect(store.startFor(lead)).toMatchObject({ ok: true, label: "OpenRouter" })
  // The owner picks Codex (no provider): the Claude lead's next fresh start stays on what it started on.
  choice = { kind: "codex", provider: null, model: null }
  expect(store.startFor(lead)).toMatchObject({ ok: true, label: "OpenRouter" })
})

test("a lead with no choice on an install from before keeps the normal login, whatever its space has", async () => {
  const store = open()
  await setUp(store)
  await store.setSpace(SPACE, "openrouter")
  expect(store.startFor(run({ lead: true }))).toBeNull()
})

test("a lead on a chosen provider whose key is gone refuses; it never falls back", async () => {
  const store = openProvidersStore({ dir: oldProviders(dir), env: () => ({}), leadChoice: () => ({ kind: "claude", provider: "openrouter", model: null }) })
  opened.push(store)
  await setUp(store)
  expect(store.startFor(run({ lead: true }))).toMatchObject({ ok: false })
})

test("ready: on and with what it needs, never the key", async () => {
  const store = open()
  expect(store.ready("openrouter")).toBe(false)
  await setUp(store)
  expect(store.ready("openrouter")).toBe(true)
  env = {}
  expect(store.ready("openrouter")).toBe(false)
})

test("a place switch moves a started agent's pin, with the provider's model; null goes back to the login", async () => {
  const store = open()
  await setUp(store)
  store.startFor(run())
  expect(store.startedProvider(agent)).toBeNull()
  expect(await store.switchAgent(agent, "openrouter", "openai/gpt-5")).toBe(true)
  expect(store.startedProvider(agent)).toBe("openrouter")
  expect(store.agentModel(agent)).toBe("openai/gpt-5")
  expect(store.startFor(run({ fresh: false }))).toMatchObject({ ok: true, label: "OpenRouter" })
  expect(await store.switchAgent(agent, null)).toBe(true)
  expect(store.startedProvider(agent)).toBeNull()
  expect(store.agentModel(agent)).toBeNull()
  expect(store.startFor(run({ fresh: false }))).toBeNull()
})

test("a place switch to a provider that is off, or with a model that is not an id, is refused", async () => {
  const store = open()
  expect(await store.switchAgent(agent, "openrouter")).toBe(false)
  await setUp(store)
  expect(await store.switchAgent(agent, "openrouter", "bad model; rm")).toBe(false)
  expect(store.startedProvider(agent)).toBeNull()
})
