import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createMemoryAgentSettings } from "../../src/server/engine/agentSettings.js"
import { buildApp } from "../../src/server/http/app.js"
import { createEngineCommandList, type EngineCommandList } from "../../src/server/engine/engineCommandList.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"

const KEY = "session-key-123"

let dir: string
let engine: FakeEngine
let app: FastifyInstance
let engineCommands: EngineCommandList

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "standup-command-route-"))
  const config = path.join(dir, "config")
  const project = path.join(dir, "project")
  // Never the real config folder.
  vi.stubEnv("CLAUDE_CONFIG_DIR", config)
  await mkdir(path.join(project, ".claude", "commands"), { recursive: true })
  await writeFile(path.join(project, ".claude", "commands", "ship.md"), "---\ndescription: Ship it\nargument-hint: [branch]\n---\n")
  const store = await openStore(dir)
  engineCommands = createEngineCommandList()
  engine = fakeEngine()
  if (engine.snap) engine.snap.agents = engine.snap.agents.map((agent) => ({ ...agent, cwd: project }))
  const poller = createPoller(engine, store)
  await poller.tick()
  app = buildApp({
    engine,
    engineCommands,
    store,
    poller,
    spaceHomes: await openSpaceHomes(dir),
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    sessionKey: KEY,
    hookToken: "hook-token",
    webRoot: null,
    agentSettings: createMemoryAgentSettings(),
  })
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const get = (paneId: string, headers: Record<string, string> = sessionHeaders(KEY)) => app.inject({ method: "GET", url: `/api/agents/${encodeURIComponent(paneId)}/commands`, headers })

test("lists the agent's commands from its own folder", async () => {
  const response = await get("w1:p1")
  expect(response.statusCode).toBe(200)
  const list = response.json()
  expect(list).toContainEqual({ name: "ship", description: "Ship it", source: "project", argumentHint: "[branch]" })
  expect(list).toContainEqual(expect.objectContaining({ name: "clear", warning: expect.any(String) }))
  expect(engine.prompts).toEqual([])
})

test("once the engine has reported, only its commands are listed; a new report replaces them", async () => {
  engineCommands.set("claude", null, ["cost", "ship", "config", "btw"])
  const names = async () => (await get("w1:p1")).json().map((command: { name: string }) => command.name)
  expect(await names()).toEqual(["clear", "effort", "model", "rename", "cost", "ship"])
  engineCommands.set("claude", null, ["review"])
  expect(await names()).toEqual(["clear", "effort", "model", "rename", "review"])
})

test("another engine's list does not reach a Claude agent", async () => {
  engineCommands.set("codex", null, ["cost"])
  const names = (await get("w1:p1")).json().map((command: { name: string }) => command.name)
  expect(names).not.toContain("cost")
  expect(names).toContain("ship")
})

test("needs the session key", async () => {
  expect((await get("w1:p1", {})).statusCode).toBeGreaterThanOrEqual(400)
})

test("an unknown pane is 404 and an agent type without commands gets an empty list", async () => {
  expect((await get("w9:p9")).statusCode).toBe(404)
  const other = await get("w1:p3")
  expect(other.statusCode).toBe(200)
  expect(other.json()).toEqual([])
})
