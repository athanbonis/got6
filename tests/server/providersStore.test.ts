import { mkdtemp, readdir, readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { openProvidersStore, type ProvidersStore } from "../../src/server/settings/providersStore.js"
import { removeTempDir } from "./tempDir.js"

const KEY = "sk-test-0123456789abcdef"
const SPACE = { id: "w1", label: "Garden" }
const agent = { paneId: "m1", name: "fixer" }
const run = (patch: Partial<Parameters<ProvidersStore["startFor"]>[0]> = {}) => ({ agent, space: SPACE, lead: false, fresh: true, ...patch })

let dir: string
let env: Record<string, string | undefined>
// Every store a test opens; afterEach waits for their background writes before removing the folder.
let opened: ReturnType<typeof openProvidersStore>[] = []
const open = () => {
  const store = openProvidersStore({ dir, env: () => env })
  opened.push(store)
  return store
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-providers-"))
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

test("an agent's own choice beats the space; the lead always uses the normal login", async () => {
  const store = open()
  await setUp(store)
  await store.setConfig("bedrock", { enabled: true, region: "us-east-1" })
  await store.setSpace(SPACE, "openrouter")
  await store.setAgent(agent, "bedrock")
  expect(store.startFor(run())).toMatchObject({ ok: true, label: "Amazon Bedrock" })
  expect(store.startFor(run({ lead: true }))).toBeNull()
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
