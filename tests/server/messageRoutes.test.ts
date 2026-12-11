import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openReadState } from "../../src/server/messages/readState.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import type { Message } from "../../src/shared/types.js"
import { fakeEngine } from "./fakes.js"
import { pageHeaders, sessionHeaders } from "./session.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const BASE = Date.UTC(2026, 0, 1)
const COUNT = 260
const OLD_NEEDLE = "the quartz migration plan"

let dir: string
let app: FastifyInstance

function at(index: number): string {
  return new Date(BASE + index * 1000).toISOString()
}

// Message 1 is neither its pane's first nor its latest, so only paging or search can reach it.
function stored(index: number): Message {
  const text = index === 1 ? OLD_NEEDLE : `reply ${index}`
  return { id: `m${index}`, kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", at: at(index), text, transcriptPath: "" }
}

async function start(): Promise<void> {
  const lines = Array.from({ length: COUNT }, (_, index) => JSON.stringify(stored(index))).join("\n")
  await writeFile(path.join(dir, "messages.jsonl"), `${lines}\n`)
  const store = await openStore(dir)
  const engine = fakeEngine()
  const poller = createPoller(engine, store)
  await poller.tick()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, readState: await openReadState(dir), sessionKey: KEY, hookToken: "t", webRoot: null })
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "standup-messages-"))
  await start()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const get = (url: string, headers: Record<string, string> = COOKIE) => app.inject({ method: "GET", url, headers })
const putSeen = (seen: unknown) => app.inject({ method: "PUT", url: "/api/read-state", headers: COOKIE, payload: { seen } })

test("the state carries a window, and unread beyond it is still counted", async () => {
  const first = (await get("/api/state")).json()
  expect(first.messages.length).toBeLessThanOrEqual(201)
  expect(first.messages.some((message: Message) => message.id === "m1")).toBe(false)
  // No read state yet: everything but the newest 200 counts as read.
  expect(first.unread).toEqual({ w1: 200 })
  expect(first.readCutoff).toBe(at(COUNT - 201))
  expect(first.history.spaces).toEqual({ w1: at(COUNT - 200) })
  expect((await putSeen({ w1: at(9) })).statusCode).toBe(204)
  const next = (await get("/api/state")).json()
  expect(next.unread).toEqual({ w1: COUNT - 10 })
  expect(next.readState).toEqual({ w1: at(9) })
  expect(next.messages.length).toBeLessThanOrEqual(201)
})

test("read state survives a restart and never moves back", async () => {
  await putSeen({ w1: at(100) })
  await putSeen({ w1: at(50) })
  await app.close()
  await start()
  expect((await get("/api/state")).json().readState).toEqual({ w1: at(100) })
})

test("read state updates are validated and bounded", async () => {
  expect((await putSeen({ w1: "soon" })).statusCode).toBe(400)
  expect((await putSeen("w1")).statusCode).toBe(400)
  expect((await app.inject({ method: "PUT", url: "/api/read-state", headers: COOKIE, payload: { seen: { w1: "x".repeat(70_000) } } })).statusCode).toBe(413)
  expect((await app.inject({ method: "PUT", url: "/api/read-state", headers: pageHeaders(), payload: { seen: {} } })).statusCode).toBe(403)
})

const postUnread = (payload: Record<string, unknown>, headers: Record<string, string> = COOKIE) => app.inject({ method: "POST", url: "/api/read-state/unread", headers, payload })

test("mark unread moves the read point back to just before a message; the normal update cannot undo it", async () => {
  await putSeen({ w1: at(COUNT - 1) })
  const marked = await postUnread({ spaceId: "w1", beforeMessageId: "m250" })
  expect(marked.statusCode).toBe(200)
  expect(marked.json()).toEqual({ seen: new Date(BASE + 250 * 1000 - 1).toISOString() })
  await putSeen({ w1: at(240) })
  const state = (await get("/api/state")).json()
  expect(state.unread).toEqual({ w1: 10 })
})

test("mark unread without a message leaves the newest agent message unread", async () => {
  await putSeen({ w1: at(COUNT - 1) })
  expect((await postUnread({ spaceId: "w1" })).statusCode).toBe(200)
  expect((await get("/api/state")).json().unread).toEqual({ w1: 1 })
})

test("mark unread never marks anything read", async () => {
  // No read state: the newest 200 are unread already.
  expect((await postUnread({ spaceId: "w1", beforeMessageId: "m250" })).json()).toEqual({ seen: at(COUNT - 201) })
  expect((await get("/api/state")).json().unread).toEqual({ w1: 200 })
})

test("mark unread is validated and needs the session", async () => {
  for (const bad of [{}, { spaceId: "" }, { spaceId: 5 }, { spaceId: "w1", beforeMessageId: 7 }, { spaceId: "x".repeat(201) }]) {
    expect((await postUnread(bad)).statusCode).toBe(400)
  }
  expect((await postUnread({ spaceId: "w1", beforeMessageId: "nope" })).statusCode).toBe(404)
  expect((await postUnread({ spaceId: "w2" })).statusCode).toBe(404)
  expect((await postUnread({ spaceId: "w1" }, pageHeaders())).statusCode).toBe(403)
})

test("pages go back to the beginning without gaps or repeats", async () => {
  const state = (await get("/api/state")).json()
  const oldest: Message = state.messages.find((message: Message) => message.at === state.history.spaces.w1)
  const seen = new Set<string>(state.messages.filter((message: Message) => message.at >= oldest.at).map((message: Message) => message.id))
  let before = oldest.id
  for (;;) {
    const page = (await get(`/api/messages?space=w1&before=${before}&limit=100`)).json()
    for (const message of page.messages) {
      expect(seen.has(message.id)).toBe(false)
      seen.add(message.id)
    }
    if (!page.more) break
    before = page.messages[0].id
  }
  expect(seen.size).toBe(COUNT)
})

test("the page route is validated and needs the session", async () => {
  expect((await get("/api/messages?space=w1&before=nope")).statusCode).toBe(404)
  for (const query of ["limit=0", "limit=201", "limit=abc", "before=", `space=${"x".repeat(201)}`]) {
    expect((await get(`/api/messages?${query}`)).statusCode).toBe(400)
  }
  expect((await get("/api/messages?space=w1", pageHeaders())).statusCode).toBe(403)
  expect((await get("/api/messages?limit=2")).json()).toEqual({ messages: [stored(COUNT - 2), stored(COUNT - 1)], more: true })
})

test("search finds an old message that is not in the state", async () => {
  const res = await get(`/api/search?q=${encodeURIComponent("QUARTZ plan")}`)
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ messages: [stored(1)] })
  const capped = (await get("/api/search?q=reply&limit=5")).json()
  expect(capped.messages.map((message: Message) => message.id)).toEqual(["m259", "m258", "m257", "m256", "m255"])
})

test("the search route is validated and needs the session", async () => {
  for (const query of ["", "q=", "q=%20%20", `q=${"a".repeat(501)}`, "q=x&limit=101", `q=${Array.from({ length: 21 }, (_, i) => `w${i}`).join("+")}`]) {
    expect((await get(`/api/search?${query}`)).statusCode).toBe(400)
  }
  expect((await get("/api/search?q=reply", pageHeaders())).statusCode).toBe(403)
})
