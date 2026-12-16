import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { runGit } from "../../src/server/core/git.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { NOTEBOOK_ASK, TAKEOVER_LINE } from "../../src/server/handover/handoverText.js"
import { memoryNotebooks } from "../../src/server/handover/notebooks.js"
import { buildApp } from "../../src/server/http/app.js"
import { createMemoryLeadDesk } from "../../src/server/lead/leadDesk.js"
import { createLeadDone } from "../../src/server/lead/leadDone.js"
import { leadQuietStart, QUIET_START, unansweredByLead } from "../../src/server/lead/leadRestart.js"
import { memoryPeopleFiles, openPeople } from "../../src/server/lead/people.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { memorySpaceDecisions } from "../../src/server/spaces/spaceDecisions.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { createUsageTracker, type UsageTracker } from "../../src/server/usage/usage.js"
import { foldedReplyIds, isGoodRestart } from "../../src/shared/handoverLine.js"
import { MAX_NOTEBOOK_LENGTH } from "../../src/shared/notebook.js"
import { phoneMessages } from "../../src/shared/phone.js"
import { ownerMessages } from "../../src/shared/got6Notes.js"
import type { Message, NoteHandover } from "../../src/shared/types.js"
import { fakeEngine, type FakeEngine, fakeEvents, type FakeEvents, pushReply, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir } from "./tempDir.js"

// The lead's handover through the real app and a fake engine; no real agent starts.

const KEY = "session-key-restart"
const COOKIE = sessionHeaders(KEY)
const NOTEBOOK = "## Goal\nShip the parser.\n## Current state\nTests pass; docs next."

let dir: string
let store: Store
let engine: FakeEngine
let events: FakeEvents
let app: FastifyInstance
let poller: ReturnType<typeof createPoller>
let notebooks: ReturnType<typeof memoryNotebooks>
let usage: UsageTracker
let lead: string
let desk: string
// Added to the clock, to pass the wait for the notebook.
let ahead: number

beforeEach(async () => {
  dir = await makeTempDir("got6-lead-restart-")
  store = await openStore(dir)
  engine = fakeEngine(sampleSnapshot())
  events = fakeEvents()
  poller = createPoller(engine, store)
  notebooks = memoryNotebooks()
  usage = createUsageTracker()
  ahead = 0
  const root = path.join(dir, "Got6")
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, people: await openPeople(memoryPeopleFiles()), leadDesk: createMemoryLeadDesk(), leadDone: createLeadDone({ append: async () => undefined }), managed: { root, git: runGit }, decisions: memorySpaceDecisions(root), replies: { events }, schedule: { initial: null, save: () => undefined }, notebooks, usage, handoverWaitMs: 60_000, now: () => Date.now() + ahead })
  await poller.tick()
  const started = await app.inject({ method: "POST", url: "/api/lead-desk/start", headers: COOKIE })
  expect(started.statusCode).toBe(201)
  lead = started.json().paneId
  desk = started.json().workspaceId
  engine.snap?.agents.push({ paneId: lead, tabId: "w1:t9", workspaceId: desk, name: "Got6", agentType: "claude", status: "idle", sessionId: "s-lead", cwd: path.join(root, "spaces", "lead-desk") })
  await poller.tick()
})
afterEach(async () => {
  await app.close()
})

const post = (url: string, payload: object) => app.inject({ method: "POST", url, headers: { ...COOKIE, "content-type": "application/json" }, payload: JSON.stringify(payload) })
const say = (text: string) => post("/api/messages", { paneId: lead, text })
const handover = () => post(`/api/agents/${encodeURIComponent(lead)}/handover`, { expectName: "Got6" })
const choose = (choice: string) => post(`/api/agents/${encodeURIComponent(lead)}/handover/choice`, { choice })
const typed = (): string[] => engine.prompts.filter(([pane]) => pane === lead).map(([, text]) => text)
const first = (): string => typed().find((text) => text.startsWith(TAKEOVER_LINE)) ?? ""
const leadNotes = () => store.notes().filter((note) => note.paneId === lead)
const line = (): NoteHandover | undefined => leadNotes().find((note) => note.shift === true)?.handover
// What the Lead only phone shows, oldest first.
const phone = (): string[] => phoneMessages([...store.all(), ...store.notes()].sort((a, b) => (a.at < b.at ? -1 : 1)), desk).map((row) => row.text)

