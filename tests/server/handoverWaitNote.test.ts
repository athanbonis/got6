import { rm } from "node:fs/promises"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { NOTEBOOK_ASK, TAKEOVER_LINE } from "../../src/server/handover/handoverText.js"
import { memoryNotebooks } from "../../src/server/handover/notebooks.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import type { AgentPrs } from "../../src/server/prs/agentPrs.js"
import type { GhRunner } from "../../src/server/core/gh.js"
import type { GitRunner } from "../../src/server/core/git.js"
import { isGhCommentWrite } from "../../src/server/prs/postedComments.js"
import { sessionHeaders } from "./session.js"
import { fakeEngine, type FakeEngine, fakeEvents, type FakeEvents, pushReply, sampleSnapshot } from "./fakes.js"
import { tempDir } from "./tempDir.js"

// The handover note Got6 builds for a waiting agent, through the app with the fake engine, a fake git and a fake gh.

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const json = { ...COOKIE, "content-type": "application/json" }
const PR_URL = "https://github.com/o/r/pull/7"

let dir: string
let store: Store
let engine: FakeEngine
let events: FakeEvents
let poller: Poller
let notebooks: ReturnType<typeof memoryNotebooks>
let app: FastifyInstance
let ghCalls: string[][]

const view = JSON.stringify({
  number: 7,
  state: "OPEN",
  mergeable: "MERGEABLE",
  statusCheckRollup: [{ __typename: "CheckRun", name: "build", status: "IN_PROGRESS", conclusion: "" }],
  comments: [
    { author: { login: "george" }, body: "Please add a test", createdAt: "2026-12-01T00:00:00Z", url: `${PR_URL}#issuecomment-20` },
    { author: { login: "me" }, body: "Added one in abc1234", createdAt: "2026-12-01T00:05:00Z", url: `${PR_URL}#issuecomment-21` },
  ],
  reviews: [],
})
const inline = JSON.stringify([
  { id: 10, user: { login: "george" }, body: "Rename this", created_at: "2026-12-01T00:01:00Z" },
  { id: 11, in_reply_to_id: 10, user: { login: "me" }, body: "Renamed", created_at: "2026-12-01T00:06:00Z" },
])

async function setup(options: { buildFails?: boolean } = {}): Promise<void> {
  engine = fakeEngine(sampleSnapshot())
  events = fakeEvents()
  poller = createPoller(engine, store)
  await poller.tick()
  notebooks = memoryNotebooks()
  ghCalls = []
  const gh: GhRunner = async (args) => {
    ghCalls.push(args)
    if (options.buildFails) throw new Error("gh down")
    const stdout = args[0] === "pr" ? view : args[0] === "api" ? inline : ""
    return { code: 0, stdout, stderr: "", missing: false }
  }
  const git: GitRunner = async (_cwd, args) => {
    if (options.buildFails) throw new Error("git down")
    const out: Record<string, string> = { "rev-parse": "fix/parser\n", log: "abc1234 Fix the parser\n", status: " M notes.md\n", "rev-list": "0\n" }
    const stdout = out[args[0] as string]
    return stdout === undefined ? { code: 1, stdout: "", stderr: "" } : { code: 0, stdout, stderr: "" }
  }
  const agentPrs: AgentPrs = { refresh: () => undefined, get: (cwd) => (cwd === "C:/work/alpha" ? { number: 7, title: "Fix the parser", url: PR_URL, isDraft: false } : undefined), needsSignIn: () => false, idle: () => Promise.resolve() }
  const posted = new Set(["issuecomment-21", "discussion_r11"])
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, replies: { events }, notebooks, git, prStatusGh: gh, agentPrs, prPosted: { has: (ref) => posted.has(ref) } })
}

