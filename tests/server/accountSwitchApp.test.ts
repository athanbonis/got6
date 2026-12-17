import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { AccountReading } from "../../src/shared/accounts.js"
import { buildApp } from "../../src/server/http/app.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { TAKEOVER_LINE } from "../../src/server/handover/handoverText.js"
import { memoryNotebooks } from "../../src/server/handover/notebooks.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { fakeEngine, type FakeEngine, fakeEvents, type FakeEvents, pushReply } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { removeTempDir, tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const SPACE = { id: "w1", label: "alpha" }
const AGENT = { paneId: "w1:p1", name: "alpha" }

let dir: string
let store: Store
let engine: FakeEngine
let events: FakeEvents
let poller: Poller
let app: FastifyInstance
let accounts: ReturnType<typeof openAccountsStore>
let notebooks: ReturnType<typeof memoryNotebooks>
let work: string
let reading: "work room" | "all full" = "work room"

const later = (): number => Date.now() + 3 * 60 * 60_000

beforeEach(async () => {
  dir = await tempDir("got6-switch-app-")
  store = await openStore(dir)
  reading = "work room"
  accounts = openAccountsStore({
    dir,
    enabled: () => true,
    readings: (_kind, list): AccountReading[] => list.map((a) => ({ id: a.id, windows: [{ percent: a.id === null || reading === "all full" ? 100 : 10, resetsAt: later() }, null] })),
  })
  work = (await accounts.add("claude", "Work"))!.id
  engine = fakeEngine()
  events = fakeEvents()
  poller = createPoller(engine, store)
  await poller.tick()
  notebooks = memoryNotebooks()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, replies: { events }, notebooks, accounts })
  // Something was said before the limit.
  await app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: AGENT.paneId, text: "Build the parser." } })
  await pushReply(events, AGENT.paneId, "Parser half done.", "s-1")
})
afterEach(async () => {
  await app.close()
  await accounts.settled()
  await removeTempDir(dir, [])
})

async function limitHit(): Promise<void> {
  events.push({ kind: "limit", paneId: AGENT.paneId, workspaceId: "w1", agentName: "alpha", sessionId: "s-1", resetsAt: later(), window: "fiveHour" })
  await events.handled()
  await poller.tick()
  // The limit note is written in the background.
  await new Promise((resolve) => setTimeout(resolve, 30))
}

const prompts = (): string[] => engine.prompts.map(([, text]) => text)
const notes = (): string[] => store.notes().map((note) => note.text)

test("at the limit with room elsewhere: one handover without an ask, one quiet line, never twice", async () => {
  const before = prompts().length
  await limitHit()
  expect(engine.fresh).toEqual([[AGENT.paneId, null]])
  const sent = prompts().slice(before)
  expect(sent).toHaveLength(1)
  expect(sent[0]!.startsWith(TAKEOVER_LINE)).toBe(true)
  expect(sent[0]).toContain("Parser half done.")
  expect(notes().filter((text) => /^moved to Work: Usual login full until \d\d:\d\d$/.test(text))).toHaveLength(1)
  // The new session starts on that account, once.
  expect(accounts.folderFor({ kind: "claude", agent: AGENT, space: SPACE, lead: false, fresh: true }).folder).toBe(path.join(dir, "accounts", "claude", work))
  await poller.tick()
  await poller.tick()
  expect(engine.fresh).toHaveLength(1)
  expect(prompts().slice(before)).toHaveLength(1)
})

test("no account has room: it waits, nothing moves", async () => {
  reading = "all full"
  const before = prompts().length
  await limitHit()
  expect(engine.fresh).toEqual([])
  expect(prompts().length).toBe(before)
  expect(notes().some((text) => text.startsWith("moved to"))).toBe(false)
  expect(notes().some((text) => text.startsWith("Usage limit reached"))).toBe(true)
})

test("the fallback setting off: it waits", async () => {
  await accounts.setFallback("claude", false)
  await limitHit()
  expect(engine.fresh).toEqual([])
  expect(notes().some((text) => text.startsWith("moved to"))).toBe(false)
})
