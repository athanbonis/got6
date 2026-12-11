import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { runGit } from "../../src/server/core/git.js"
import { createLeadDone } from "../../src/server/lead/leadDone.js"
import { createMemoryLeadDesk, type LeadDesk } from "../../src/server/lead/leadDesk.js"
import { memoryPeopleFiles, openPeople, type People } from "../../src/server/lead/people.js"
import { createPermissionHost } from "../../src/server/permissions/permissionHost.js"
import { PERMISSION_MCP_ROUTE } from "../../src/server/permissions/permissionMcp.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { createSettingsService } from "../../src/server/settings/settingsService.js"
import { createMemorySettingsStore } from "../../src/server/settings/settingsStore.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { memorySpaceDecisions } from "../../src/server/spaces/spaceDecisions.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createStyleNotes } from "../../src/server/settings/styleNotes.js"
import { toneParagraph } from "../../src/shared/leadModes.js"
import { fakeEngine, sampleSnapshot, type FakeEngine } from "./fakes.js"
import { sessionHeaders, TEST_HOST } from "./session.js"
import { makeTempDir } from "./tempDir.js"

// The lead's mode after a Got6 restart, through the real app and a fake engine; no real agent starts.

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const REMINDER = "Reminder, from Got6:"

let dir: string
let store: Store
let engine: FakeEngine
let people: People
let desk: LeadDesk
let requests: PermissionRequests
let apps: FastifyInstance[]
let paneId: string

beforeEach(async () => {
  dir = await makeTempDir("got6-lead-mode-")
  store = await openStore(dir)
  engine = fakeEngine(sampleSnapshot())
  people = await openPeople(memoryPeopleFiles())
  desk = createMemoryLeadDesk()
  requests = createPermissionRequests()
  apps = []
})
afterEach(async () => {
  requests.cancelAll()
  for (const app of apps) await app.close()
})

// One run of Got6: a new app, poller and settings over the same desk, store, people and engine.
async function run(mode: string) {
  const root = path.join(dir, "Got6")
  const poller = createPoller(engine, store)
  const settings = createSettingsService({ store: createMemorySettingsStore(), sources: () => ({ user: {}, policy: {} }) })
  await settings.change("leadMode", mode)
  let tokens = 0
  const host = createPermissionHost({ requests, dir, url: () => `http://${TEST_HOST}${PERMISSION_MCP_ROUTE}`, files: { write: () => undefined, remove: () => undefined, clear: () => undefined }, newToken: () => `run-token-${++tokens}` })
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  const notes = createStyleNotes({ load: async () => "Short sentences.", persist: async () => undefined })
  const app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, people, leadDesk: desk, leadDone: createLeadDone({ append: async () => undefined }), managed: { root, git: runGit }, permissions: { endpoint: host, requests }, decisions: memorySpaceDecisions(root), replies: { events: createMemoryEngineEvents() }, schedule: { initial: null, save: () => undefined }, got6Settings: settings, styleNotes: notes })
  apps.push(app)
  await poller.tick()
  return { app, poller, settings }
}

const send = (app: FastifyInstance, text: string) => app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId, text } })
const toLead = (): string[] => engine.prompts.filter(([pane]) => pane === paneId).map(([, text]) => text)

async function startLead(first: Awaited<ReturnType<typeof run>>): Promise<void> {
  const started = await first.app.inject({ method: "POST", url: "/api/lead-desk/start", headers: COOKIE })
  expect(started.statusCode).toBe(201)
  paneId = started.json().paneId
  engine.snap?.agents.push({ paneId, tabId: "w1:t9", workspaceId: started.json().workspaceId, name: "Got6", agentType: "claude", status: "idle", sessionId: "s-lead", cwd: path.join(dir, "Got6", "spaces", "lead-desk") })
  await first.poller.tick()
}

async function restarted(mode: string) {
  const first = await run("default")
  await startLead(first)
  await first.app.close()
  apps.pop()
  // Got6 restarts: the lead's session is resumed, and the role text is gone from memory.
  return run(mode)
}

test("after a restart the lead's next message carries the current mode and style notes once; the second does not", async () => {
  const { app } = await restarted("relaxed")
  expect((await send(app, "status?")).statusCode).toBe(200)
  expect((await send(app, "and the tests?")).statusCode).toBe(200)
  const [first, second] = toLead()
  expect(first).toContain("status?")
  expect(first).toContain(REMINDER)
  expect(first).toContain(toneParagraph("relaxed"))
  expect(first).toContain("- Short sentences.")
  expect(first?.split(REMINDER)).toHaveLength(2)
  expect(first).not.toContain("You are Got6")
  expect(second).toContain("and the tests?")
  expect(second).not.toContain(REMINDER)
})

test("a lead started in this run gets the mode in its role text and no reminder", async () => {
  const run1 = await run("relaxed")
  await startLead(run1)
  await send(run1.app, "hello")
  const [first] = toLead()
  expect(first).toContain(toneParagraph("relaxed"))
  expect(first).not.toContain(REMINDER)
})

test("a mode change mid-session sends the one change note and no second reminder", async () => {
  const { app, poller, settings } = await restarted("relaxed")
  await send(app, "status?")
  await settings.change("leadMode", "wingman")
  await poller.tick()
  await poller.tick()
  const sent = toLead()
  expect(sent).toHaveLength(2)
  expect(sent[1]).toContain("Tone changed to Wingman.")
  expect(sent[1]).not.toContain(REMINDER)
  await poller.tick()
  expect(toLead()).toHaveLength(2)
})
