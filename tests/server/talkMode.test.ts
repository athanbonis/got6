import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { runGit } from "../../src/server/core/git.js"
import { createLeadDone } from "../../src/server/lead/leadDone.js"
import { createMemoryLeadDesk } from "../../src/server/lead/leadDesk.js"
import { stepRun, turnView, newRunState, type RunInput, type RunState } from "../../src/server/engine/headless.js"
import { memoryPeopleFiles, openPeople } from "../../src/server/lead/people.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { createSettingsService, type SettingsService } from "../../src/server/settings/settingsService.js"
import { createMemorySettingsStore } from "../../src/server/settings/settingsStore.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { memorySpaceDecisions } from "../../src/server/spaces/spaceDecisions.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { TALK_NOTE } from "../../src/shared/talk.js"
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

// The lead's run, stepped by hand through the real run state; the fake engine answers the poll from it.
function leadRun(paneId: () => string) {
  let state: RunState = newRunState()
  const step = (...inputs: RunInput[]) => {
    for (const input of inputs) state = stepRun(state, input).state
  }
  engine.turnSaid = (pane, ticket) => (pane === paneId() && ticket.run === 1 ? turnView(state, ticket.turn) : { draft: null, reply: null, done: true })
  return {
    step,
    // Like the process engine: the send is a step, and it returns the turn that answers it.
    sent() {
      step({ kind: "sent" })
      engine.promptResult = { ok: true, turn: { run: 1, turn: state.turns + state.waiting } }
    },
  }
}
const END = (text: string): RunInput => ({ kind: "turnEnd", replyId: null, sessionId: "s-lead", ok: true, text, denied: [], costUsd: null, contextWindows: {} })
const draft = (text: string, fresh = false): RunInput => ({ kind: "draft", text, fresh })

test("the talk poll: a busy lead's earlier answer is never read; only the turn that answers the talk message", async () => {
  await settings.change("talkOn", true)
  const run = leadRun(() => lead)
  // The lead is busy answering a typed message.
  run.sent()
  await send(lead, "Check the release.")
  run.step(draft("", true), draft("The release is"))
  // The talk message goes while it works.
  run.sent()
  const id: string = (await send(lead, "What is left?", true)).json().id
  expect((await poll(id)).json()).toEqual({ draft: null, reply: null, done: false })
  // The earlier turn ends first: its reply is not spoken, and Talk keeps waiting.
  run.step(draft(" ready."), END("The release is ready."))
  expect((await poll(id)).json()).toEqual({ draft: null, reply: null, done: false })
  // Then the turn that answers the talk message.
  run.step(draft("", true), draft("Two PRs. One"))
  expect((await poll(id)).json()).toEqual({ draft: "Two PRs. One", reply: null, done: false })
  run.step(END("Two PRs. One needs you."))
  expect((await poll(id)).json()).toEqual({ draft: null, reply: "Two PRs. One needs you.", done: true })
})

test("the talk poll: nothing to wait for on an unknown message, a plain message, or a bad request", async () => {
  await settings.change("talkOn", true)
  const run = leadRun(() => lead)
  run.sent()
  const plain: string = (await send(lead, "And the PR?")).json().id
  expect((await poll(plain)).json()).toEqual({ draft: null, reply: null, done: true })
  expect((await poll("nope")).json()).toEqual({ draft: null, reply: null, done: true })
  expect((await app.inject({ method: "GET", url: "/api/lead/talk", headers: COOKIE })).statusCode).toBe(400)
  // The lead's run restarted: its turns are not this message's.
  run.sent()
  const id: string = (await send(lead, "Where are we?", true)).json().id
  engine.turnSaid = () => ({ draft: null, reply: null, done: true })
  expect((await poll(id)).json()).toMatchObject({ done: true, reply: null })
  // Needs the page's session like any other route.
  expect((await app.inject({ method: "GET", url: `/api/lead/talk?after=${id}` })).statusCode).not.toBe(200)
})
