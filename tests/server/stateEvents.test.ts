import { mkdtemp, rm } from "node:fs/promises"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { changesState, createChangeCheck, createStateEvents, DESK_OWNER, EVENTS_ROUTE } from "../../src/server/http/stateEvents.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { fakeEngine, sampleSnapshot, withStatus, type FakeEngine } from "./fakes.js"

const KEY = "session-key-123"

let dir: string
let store: Store
let engine: FakeEngine
let poller: Poller
let app: FastifyInstance
let events: ReturnType<typeof createStateEvents>
let port: number

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-events-"))
  store = await openStore(dir)
  engine = fakeEngine(sampleSnapshot())
  poller = createPoller(engine, store)
  await poller.tick()
  events = createStateEvents({ maxStreams: 2, coalesceMs: 1 })
  const spaceHomes = await openSpaceHomes(dir)
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: "t", webRoot: null, stateEvents: events })
  await app.listen({ host: "127.0.0.1", port: 0 })
  const address = app.server.address()
  port = typeof address === "object" && address !== null ? address.port : 0
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

// What an EventSource on the app's own page sends: the cookie and Fetch Metadata, no app header.
function streamHeaders(): Record<string, string> {
  return { host: `127.0.0.1:${port}`, cookie: `hc_key=${KEY}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", accept: "text/event-stream" }
}

interface Opened {
  status: number
  versions: number[]
  ended: Promise<void>
  close(): void
}

function openStream(headers = streamHeaders()): Promise<Opened> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: EVENTS_ROUTE, headers }, (res) => {
      const versions: number[] = []
      let buffer = ""
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => {
        buffer += chunk
        for (const match of buffer.matchAll(/event: changed\ndata: (\d+)\n\n/g)) versions.push(Number(match[1]))
        buffer = buffer.slice(buffer.lastIndexOf("\n\n") + 2)
      })
      const ended = new Promise<void>((done) => res.on("close", () => done()))
      resolve({ status: res.statusCode ?? 0, versions, ended, close: () => req.destroy() })
    })
    req.on("error", reject)
  })
}

test("a saved message sends a changed event with a higher version", async () => {
  const stream = await openStream()
  expect(stream.status).toBe(200)
  await expect.poll(() => stream.versions.length).toBe(1)
  const first = stream.versions[0]
  await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "hi", transcriptPath: "" })
  await expect.poll(() => stream.versions.length).toBe(2)
  expect(stream.versions[1]).toBeGreaterThan(first)
  stream.close()
})

test("a changed agent status sends an event; an unchanged tick does not", async () => {
  // The first tick the app sees is new to it.
  await poller.tick()
  await new Promise((done) => setTimeout(done, 30))
  const stream = await openStream()
  await expect.poll(() => stream.versions.length).toBe(1)
  await poller.tick()
  await new Promise((done) => setTimeout(done, 30))
  expect(stream.versions).toHaveLength(1)
  engine.snap = withStatus(sampleSnapshot(), "w1:p1", "working")
  await poller.tick()
  await expect.poll(() => stream.versions.length).toBe(2)
  stream.close()
})

test("a successful API change sends an event", async () => {
  const stream = await openStream()
  await expect.poll(() => stream.versions.length).toBe(1)
  const res = await app.inject({ method: "PUT", url: "/api/read-state", headers: { host: "127.0.0.1:4517", origin: "http://127.0.0.1:4517", "sec-fetch-site": "same-origin", "x-standup": "1", cookie: `hc_key=${KEY}` }, payload: { seen: {} } })
  expect(res.statusCode).toBeLessThan(400)
  await expect.poll(() => stream.versions.length).toBe(2)
  stream.close()
})

test("the stream is refused without the cookie, on another Host, or from another site", async () => {
  const base = { host: "127.0.0.1:4517", cookie: `hc_key=${KEY}`, "sec-fetch-site": "same-origin" }
  const refused = [
    { ...base, cookie: "" },
    { ...base, cookie: "hc_key=wrong" },
    { ...base, host: "evil.example:4517" },
    { ...base, "sec-fetch-site": "cross-site" },
    { ...base, "sec-fetch-site": "same-site" },
    { ...base, origin: "http://127.0.0.1:9999" },
    // No Fetch Metadata and no app header: nothing shows it came from the app's own page.
    { host: base.host, cookie: base.cookie },
  ]
  for (const headers of refused) expect((await app.inject({ method: "GET", url: EVENTS_ROUTE, headers })).statusCode).toBe(403)
  expect(events.open()).toHaveLength(0)
})

test("the header is waived for the stream only", async () => {
  const res = await app.inject({ method: "GET", url: "/api/state", headers: { host: "127.0.0.1:4517", cookie: `hc_key=${KEY}`, "sec-fetch-site": "same-origin" } })
  expect(res.statusCode).toBe(403)
})

test("open streams are capped, and a closed one frees its place", async () => {
  const one = await openStream()
  const two = await openStream()
  expect([one.status, two.status]).toEqual([200, 200])
  expect((await openStream()).status).toBe(503)
  one.close()
  await expect.poll(() => events.open().length).toBe(1)
  const three = await openStream()
  expect(three.status).toBe(200)
  two.close()
  three.close()
})

test("one device can't use up the streams of the desk or of other devices", async () => {
  const own = createStateEvents({ maxStreams: 3, maxDeviceStreams: 2 })
  const bare = Fastify()
  own.register(bare, (request) => String(request.headers["x-owner"]))
  await bare.listen({ host: "127.0.0.1", port: 0 })
  const at = (bare.server.address() as { port: number }).port
  const opened: http.ClientRequest[] = []
  const open = (owner: string): Promise<number> =>
    new Promise((resolve, reject) => {
      const req = http.get({ host: "127.0.0.1", port: at, path: EVENTS_ROUTE, headers: { "x-owner": owner } }, (res) => {
        res.resume()
        res.on("error", () => undefined)
        resolve(res.statusCode ?? 0)
      })
      req.on("error", reject)
      opened.push(req)
    })
  try {
    expect([await open("a"), await open("a"), await open("a")]).toEqual([200, 200, 503])
    expect([await open("b"), await open("b")]).toEqual([200, 503])
    expect(await open(DESK_OWNER)).toBe(200)
  } finally {
    await bare.close()
    for (const req of opened) req.destroy()
  }
})

test("streams close by owner", async () => {
  const stream = await openStream()
  await expect.poll(() => events.open()).toEqual([{ id: expect.any(Number), owner: DESK_OWNER }])
  expect(events.closeOwner("some-device")).toBe(0)
  expect(events.closeOwner(DESK_OWNER)).toBe(1)
  await stream.ended
  expect(events.open()).toHaveLength(0)
})

test("change check and which requests change state", () => {
  const check = createChangeCheck()
  expect([check("a"), check("a"), check("b"), check("a")]).toEqual([true, false, true, true])
  expect(changesState("POST", "/api/messages", 200)).toBe(true)
  expect(changesState("GET", "/api/state", 200)).toBe(false)
  expect(changesState("POST", "/api/messages", 400)).toBe(false)
  expect(changesState("POST", undefined, 200)).toBe(false)
  expect(changesState("POST", "/", 200)).toBe(false)
})
