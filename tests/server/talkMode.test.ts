import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { runGit } from "../../src/server/core/git.js"
import { createLeadDone } from "../../src/server/lead/leadDone.js"
import { createMemoryLeadDesk } from "../../src/server/lead/leadDesk.js"
import { talkReplyAfter } from "../../src/server/lead/talkRoutes.js"
import { memoryPeopleFiles, openPeople } from "../../src/server/lead/people.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { createSettingsService, type SettingsService } from "../../src/server/settings/settingsService.js"
import { createMemorySettingsStore } from "../../src/server/settings/settingsStore.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { memorySpaceDecisions } from "../../src/server/spaces/spaceDecisions.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { TALK_NOTE, type TalkPoll } from "../../src/shared/talk.js"
import type { Message } from "../../src/shared/types.js"
import { fakeEngine, sampleSnapshot, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir } from "./tempDir.js"

// Talk mode (beta) on the server, through the real app and a fake engine; no real agent starts.

const KEY = "session-key-talk"
const COOKIE = sessionHeaders(KEY)

let dir: string
let store: Store
let engine: FakeEngine
let settings: SettingsService
let app: FastifyInstance
let lead: string
let poller: ReturnType<typeof createPoller>

beforeEach(async () => {
  dir = await makeTempDir("got6-talk-")
  store = await openStore(dir)
  engine = fakeEngine(sampleSnapshot())
  poller = createPoller(engine, store)
  settings = createSettingsService({ store: createMemorySettingsStore(), sources: () => ({ user: {}, policy: {} }) })
  const root = path.join(dir, "Got6")
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, people: await openPeople(memoryPeopleFiles()), leadDesk: createMemoryLeadDesk(), leadDone: createLeadDone({ append: async () => undefined }), managed: { root, git: runGit }, decisions: memorySpaceDecisions(root), replies: { events: createMemoryEngineEvents() }, schedule: { initial: null, save: () => undefined }, got6Settings: settings })
  await poller.tick()
  const started = await app.inject({ method: "POST", url: "/api/lead-desk/start", headers: COOKIE })
  expect(started.statusCode).toBe(201)
  lead = started.json().paneId
  engine.snap?.agents.push({ paneId: lead, tabId: "w1:t9", workspaceId: started.json().workspaceId, name: "Got6", agentType: "claude", status: "idle", sessionId: "s-lead", cwd: path.join(root, "spaces", "lead-desk") })
  await poller.tick()
})
afterEach(async () => {
  await app.close()
})

const send = (paneId: string, text: string, talk?: unknown) => app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId, text, ...(talk === undefined ? {} : { talk }) } })
const typed = (paneId: string): string[] => engine.prompts.filter(([pane]) => pane === paneId).map(([, text]) => text)
const poll = (after: string) => app.inject({ method: "GET", url: `/api/lead/talk?after=${encodeURIComponent(after)}`, headers: COOKIE })

test("Talk off (the default): a talk message is a plain message, and there is nothing to poll", async () => {
  expect(settings.value("talkOn")).toBe(false)
  const sent = await send(lead, "What is left?", true)
  expect(sent.statusCode).toBe(200)
  expect(typed(lead).at(-1)).not.toContain(TALK_NOTE)
  expect(store.get(sent.json().id)).not.toHaveProperty("talk")
  expect((await poll(sent.json().id)).statusCode).toBe(404)
})

test("Talk on: the note goes on the wire only, the stored message keeps the owner's words and is marked talk", async () => {
  await settings.change("talkOn", true)
  const sent = await send(lead, "What is left?", true)
  expect(sent.statusCode).toBe(200)
  const wire = typed(lead).at(-1) ?? ""
  expect(wire.startsWith("What is left?")).toBe(true)
  expect(wire.endsWith(`\n\n${TALK_NOTE}`)).toBe(true)
  expect(wire.split(TALK_NOTE)).toHaveLength(2)
  expect(store.get(sent.json().id)).toMatchObject({ kind: "prompt", text: "What is left?", talk: true })
  // A message typed as usual gets no note.
  const plain = await send(lead, "And the PR?")
  expect(typed(lead).at(-1)).not.toContain(TALK_NOTE)
  expect(store.get(plain.json().id)).not.toHaveProperty("talk")
  // Only the lead takes talk: to another agent it is a plain message.
  const to = await send("w1:p1", "hi", true)
  expect(to.statusCode).toBe(200)
  expect(typed("w1:p1").at(-1)).not.toContain(TALK_NOTE)
  expect(store.get(to.json().id)).not.toHaveProperty("talk")
  expect((await send(lead, "x", "yes")).statusCode).toBe(400)
})

test("the talk poll: the lead's draft while it writes, then its first reply after the talk message", async () => {
  await settings.change("talkOn", true)
  const sent = await send(lead, "Where are we?", true)
  const id: string = sent.json().id
  const first = (await poll(id)).json() as TalkPoll
  expect(first).toEqual({ draft: null, reply: null, busy: false })
  engine.draft = (paneId) => (paneId === lead ? "Two PRs are" : null)
  expect(((await poll(id)).json() as TalkPoll).draft).toBe("Two PRs are")
  const workspaceId = store.get(id)?.workspaceId ?? ""
  const reply = await store.add({ kind: "reply", workspaceId, paneId: lead, agentName: "Got6", agentType: "claude", text: "Two PRs are open. One needs you.", transcriptPath: "" })
  expect((await poll(id)).json()).toEqual({ draft: null, reply: { id: reply.id, text: "Two PRs are open. One needs you." }, busy: false })
  expect((await poll("nope")).json()).toMatchObject({ reply: null })
  expect((await app.inject({ method: "GET", url: "/api/lead/talk", headers: COOKIE })).statusCode).toBe(400)
  // Needs the page's session like any other route.
  expect((await app.inject({ method: "GET", url: `/api/lead/talk?after=${id}` })).statusCode).not.toBe(200)
})

test("talkReplyAfter: only the lead's reply after that message, and only for a message in the lead's pane", () => {
  const base = { workspaceId: "w", agentName: "a", agentType: "claude", at: "" }
  const messages: Message[] = [
    { ...base, id: "1", paneId: "lead", kind: "reply", text: "old", transcriptPath: "" },
    { ...base, id: "2", paneId: "lead", kind: "prompt", text: "hi", queued: false },
    { ...base, id: "3", paneId: "other", kind: "reply", text: "not me", transcriptPath: "" },
    { ...base, id: "4", paneId: "lead", kind: "reply", text: "new", transcriptPath: "" },
  ]
  expect(talkReplyAfter(messages, "2", "lead")).toEqual({ id: "4", text: "new" })
  expect(talkReplyAfter(messages, "3", "lead")).toBeNull()
  expect(talkReplyAfter(messages, "4", "lead")).toBeNull()
  expect(talkReplyAfter(messages, "9", "lead")).toBeNull()
})