test("a good handover: nothing in the chat, the notebook kept, the quiet rule last in the first message", async () => {
  await say("How is the parser?")
  await pushReply(events, lead, "Done.", "s-lead")
  const before = phone()
  expect((await handover()).statusCode).toBe(202)
  await pushReply(events, lead, NOTEBOOK, "s-lead")
  // Not shown or chimed even before the new session starts.
  expect(store.all().at(-1)).toMatchObject({ kind: "reply", text: NOTEBOOK, quiet: true })
  await poller.tick()
  expect(notebooks.files.get(lead)).toBe(NOTEBOOK)
  expect(line()).not.toHaveProperty("issue")
  expect(leadNotes().filter((note) => note.handover?.kind !== "ask" && !isGoodRestart(note))).toEqual([])
  expect(first()).toContain(NOTEBOOK)
  expect(first()).toContain(QUIET_START)
  expect(first()).not.toContain("got no answer")
  expect(phone()).toEqual(before)
  // The quiet answer to it stays hidden; a real one shows.
  await pushReply(events, lead, "(quiet)", "s-lead")
  expect(phone()).toEqual(before)
  await pushReply(events, lead, "CI failed on main. Retry it?", "s-lead")
  expect(phone()).toEqual([...before, "CI failed on main. Retry it?"])
})

test("an owner message typed during the handover goes once, after the first message, and its answer shows", async () => {
  await handover()
  expect((await say("Also check the docs.")).json()).toEqual({ held: true })
  await pushReply(events, lead, NOTEBOOK, "s-lead")
  await poller.tick()
  await poller.tick()
  expect(typed().filter((text) => text.includes("Also check the docs."))).toHaveLength(1)
  expect(typed().at(-1)).toContain("Also check the docs.")
  expect(first()).toContain("Messages the owner sends after this one get an answer as usual")
  await pushReply(events, lead, "The docs are fine.", "s-lead")
  expect(ownerMessages(store.all()).at(-1)).toMatchObject({ kind: "reply", text: "The docs are fine." })
})

test("an owner message left without an answer is in the first message", async () => {
  await say("Did the release go out?")
  await handover()
  await pushReply(events, lead, NOTEBOOK, "s-lead")
  await poller.tick()
  expect(first()).toContain("Answer it now if it still needs one:\n\nDid the release go out?")
})

test("another agent's handover has no quiet rule and its notebook reply is not kept quiet", async () => {
  await post(`/api/agents/${encodeURIComponent("w1:p1")}/handover`, { expectName: "alpha" })
  await pushReply(events, "w1:p1", NOTEBOOK, "s-1")
  await poller.tick()
  const message = engine.prompts.find(([pane, text]) => pane === "w1:p1" && text.startsWith(TAKEOVER_LINE))?.[1]
  expect(message).toContain(NOTEBOOK)
  expect(message).not.toContain(QUIET_START)
  expect(store.all().find((entry) => "text" in entry && entry.text === NOTEBOOK)).not.toHaveProperty("quiet")
})

test("a notebook that was cut shows no line; the issue stays on the note, which still folds its messages", async () => {
  await handover()
  await pushReply(events, lead, `## Decisions\n${"x".repeat(MAX_NOTEBOOK_LENGTH)}\n## Current state\nDocs next.`, "s-lead")
  await poller.tick()
  expect(line()?.issue).toBe("cut")
  expect(first()).toContain("## Current state\nDocs next.")
  expect(line()?.foldIds).toHaveLength(3)
  expect(phone()).toEqual([])
})

test("a reply that is no notebook (an error, an answer) stays in the chat and shows a line", async () => {
  await handover()
  await pushReply(events, lead, "API Error: overloaded", "s-lead")
  await poller.tick()
  expect(line()?.issue).toBe("odd")
  const reply = store.all().find((entry) => "text" in entry && entry.text === "API Error: overloaded")
  expect(reply).not.toHaveProperty("quiet")
  expect(foldedReplyIds(store.notes()).has(reply?.id ?? "")).toBe(false)
  expect(phone()).toHaveLength(2)
})