beforeEach(async () => {
  dir = await tempDir("got6-waitnote-")
  store = await openStore(dir)
  await setup()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const handover = () => app.inject({ method: "POST", url: `/api/agents/${encodeURIComponent("w1:p1")}/handover`, headers: json, payload: JSON.stringify({ expectName: "alpha" }) })
const sendText = (text: string) => app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p1", text } })
const sentTexts = (): string[] => engine.prompts.map(([, text]) => text)

// The build runs off the guard; a few polls take it.
async function settle(): Promise<void> {
  for (let tries = 0; tries < 50 && engine.fresh.length === 0 && !sentTexts().includes(NOTEBOOK_ASK); tries++) {
    await poller.tick()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

async function lastTurn(prompt: string, reply: string): Promise<void> {
  expect((await sendText(prompt)).statusCode).toBe(200)
  await pushReply(events, "w1:p1", reply, "s-1")
}

test("an agent waiting on CI hands over with the note built by code: no notebook turn, one first message", async () => {
  await lastTurn("Fix the parser and merge when green.", `Pushed and replied to george. CI runs on ${PR_URL}.\n(running)`)
  const before = sentTexts().length
  expect((await handover()).statusCode).toBe(202)
  // Nothing goes to the old session.
  expect(sentTexts()).toHaveLength(before)
  expect(store.notes().map((note) => note.text)).toContainEqual(expect.stringContaining("Got6 writes its notebook from its plan, git and PR state"))
  await settle()

  expect(sentTexts()).not.toContain(NOTEBOOK_ASK)
  expect(engine.fresh).toEqual([["w1:p1", null]])
  const first = sentTexts().slice(before)
  expect(first).toHaveLength(1)
  expect(first[0]?.startsWith(TAKEOVER_LINE)).toBe(true)
  expect(first[0]).toContain("Waiting for a CI run or job")
  expect(first[0]).toContain("Branch: fix/parser, head abc1234 Fix the parser")
  expect(first[0]).toContain(" M notes.md")
  expect(first[0]).toContain(`${PR_URL}: pr: open #7, mergeable, review none, ci pending 0/1`)
  expect(first[0]).toContain("> Fix the parser and merge when green.")
  expect(notebooks.files.get("w1:p1")).toContain("## Current state")
  expect(store.notes().find((note) => note.shift === true)?.handover?.kind).toBe("handover")
})

test("no duplicate reply after a handover: answered comments are marked and the handover itself posts nothing", async () => {
  await lastTurn("Answer george's comments, then wait for CI.", "Replied to both comments; CI runs.\n(running)")
  await handover()
  await settle()
  const first = sentTexts().at(-1) ?? ""
  expect(first).toMatch(/george \(issuecomment-20\): "Please add a test" — already replied \(issuecomment-21\); do not reply again/)
  expect(first).toMatch(/george \(discussion_r10\): "Rename this" — already replied \(discussion_r11\); do not reply again/)
  expect(first).toContain('A comment marked "already replied" has your reply: never post it again.')
  // The handover only read the PR; nothing was posted.
  expect(ghCalls.some((call) => call.join(" ").startsWith("pr view 7 --repo o/r"))).toBe(true)
  // Got6's status reads use GraphQL queries; any mutation, comment or review would be a post.
  const posts = ghCalls.filter((call) => (call[1] === "graphql" ? call.join(" ").includes("mutation") : isGhCommentWrite(`gh ${call.join(" ")}`)))
  expect(posts).toEqual([])
  // Later polls send nothing more.
  const sent = sentTexts().length
  await poller.tick()
  expect(sentTexts()).toHaveLength(sent)
  expect(engine.fresh).toHaveLength(1)
})

test("an agent mid-work keeps the notebook it writes itself", async () => {
  await lastTurn("Fix the parser.", "Fixed the lexer; the parser is next.")
  await handover()
  expect(sentTexts().at(-1)).toBe(NOTEBOOK_ASK)
  expect(engine.fresh).toEqual([])
})

test("a message sent after the waiting reply makes it unclear, so the agent is asked", async () => {
  await lastTurn("Fix the parser.", "CI runs.\n(running)")
  expect((await sendText("Also update the docs.")).statusCode).toBe(200)
  await handover()
  expect(sentTexts().at(-1)).toBe(NOTEBOOK_ASK)
})

test("a note that cannot be built falls back to asking the agent, once", async () => {
  await app.close()
  await setup({ buildFails: true })
  await lastTurn("Fix the parser.", "CI runs.\n(running)")
  await handover()
  await settle()
  expect(sentTexts().filter((text) => text === NOTEBOOK_ASK)).toHaveLength(1)
  expect(engine.fresh).toEqual([])
  expect(store.notes().map((note) => note.text)).toContainEqual(expect.stringContaining("Got6 could not build alpha's notebook"))
})