test("no notebook in time, then go: the line says an older one or none was used; a late one is as good as any", async () => {
  const late = async (old: string | null, reply: string | null): Promise<NoteHandover | undefined> => {
    if (old !== null) await notebooks.write(lead, old)
    await handover()
    ahead = 61_000
    await poller.tick()
    ahead = 0
    expect(leadNotes().at(-1)?.text).toContain("did not reply with its notebook in time")
    if (reply !== null) await pushReply(events, lead, reply, "s-lead")
    expect((await choose("go")).statusCode).toBeLessThan(300)
    return leadNotes().findLast((note) => note.shift === true)?.handover
  }
  expect((await late(null, null))?.issue).toBe("none")
  engine.snap?.agents.forEach((agent) => (agent.status = "idle"))
  await poller.tick()
  expect((await late("## Goal\nOld.", null))?.issue).toBe("old")
  await poller.tick()
  expect(await late(null, NOTEBOOK)).not.toHaveProperty("issue")
})

test("a notebook that cannot be saved ends the handover with a line, in time or late, and typed text goes to the old session", async () => {
  notebooks.write = async () => Promise.reject(new Error("disk full"))
  await handover()
  await say("Still there?")
  await pushReply(events, lead, NOTEBOOK, "s-lead")
  await poller.tick()
  expect(leadNotes().at(-1)?.text).toBe("The handover failed; Got6 keeps its session.")
  expect(typed().at(-1)).toContain("Still there?")
  await pushReply(events, lead, "Yes.", "s-lead")
  await handover()
  ahead = 61_000
  await poller.tick()
  ahead = 0
  await pushReply(events, lead, NOTEBOOK, "s-lead")
  await choose("go")
  expect(leadNotes().at(-1)?.text).toBe("The handover failed; Got6 keeps its session.")
  expect(engine.fresh).toEqual([])
})

test("a fresh start that fails, or a first message that does not get through, shows a line", async () => {
  engine.freshResult = { ok: false, error: "failed", detail: "no" }
  await handover()
  await pushReply(events, lead, NOTEBOOK, "s-lead")
  await poller.tick()
  expect(leadNotes().at(-1)?.text).toBe("The handover failed; Got6 keeps its session.")
  engine.freshResult = { ok: true }
  await handover()
  await pushReply(events, lead, NOTEBOOK, "s-lead")
  engine.promptResult = { ok: false, error: "failed", detail: "gone" }
  await poller.tick()
  expect(leadNotes().some((note) => note.text.startsWith("The notebook did not reach Got6's new session. Its notebook is in the menu on its avatar"))).toBe(true)
})

const base = { workspaceId: "w", paneId: "l", agentName: "Got6", agentType: "claude" }
const at = (n: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString()
const owner = (n: number, text: string, extra: object = {}): Message => ({ ...base, kind: "prompt", id: `p${n}`, at: at(n), text, queued: false, ...extra }) as Message
const reply = (n: number, text: string): Message => ({ ...base, kind: "reply", id: `r${n}`, at: at(n), text, transcriptPath: "" }) as Message

test("unanswered: after the last shown reply, without a reaction; not Got6's own prompts or another pane's", () => {
  const messages = [owner(1, "old"), reply(2, "yes"), owner(3, "open"), reply(4, "(quiet)"), owner(5, "thanks"), owner(6, "x", { system: true }), owner(7, "y", { source: "got6", noteKind: "wake" }), owner(8, "z", { paneId: "other" })]
  expect(unansweredByLead(messages, [{ messageId: "p5", emoji: "👍", at: at(5) }], "l").map((message) => message.text)).toEqual(["open"])
  expect(unansweredByLead([owner(1, "on it")], [{ messageId: "p1", emoji: "👀", at: at(2) }], "l").map((message) => message.text)).toEqual(["on it"])
  expect(unansweredByLead([owner(1, "a"), reply(2, "b")], [], "l")).toEqual([])
})

test("the start rule lists at most three messages, each cut, and only from before the handover", () => {
  const messages = [1, 2, 3, 4].map((n) => owner(n, `m${n} ${"😀".repeat(600)}`))
  const text = leadQuietStart([...messages, reply(9, "API Error"), owner(10, "later")], [], "l", at(9))
  expect(text).not.toContain("m1 ")
  expect(text).not.toContain("later")
  expect(text.split("[cut]")).toHaveLength(4)
  expect(NOTEBOOK_ASK).not.toContain("(quiet)")
})

test("the start rule lists an owner message of the same millisecond as the handover", () => {
  expect(leadQuietStart([owner(9, "same moment")], [], "l", at(9))).toContain("same moment")
})
