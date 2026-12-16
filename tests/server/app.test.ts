import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { adapterFor } from "../../src/server/engine/adapters.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { buildApp } from "../../src/server/http/app.js"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { createOpenLinks, OPEN_LINK_TTL_MS } from "../../src/server/core/openLinks.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { RECORD_DECISION_LINE } from "../../src/server/spaces/spaceContext.js"
import { openProfile, type Profile } from "../../src/server/settings/profile.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createSubagentTracker, type SubagentTracker } from "../../src/server/engine/subagents.js"
import { createUsageTracker, type UsageTracker } from "../../src/server/usage/usage.js"
import { DELEGATE_INSTRUCTION, REPLY_INSTRUCTION, SUPPORTED_AGENT_TYPES } from "../../src/shared/types.js"
import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import { pageHeaders, sessionHeaders, TEST_HOST } from "./session.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { fakeEngine, sampleSnapshot, type FakeEngine } from "./fakes.js"

const KEY = "session-key-123"
const TOKEN = "hook-token-456"
const COOKIE = sessionHeaders(KEY)
const HOOK = { "x-hook-token": TOKEN }
const SESSION_FIXTURE = path.resolve("tests/fixtures/session.jsonl")
const REPLY_TEXT = "Fixed it. I assumed the old test was wrong.\nShould I also update the docs?"
const KIND = SUPPORTED_AGENT_TYPES[0]
const LONG_TEXT = Array.from({ length: 9 }, (_, i) => `line ${i}`).join("\n")

let dir: string
let store: Store
let engine: FakeEngine
let app: FastifyInstance
let poller: Poller
let spaceHomes: SpaceHomes
let profile: Profile

async function setup(snap: EngineSnapshot | null = sampleSnapshot()): Promise<void> {
  engine = fakeEngine(snap)
  poller = createPoller(engine, store)
  await poller.tick()
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null })
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-app-"))
  store = await openStore(dir)
  spaceHomes = await openSpaceHomes(dir)
  profile = await openProfile(dir, { readGitConfig: async () => "[user]\n  name = Ada Lovelace\n", userName: () => "ada" })
  await setup()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

function postMessage(paneId: string, text: string) {
  return app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId, text } })
}

test("encoded, cased and doubled api paths never skip the session check", async () => {
  const attempts = [
    app.inject({ method: "GET", url: "/%61pi/state" }),
    app.inject({ method: "POST", url: "/%61pi/messages", payload: { paneId: "w1:p1", text: "hi" } }),
    app.inject({ method: "GET", url: "/API/state" }),
    app.inject({ method: "GET", url: "/api//state" }),
    app.inject({ method: "POST", url: "/API/messages", payload: { paneId: "w1:p1", text: "hi" } }),
    app.inject({ method: "POST", url: "/api//messages", payload: { paneId: "w1:p1", text: "hi" } }),
  ]
  for (const res of await Promise.all(attempts)) expect([403, 404]).toContain(res.statusCode)
  expect(engine.prompts).toHaveLength(0)
  expect(store.all()).toHaveLength(0)
})

test("unmatched routes are 404", async () => {
  expect((await app.inject({ method: "GET", url: "/nope", headers: COOKIE })).statusCode).toBe(404)
})

test("a non-local Host header is refused even with a valid cookie", async () => {
  for (const host of ["evil.example", "evil.example:4517", "localhost.evil.example", "127.0.0.1.evil.example"]) {
    const res = await app.inject({ method: "GET", url: "/api/state", headers: { ...COOKIE, host } })
    expect(res.statusCode).toBe(403)
  }
  const hook = await app.inject({ method: "POST", url: "/api/hook/guard", headers: { ...HOOK, host: "evil.example" }, payload: { paneId: "w1:p1", cwd: "C:/work", action: { kind: "edit", path: "a" } } })
  expect(hook.statusCode).toBe(403)
  expect((await app.inject({ method: "GET", url: `/?key=${KEY}`, headers: { host: "evil.example" } })).statusCode).toBe(403)
  for (const host of ["127.0.0.1:4517", "localhost:4517", "localhost"]) {
    const res = await app.inject({ method: "GET", url: "/api/state", headers: sessionHeaders(KEY, host) })
    expect(res.statusCode).toBe(200)
  }
})

test("index sets the cookie with a valid key and refuses otherwise", async () => {
  const ok = await app.inject({ method: "GET", url: `/?key=${KEY}` })
  expect(ok.statusCode).toBe(200)
  expect(ok.headers["content-type"]).toMatch(/text\/html/)
  const cookie = String(ok.headers["set-cookie"])
  expect(cookie).toContain(`hc_key=${KEY}`)
  expect(cookie).toContain("HttpOnly")
  expect(cookie).toContain("SameSite=Strict")
  expect((await app.inject({ method: "GET", url: "/?key=wrong" })).statusCode).toBe(403)
  expect((await app.inject({ method: "GET", url: "/" })).statusCode).toBe(403)
})

type Delivered = { key: string }

// An app whose `got6 open` links land in a list (the owner's browser or console), as main.ts wires them.
function signInApp(time: () => number = Date.now): { app: FastifyInstance; delivered: Delivered[]; used: () => number } {
  const delivered: Delivered[] = []
  let uses = 0
  const signIn = { deliver: (key: string) => void delivered.push({ key }), used: () => void uses++ }
  return { app: buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null, signIn, now: time }), delivered, used: () => uses }
}

function openRequest(target: FastifyInstance, headers: Record<string, string> = { host: TEST_HOST, ...HOOK }, payload: object = {}) {
  return target.inject({ method: "POST", url: "/api/open-request", headers: { ...headers, "content-type": "application/json" }, payload })
}

test("the hook token never yields a sign-in key: the open request answers without one", async () => {
  const { app: gated, delivered } = signInApp()
  try {
    expect((await gated.inject({ method: "POST", url: "/api/open-link", headers: { host: TEST_HOST, ...HOOK } })).statusCode).not.toBe(200)
    const res = await openRequest(gated)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true })
    expect(res.body).not.toMatch(/[0-9a-f]{64}/)
    expect(delivered).toHaveLength(1)
    expect(res.body).not.toContain(delivered[0]?.key)
    expect(JSON.stringify(res.headers)).not.toContain(delivered[0]?.key)
    // Nor is the hook token itself a key or a cookie.
    expect((await gated.inject({ method: "GET", url: `/?key=${TOKEN}`, headers: { host: TEST_HOST } })).statusCode).toBe(403)
    expect((await gated.inject({ method: "GET", url: "/api/state", headers: { ...sessionHeaders(TOKEN), ...HOOK } })).statusCode).toBe(403)
  } finally {
    await gated.close()
  }
})

test("the open request needs the hook token and a local host, and is not there without a sign-in target", async () => {
  const { app: gated, delivered } = signInApp()
  try {
    expect((await openRequest(gated, { host: TEST_HOST })).statusCode).toBe(403)
    expect((await openRequest(gated, { host: TEST_HOST, "x-hook-token": "wrong" })).statusCode).toBe(403)
    expect((await openRequest(gated, COOKIE)).statusCode).toBe(403)
    expect((await openRequest(gated, { host: "evil.example", ...HOOK })).statusCode).toBe(403)
    expect(delivered).toHaveLength(0)
  } finally {
    await gated.close()
  }
  expect([403, 404]).toContain((await openRequest(app)).statusCode)
})

test("a delivered one-time key signs in once, with an HttpOnly SameSite=Strict session cookie, and the use is logged", async () => {
  const { app: gated, delivered, used } = signInApp()
  try {
    await openRequest(gated)
    const key = delivered[0]?.key ?? ""
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    const first = await gated.inject({ method: "GET", url: `/?key=${key}`, headers: { host: TEST_HOST } })
    expect(first.statusCode).toBe(200)
    const cookie = String(first.headers["set-cookie"])
    expect(cookie).toContain(`hc_key=${KEY}`)
    expect(cookie).toContain("HttpOnly")
    expect(cookie).toContain("SameSite=Strict")
    expect(cookie).not.toMatch(/Max-Age|Expires/i)
    expect(used()).toBe(1)
    expect((await gated.inject({ method: "GET", url: `/?key=${key}`, headers: { host: TEST_HOST } })).statusCode).toBe(403)
    expect((await gated.inject({ method: "GET", url: "/api/state", headers: sessionHeaders(key) })).statusCode).toBe(403)
    expect(used()).toBe(1)
  } finally {
    await gated.close()
  }
})

test("a delivered key is dead after a minute", async () => {
  let time = 1_000_000
  const delivered: string[] = []
  const signIn = { deliver: (key: string) => void delivered.push(key), used: () => undefined }
  const gated = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null, signIn, openLinks: createOpenLinks(() => time), now: () => time })
  try {
    await openRequest(gated)
    time += OPEN_LINK_TTL_MS
    expect((await gated.inject({ method: "GET", url: `/?key=${delivered[0] ?? ""}`, headers: { host: TEST_HOST } })).statusCode).toBe(403)
  } finally {
    await gated.close()
  }
})

test("every open request is throttled, and asking for a printed link changes nothing", async () => {
  let time = 1_000_000
  const { app: gated, delivered } = signInApp(() => time)
  try {
    expect((await openRequest(gated)).statusCode).toBe(200)
    expect((await openRequest(gated)).statusCode).toBe(429)
    expect((await openRequest(gated, undefined, { browser: false })).statusCode).toBe(429)
    time += 3000
    expect((await openRequest(gated, undefined, { browser: false })).statusCode).toBe(200)
    expect(delivered).toHaveLength(2)
  } finally {
    await gated.close()
  }
})

test("index accepts a valid session cookie instead of the key, so a reload works", async () => {
  const ok = await app.inject({ method: "GET", url: "/", headers: COOKIE })
  expect(ok.statusCode).toBe(200)
  expect(ok.headers["content-type"]).toMatch(/text\/html/)
  expect((await app.inject({ method: "GET", url: "/", headers: { cookie: "hc_key=wrong" } })).statusCode).toBe(403)
  expect((await app.inject({ method: "GET", url: "/?key=wrong", headers: COOKIE })).statusCode).toBe(200)
  expect((await app.inject({ method: "GET", url: "/?key=wrong", headers: { cookie: "hc_key=wrong" } })).statusCode).toBe(403)
  const foreignHost = await app.inject({ method: "GET", url: "/", headers: { ...COOKIE, host: "evil.example" } })
  expect(foreignHost.statusCode).toBe(403)
})

async function webApp(): Promise<FastifyInstance> {
  const webRoot = path.join(dir, "web")
  await mkdir(path.join(webRoot, "assets"), { recursive: true })
  await writeFile(path.join(webRoot, "index.html"), "<!doctype html><title>built page</title>")
  await writeFile(path.join(webRoot, "assets", "app.js"), "console.log('app')")
  await writeFile(path.join(webRoot, "manifest.webmanifest"), '{"name":"Got6"}')
  await writeFile(path.join(webRoot, "icon-192.png"), "png")
  return buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot })
}

test("a web root serves its index.html at / after the key check", async () => {
  const web = await webApp()
  try {
    const ok = await web.inject({ method: "GET", url: `/?key=${KEY}` })
    expect(ok.statusCode).toBe(200)
    expect(ok.body).toContain("built page")
    expect(String(ok.headers["set-cookie"])).toContain(`hc_key=${KEY}`)
    expect((await web.inject({ method: "GET", url: "/?key=wrong" })).statusCode).toBe(403)
  } finally {
    await web.close()
  }
})

test("static assets need the session cookie and a local Host", async () => {
  const web = await webApp()
  try {
    expect((await web.inject({ method: "GET", url: "/assets/app.js" })).statusCode).toBe(403)
    expect((await web.inject({ method: "GET", url: "/%61ssets/app.js" })).statusCode).toBe(403)
    const ok = await web.inject({ method: "GET", url: "/assets/app.js", headers: COOKIE })
    expect(ok.statusCode).toBe(200)
    expect(ok.body).toBe("console.log('app')")
    const foreign = await web.inject({ method: "GET", url: "/assets/app.js", headers: { ...COOKIE, host: "evil.example" } })
    expect(foreign.statusCode).toBe(403)
    expect((await web.inject({ method: "GET", url: "/assets/missing.js", headers: COOKIE })).statusCode).toBe(404)
    expect((await web.inject({ method: "GET", url: "/api/state", headers: COOKIE })).statusCode).toBe(200)
    const script = { host: TEST_HOST, cookie: `hc_key=${KEY}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" }
    expect((await web.inject({ method: "GET", url: "/assets/app.js", headers: script })).statusCode).toBe(200)
    const opened = { host: TEST_HOST, cookie: `hc_key=${KEY}`, "sec-fetch-site": "none", "sec-fetch-mode": "navigate" }
    expect((await web.inject({ method: "GET", url: "/assets/app.js", headers: opened })).statusCode).toBe(200)
    expect((await web.inject({ method: "GET", url: "/assets/app.js", headers: { ...script, "sec-fetch-site": "same-site" } })).statusCode).toBe(403)
  } finally {
    await web.close()
  }
})

test("the install manifest and icons load without the cookie, everything else stays signed in", async () => {
  const web = await webApp()
  try {
    // What a browser sends when it fetches the manifest: no cookie.
    const bare = { host: TEST_HOST, origin: `http://${TEST_HOST}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" }
    const manifest = await web.inject({ method: "GET", url: "/manifest.webmanifest", headers: bare })
    expect(manifest.statusCode).toBe(200)
    expect(String(manifest.headers["content-type"])).toMatch(/^application\/manifest\+json/)
    expect(manifest.json()).toEqual({ name: "Got6" })
    expect((await web.inject({ method: "GET", url: "/icon-192.png", headers: { host: TEST_HOST } })).statusCode).toBe(200)
    expect((await web.inject({ method: "GET", url: "/manifest.webmanifest", headers: { host: "evil.example" } })).statusCode).toBe(403)
    expect((await web.inject({ method: "POST", url: "/manifest.webmanifest", headers: bare })).statusCode).not.toBe(200)
    // Nothing else opened up.
    expect((await web.inject({ method: "GET", url: "/api/state", headers: { ...bare, "x-standup": "1" } })).statusCode).toBe(403)
    expect((await web.inject({ method: "GET", url: "/api/state", headers: sessionHeaders("wrong") })).statusCode).toBe(403)
    expect((await web.inject({ method: "GET", url: "/assets/app.js", headers: bare })).statusCode).toBe(403)
    expect((await web.inject({ method: "GET", url: "/", headers: bare })).statusCode).toBe(403)
    expect((await web.inject({ method: "GET", url: "/manifest.webmanifest/../api/state", headers: bare })).statusCode).not.toBe(200)
    expect((await web.inject({ method: "GET", url: "/api/state", headers: COOKIE })).statusCode).toBe(200)
  } finally {
    await web.close()
  }
})

test("without a web build the install files are not served", async () => {
  expect((await app.inject({ method: "GET", url: "/manifest.webmanifest", headers: { host: TEST_HOST } })).statusCode).not.toBe(200)
})

function expectSignedOutPage(res: { statusCode: number; headers: Record<string, unknown>; body: string }): void {
  expect(res.statusCode).toBe(403)
  expect(String(res.headers["content-type"])).toMatch(/^text\/html/)
  expect(res.body).toContain(SIGNED_OUT_TEXT)
  expect(res.body).not.toMatch(/<script|session-key|hook-token/i)
}

function expectNoFraming(res: { headers: Record<string, unknown> }): void {
  expect(res.headers["x-frame-options"]).toBe("DENY")
  const csp = String(res.headers["content-security-policy"])
  expect(csp).toContain("frame-ancestors 'none'")
  expect(csp).toContain("script-src 'self';")
  expect(csp).not.toContain("huggingface")
  expect(csp).toContain("object-src 'none'")
}

test("a refused page or static navigation gets a short signed-out page, not JSON", async () => {
  expectSignedOutPage(await app.inject({ method: "GET", url: "/?key=wrong", headers: { host: TEST_HOST } }))
  expectSignedOutPage(await app.inject({ method: "GET", url: "/", headers: { host: TEST_HOST, "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" } }))
  const web = await webApp()
  try {
    expectSignedOutPage(await web.inject({ method: "GET", url: "/assets/app.js", headers: { host: TEST_HOST, "sec-fetch-site": "none", "sec-fetch-mode": "navigate" } }))
  } finally {
    await web.close()
  }
  const api = await app.inject({ method: "GET", url: "/api/state", headers: sessionHeaders("nope") })
  expect(api.statusCode).toBe(403)
  expect(api.json()).toEqual({ error: "forbidden" })
})

test("the page and static files can never be framed", async () => {
  expectNoFraming(await app.inject({ method: "GET", url: `/?key=${KEY}`, headers: { host: TEST_HOST } }))
  expectNoFraming(await app.inject({ method: "GET", url: "/", headers: COOKIE }))
  expectNoFraming(await app.inject({ method: "GET", url: "/?key=wrong", headers: { host: TEST_HOST } }))
  expectNoFraming(await app.inject({ method: "GET", url: "/", headers: { ...COOKIE, "sec-fetch-site": "same-site" } }))
  const web = await webApp()
  try {
    expectNoFraming(await web.inject({ method: "GET", url: `/?key=${KEY}`, headers: { host: TEST_HOST } }))
    expectNoFraming(await web.inject({ method: "GET", url: "/assets/app.js", headers: COOKIE }))
    expectNoFraming(await web.inject({ method: "GET", url: "/assets/app.js", headers: { host: TEST_HOST } }))
  } finally {
    await web.close()
  }
})

test("api needs the session cookie", async () => {
  expect((await app.inject({ method: "GET", url: "/api/state", headers: pageHeaders() })).statusCode).toBe(403)
  const wrong = await app.inject({ method: "GET", url: "/api/state", headers: sessionHeaders("nope") })
  expect(wrong.statusCode).toBe(403)
  expect((await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).statusCode).toBe(200)
})

test("a request from another local port is refused even with the right cookie", async () => {
  const otherPort = { ...COOKIE, origin: "http://127.0.0.1:8000" }
  expect((await app.inject({ method: "POST", url: "/api/messages", headers: otherPort, payload: { paneId: "w1:p1", text: "hi" } })).statusCode).toBe(403)
  expect((await app.inject({ method: "GET", url: "/api/state", headers: otherPort })).statusCode).toBe(403)
  const sameSite = { ...COOKIE, "sec-fetch-site": "same-site" }
  expect((await app.inject({ method: "POST", url: "/api/messages", headers: sameSite, payload: { paneId: "w1:p1", text: "hi" } })).statusCode).toBe(403)
  expect((await app.inject({ method: "GET", url: "/api/state", headers: sameSite })).statusCode).toBe(403)
  expect(engine.prompts).toHaveLength(0)
  expect(store.all()).toHaveLength(0)
})

test("a state-changing request with neither Origin nor Sec-Fetch-Site is refused", async () => {
  const { origin: _origin, "sec-fetch-site": _site, ...bare } = COOKIE
  expect((await app.inject({ method: "POST", url: "/api/messages", headers: bare, payload: { paneId: "w1:p1", text: "hi" } })).statusCode).toBe(403)
  expect((await app.inject({ method: "GET", url: "/api/state", headers: bare })).statusCode).toBe(200)
  expect(engine.prompts).toHaveLength(0)
})

test("api requests without the app header are refused", async () => {
  const { "x-standup": _header, ...noHeader } = COOKIE
  expect((await app.inject({ method: "GET", url: "/api/state", headers: noHeader })).statusCode).toBe(403)
  expect((await app.inject({ method: "POST", url: "/api/messages", headers: noHeader, payload: { paneId: "w1:p1", text: "hi" } })).statusCode).toBe(403)
  expect((await app.inject({ method: "GET", url: "/api/state", headers: { ...COOKIE, "x-standup": "0" } })).statusCode).toBe(403)
  expect(engine.prompts).toHaveLength(0)
})

test("a same-origin request from the page still works", async () => {
  const sent = await postMessage("w1:p1", "hello")
  expect(sent.statusCode).toBe(200)
  expect(engine.prompts).toHaveLength(1)
})

test("localhost and 127.0.0.1 both work when Origin matches the Host used", async () => {
  for (const host of ["127.0.0.1:4517", "localhost:4517"]) {
    const res = await app.inject({ method: "PUT", url: "/api/agents/w1:p1/delegate", headers: sessionHeaders(KEY, host), payload: { on: true } })
    expect(res.statusCode).toBe(204)
  }
  const crossed = await app.inject({ method: "PUT", url: "/api/agents/w1:p1/delegate", headers: { ...sessionHeaders(KEY, "localhost:4517"), origin: "http://127.0.0.1:4517" }, payload: { on: true } })
  expect(crossed.statusCode).toBe(403)
})

test("the first load with ?key= and a reload with the cookie work as navigations", async () => {
  const first = await app.inject({ method: "GET", url: `/?key=${KEY}`, headers: { host: TEST_HOST, "sec-fetch-site": "none", "sec-fetch-mode": "navigate" } })
  expect(first.statusCode).toBe(200)
  for (const site of ["none", "same-origin"]) {
    const reload = await app.inject({ method: "GET", url: "/", headers: { host: TEST_HOST, cookie: `hc_key=${KEY}`, "sec-fetch-site": site, "sec-fetch-mode": "navigate" } })
    expect(reload.statusCode).toBe(200)
  }
  const fromOtherPort = await app.inject({ method: "GET", url: `/?key=${KEY}`, headers: { host: TEST_HOST, "sec-fetch-site": "same-site", "sec-fetch-mode": "navigate" } })
  expect(fromOtherPort.statusCode).toBe(403)
  const apiNavigation = await app.inject({ method: "GET", url: "/api/state", headers: { ...COOKIE, "sec-fetch-site": "none", "sec-fetch-mode": "navigate" } })
  expect(apiNavigation.statusCode).toBe(403)
})

test("hook routes need neither the app header nor a same-origin request", async () => {
  const res = await app.inject({ method: "POST", url: "/api/hook/guard", headers: { ...HOOK, origin: "http://127.0.0.1:8000", "sec-fetch-site": "cross-site" }, payload: { paneId: "w1:p1", cwd: "C:/work", action: { kind: "edit", path: "a" } } })
  expect(res.statusCode).toBe(204)
})

test("the old reply, prompt, helper, usage and diagnostics hook routes are gone", async () => {
  for (const route of ["stop", "prompt", "subagent", "usage"]) expect((await app.inject({ method: "POST", url: `/api/hook/${route}`, headers: HOOK, payload: { paneId: "w1:p1" } })).statusCode).not.toBeLessThan(403)
  expect((await app.inject({ method: "GET", url: "/api/hook/diagnostics", headers: HOOK })).statusCode).not.toBeLessThan(403)
})

test("state lists spaces and agents", async () => {
  const res = await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })
  const state = res.json()
  expect(state.engineUp).toBe(true)
  expect(state.canOpenPanes).toBeUndefined()
  expect(state.spaces).toEqual([{ id: "w1", label: "alpha", homeFolder: "C:/work/alpha", homeLabel: "alpha", topic: "", links: [] }])
  expect(state.agents).toHaveLength(3)
  expect(state.agents[0]).toMatchObject({ paneId: "w1:p1", name: "alpha", managed: false, gone: false })
  expect(state.messages).toEqual([])
})



test("state reports engine down", async () => {
  await app.close()
  await setup(null)
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.engineUp).toBe(false)
  expect(state.spaces).toEqual([])
})

test("posting a message prompts the agent with the instruction and marks it managed", async () => {
  const res = await postMessage("w1:p1", "do it")
  expect(res.statusCode).toBe(200)
  expect(engine.prompts[0]).toEqual(["w1:p1", "do it\n\n" + REPLY_INSTRUCTION])
  const stored = store.all()
  expect(stored).toHaveLength(1)
  expect(stored[0]).toMatchObject({
    kind: "prompt",
    paneId: "w1:p1",
    workspaceId: "w1",
    agentName: "alpha",
    agentType: "claude",
    text: "do it",
    queued: false,
  })
  expect(res.json()).toEqual(stored[0])
  expect(store.isManaged("w1:p1")).toBe(true)
})

test("a message to a working agent is stored as queued", async () => {
  await postMessage("w1:p2", "next")
  expect(store.all()[0]).toMatchObject({ kind: "prompt", queued: true })
})

test("text starting with a dash gets a leading space for engine only", async () => {
  await postMessage("w1:p1", "-rf please")
  expect(engine.prompts[0][1]).toBe(" -rf please\n\n" + REPLY_INSTRUCTION)
  expect(store.all()[0]).toMatchObject({ text: "-rf please" })
})

test("empty, whitespace-only and oversized text are rejected", async () => {
  expect((await postMessage("w1:p1", "")).statusCode).toBe(400)
  expect((await postMessage("w1:p1", "  \n\t")).statusCode).toBe(400)
  expect((await postMessage("w1:p1", "x".repeat(20001))).statusCode).toBe(400)
  expect((await postMessage("w1:p1", "x".repeat(20000))).statusCode).toBe(200)
  expect(engine.prompts).toHaveLength(1)
})

test("pasted ranges are kept on the prompt; the agent gets the plain text once", async () => {
  const send = (pastes: unknown) => app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p1", text: "see: abc", pastes } })
  expect((await send([{ start: 5, end: 9 }])).statusCode).toBe(400)
  expect((await send([{ start: 5, end: 8 }, { start: 6, end: 7 }])).statusCode).toBe(400)
  expect((await send("x")).statusCode).toBe(400)
  expect(engine.prompts).toHaveLength(0)
  expect((await send([{ start: 5, end: 8 }])).statusCode).toBe(200)
  expect(engine.prompts).toHaveLength(1)
  expect(engine.prompts[0][1]).toBe("see: abc\n\n" + REPLY_INSTRUCTION)
  expect(store.all()[0]).toMatchObject({ text: "see: abc", pastes: [{ start: 5, end: 8 }] })
})

test("a prompt without pastes stores none", async () => {
  await postMessage("w1:p1", "hi")
  expect(store.all()[0]).not.toHaveProperty("pastes")
})

test("unknown pane is 404 and never reaches engine", async () => {
  const res = await postMessage("w9:p9", "hi")
  expect(res.statusCode).toBe(404)
  expect(engine.prompts).toHaveLength(0)
  expect(store.all()).toHaveLength(0)
})

test("blocked agent gives 409 and stores nothing", async () => {
  engine.promptResult = { ok: false, error: "agent_blocked", detail: "blocked" }
  const res = await postMessage("w1:p1", "do it")
  expect(res.statusCode).toBe(409)
  expect(res.json()).toEqual({ error: "agent_blocked" })
  expect(store.all()).toHaveLength(0)
  expect(store.isManaged("w1:p1")).toBe(false)
})

test("engine failure gives 502 and stores nothing", async () => {
  engine.promptResult = { ok: false, error: "failed", detail: "boom" }
  expect((await postMessage("w1:p1", "do it")).statusCode).toBe(502)
  expect(store.all()).toHaveLength(0)
})

async function closePane(paneId: string): Promise<void> {
  const snap = sampleSnapshot()
  engine.snap = { ...snap, agents: snap.agents.filter((agent) => agent.paneId !== paneId) }
  await poller.tick()
}

test("closed pane with history is returned as gone with its name and type and refuses prompts", async () => {
  await store.add({ kind: "prompt", workspaceId: "w1", paneId: "w1:p1", agentName: "old-name", agentType: "old-type", text: "old", queued: false })
  await postMessage("w1:p1", "do it")
  await closePane("w1:p1")
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  const gone = state.agents.filter((agent: { paneId: string }) => agent.paneId === "w1:p1")
  expect(gone).toEqual([
    {
      paneId: "w1:p1",
      tabId: "",
      workspaceId: "w1",
      name: "alpha",
      agentType: "claude",
      status: "unknown",
      sessionId: null,
      cwd: "",
      managed: true,
      gone: true,
      subagents: [],
      usage: null,
      delegate: false,
      model: null,
      avatar: null,
    },
  ])
  expect(state.agents.filter((agent: { gone: boolean }) => !agent.gone)).toHaveLength(2)
  expect((await postMessage("w1:p1", "hi")).statusCode).toBe(404)
  expect(engine.prompts).toHaveLength(1)
})

test("an agent type with no adapter cannot be messaged", async () => {
  const res = await postMessage("w1:p3", "hi")
  expect(res.statusCode).toBe(422)
  expect(res.json()).toEqual({ error: "unsupported_agent" })
  expect(store.all()).toHaveLength(0)
  expect(engine.prompts).toHaveLength(0)
})

test("there is no focus route: no engine view to open", async () => {
  expect((await app.inject({ method: "POST", url: "/api/agents/w1:p1/focus", headers: COOKIE })).statusCode).toBe(404)
})

function startAgent(payload: Record<string, unknown>, workspaceId = "w1", headers: Record<string, string> = COOKIE) {
  return app.inject({ method: "POST", url: `/api/spaces/${workspaceId}/agents`, headers, payload })
}

function endAgent(paneId: string, headers: Record<string, string> = COOKIE) {
  return app.inject({ method: "DELETE", url: `/api/agents/${paneId}`, headers })
}

function countTicks(): () => number {
  let ticks = 0
  const tick = poller.tick
  poller.tick = async () => {
    ticks++
    return tick()
  }
  return () => ticks
}

// Start on an existing session: only for a kind that takes one; the id is checked, free and found in the account's folder.
async function claudeFolderWith(id: string): Promise<string> {
  const folder = path.join(dir, "claude-home")
  await mkdir(path.join(folder, "projects", "-work-old"), { recursive: true })
  await writeFile(path.join(folder, "projects", "-work-old", `${id}.jsonl`), "{}\n")
  vi.stubEnv("CLAUDE_CONFIG_DIR", folder)
  return folder
}

test("start with resume: a space Got6 made refuses it, 422 resume_needs_folder; a kind with no resume refuses first", async () => {
  await claudeFolderWith("old-session-1")
  const work = path.join(dir, "work")
  await mkdir(work, { recursive: true })
  const res = await startAgent({ name: "fresh", kind: "claude", cwd: work, resume: { sessionId: "old-session-1" } })
  expect([res.statusCode, res.json().error]).toEqual([422, "resume_needs_folder"])
  const other = SUPPORTED_AGENT_TYPES.find((kind) => adapterFor(kind)?.resumeSession === undefined && adapterFor(kind)?.available?.() !== false)
  if (other !== undefined) {
    const refused = await startAgent({ name: "fresh", kind: other, cwd: work, resume: { sessionId: "old-session-1" } })
    expect([refused.statusCode, refused.json().error]).toEqual([422, "no_resume_support"])
  }
  expect(engine.resumeStarts).toEqual([])
  expect(engine.starts).toHaveLength(0)
  vi.unstubAllEnvs()
})

function startIn(cwd: unknown, extra: Record<string, unknown> = {}) {
  return startAgent({ name: "fresh", kind: KIND, cwd, ...extra })
}

test("starting an agent opens a tab in the chosen folder, starts the kind and refreshes", async () => {
  const ticks = countTicks()
  const work = path.join(dir, "work", "shop")
  await mkdir(work, { recursive: true })
  const given = `${dir}/work/x/../shop/`
  const res = await startAgent({ name: "  fresh  ", kind: KIND, cwd: given })
  expect(res.statusCode).toBe(201)
  expect(res.json()).toEqual({ paneId: "w1:p9", tabId: "w1:t9" })
  expect(engine.creates).toEqual([["w1", path.resolve(given), "fresh"]])
  expect(path.resolve(given)).toBe(work)
  expect(engine.starts).toEqual([["fresh", KIND, "w1:p9"]])
  expect(ticks()).toBe(2)
})

test("extra body fields are ignored", async () => {
  const res = await startIn(dir, { likePaneId: "w1:p2", agentType: "gemini", path: "C:/evil" })
  expect(res.statusCode).toBe(201)
  expect(engine.creates).toEqual([["w1", path.resolve(dir), "fresh"]])
  expect(engine.starts).toEqual([["fresh", KIND, "w1:p9"]])
})

test("the old likePaneId body no longer creates anything", async () => {
  const res = await startAgent({ name: "fresh", likePaneId: "w1:p1" })
  expect(res.statusCode).toBe(422)
  expect(engine.creates).toHaveLength(0)
})

test("a bad folder is 400 bad_folder and never reaches engine", async () => {
  const file = path.join(dir, "a-file.txt")
  await writeFile(file, "x")
  const bad: unknown[] = ["relative/dir", "   ", path.join(dir, "missing"), file, `${dir}${"x".repeat(1100)}`, 5, null, ["C:/"]]
  for (const cwd of bad) {
    const res = await startIn(cwd)
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_folder" })
  }
  expect(engine.creates).toHaveLength(0)
})

test("bad names are 400 and never reach engine", async () => {
  const bad: unknown[] = ["", "   ", "-x", "a b", "x".repeat(41), "naïve", "a/b", "a;b", 5, null]
  for (const name of bad) {
    const res = await startAgent({ name, kind: KIND, cwd: dir })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_name" })
  }
  expect((await startAgent({ kind: KIND, cwd: dir })).statusCode).toBe(400)
  expect((await startAgent({ name: "x".repeat(40), kind: KIND, cwd: dir })).statusCode).toBe(201)
  expect(engine.creates).toHaveLength(1)
})

test("a name a live agent in the space already has is 409 name_taken, case-insensitive", async () => {
  for (const name of ["alpha", "BETA", " Gamma "]) {
    const res = await startAgent({ name, kind: KIND, cwd: dir })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toEqual({ error: "name_taken" })
  }
  expect(engine.creates).toHaveLength(0)
})

test("an unknown space is 404, an unknown kind 422", async () => {
  const unknownSpace = await startAgent({ name: "fresh", kind: KIND, cwd: dir }, "w2")
  expect(unknownSpace.statusCode).toBe(404)
  expect(unknownSpace.json()).toEqual({ error: "not_found" })
  for (const kind of ["gemini", "", 5, undefined]) {
    const res = await startIn(dir, { kind })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toEqual({ error: "unsupported_agent" })
  }
  expect(engine.creates).toHaveLength(0)
})

test("a space with no live agent can still get one", async () => {
  await app.close()
  await setup({ spaces: [{ id: "w1", label: "alpha" }], agents: [] })
  expect((await startIn(dir)).statusCode).toBe(201)
})

test("a failed tab creation is 502 create_failed and starts nothing", async () => {
  engine.createResult = { ok: false, detail: "nope" }
  const res = await startIn(dir)
  expect(res.statusCode).toBe(502)
  expect(res.json()).toEqual({ error: "create_failed" })
  expect(engine.starts).toHaveLength(0)
})

test("a failed start is 502 start_failed with the tab id and does not close the tab", async () => {
  engine.startResult = { ok: false, detail: "not ready" }
  const res = await startIn(dir)
  expect(res.statusCode).toBe(502)
  expect(res.json()).toEqual({ error: "start_failed", tabId: "w1:t9", reason: "not ready" })
  expect(engine.closes).toHaveLength(0)
})

test("only one creation runs at a time", async () => {
  let release = (): void => {}
  engine.createGate = new Promise((resolve) => {
    release = resolve
  })
  const first = startAgent({ name: "one", kind: KIND, cwd: dir })
  await new Promise((resolve) => setTimeout(resolve, 10))
  const second = await startAgent({ name: "two", kind: KIND, cwd: dir })
  expect(second.statusCode).toBe(409)
  expect(second.json()).toEqual({ error: "busy" })
  release()
  expect((await first).statusCode).toBe(201)
  engine.createGate = null
  expect((await startAgent({ name: "three", kind: KIND, cwd: dir })).statusCode).toBe(201)
  expect(engine.creates.map(([, , label]) => label)).toEqual(["one", "three"])
})

test("the busy guard is released after a failure", async () => {
  engine.createResult = { ok: false, detail: "nope" }
  expect((await startAgent({ name: "one", kind: KIND, cwd: dir })).statusCode).toBe(502)
  expect((await startAgent({ name: "two", kind: KIND, cwd: "relative" })).statusCode).toBe(400)
  engine.createResult = { ok: true, tabId: "w1:t9", paneId: "w1:p9" }
  expect((await startAgent({ name: "two", kind: KIND, cwd: dir })).statusCode).toBe(201)
})

test("the folder routes are gone", async () => {
  expect((await app.inject({ method: "GET", url: "/api/folders", headers: COOKIE })).statusCode).toBe(404)
  expect((await app.inject({ method: "GET", url: "/api/folders/browse", headers: COOKIE })).statusCode).toBe(404)
})

async function gitRepo(name: string): Promise<string> {
  const repoDir = path.join(dir, name)
  await mkdir(path.join(repoDir, ".git"), { recursive: true })
  return repoDir
}

test("a quoted, padded pasted folder is cleaned before validation", async () => {
  const res = await startIn(`  "${dir}"  `)
  expect(res.statusCode).toBe(201)
  expect(engine.creates).toEqual([["w1", path.resolve(dir), "fresh"]])
})

test("own worktree passes the adapter's worktree args, named after the agent", async () => {
  const repoDir = await gitRepo("shop")
  const res = await startAgent({ name: " fresh ", kind: KIND, cwd: repoDir, worktree: true })
  expect(res.statusCode).toBe(201)
  expect(engine.creates).toEqual([["w1", repoDir, "fresh"]])
  expect(engine.starts).toEqual([["fresh", KIND, "w1:p9", adapterFor(KIND)?.worktreeArgs?.("fresh")]])
})

test("a worktree .git file counts as a git checkout", async () => {
  const wt = path.join(dir, "wt")
  await mkdir(wt)
  await writeFile(path.join(wt, ".git"), "gitdir: ../shop/.git/worktrees/wt\n")
  expect((await startIn(wt, { worktree: true })).statusCode).toBe(201)
})

test("without worktree true no agent args reach engine, whatever the value", async () => {
  const repoDir = await gitRepo("shop")
  for (const [i, worktree] of [false, "true", 1, null, {}, undefined].entries()) {
    const res = await startAgent({ name: `n${i}`, kind: KIND, cwd: repoDir, worktree })
    expect(res.statusCode).toBe(201)
  }
  expect(engine.starts.every((start) => start.length === 3)).toBe(true)
  expect(engine.starts).toHaveLength(6)
})

test("own worktree outside a git checkout is 400 not_a_repo, after bad_folder", async () => {
  const plain = path.join(dir, "plain")
  await mkdir(plain)
  const res = await startIn(plain, { worktree: true })
  expect(res.statusCode).toBe(400)
  expect(res.json()).toEqual({ error: "not_a_repo" })
  const missing = await startIn(path.join(dir, "missing"), { worktree: true })
  expect(missing.json()).toEqual({ error: "bad_folder" })
  expect(engine.creates).toHaveLength(0)
  expect((await startIn(plain)).statusCode).toBe(201)
})

test("with own worktree, a name that is not a valid branch component is 400 bad_name", async () => {
  const repoDir = await gitRepo("shop")
  for (const name of ["a..b", "fix.", "fix.lock"]) {
    const res = await startAgent({ name, kind: KIND, cwd: repoDir, worktree: true })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_name" })
  }
  expect(engine.creates).toHaveLength(0)
  expect((await startAgent({ name: "fix.lock", kind: KIND, cwd: repoDir })).statusCode).toBe(201)
})

test("own worktree for a kind without worktree support is 422 no_worktree_support", async () => {
  const adapter = adapterFor(KIND)
  if (!adapter) throw new Error("KIND must have an adapter")
  const saved = adapter.worktreeArgs
  adapter.worktreeArgs = undefined
  try {
    const res = await startIn(await gitRepo("shop"), { worktree: true })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toEqual({ error: "no_worktree_support" })
    expect(engine.creates).toHaveLength(0)
  } finally {
    adapter.worktreeArgs = saved
  }
})

test("start and end need the session cookie and a local Host", async () => {
  expect((await startAgent({ name: "fresh", kind: KIND, cwd: dir }, "w1", {})).statusCode).toBe(403)
  expect((await endAgent("w1:p1", {})).statusCode).toBe(403)
  expect((await startAgent({ name: "fresh", kind: KIND, cwd: dir }, "w1", { ...COOKIE, host: "evil.example" })).statusCode).toBe(403)
  expect((await endAgent("w1:p1", { ...COOKIE, host: "evil.example" })).statusCode).toBe(403)
  expect(engine.creates).toHaveLength(0)
  expect(engine.closes).toHaveLength(0)
})

test("ending an agent closes its tab, keeps its history and refreshes the snapshot", async () => {
  await postMessage("w1:p1", "do it")
  const ticks = countTicks()
  const res = await endAgent("w1:p1")
  expect(res.statusCode).toBe(204)
  expect(engine.closes).toEqual(["w1:t1"])
  // One fresh tick before deciding, one after closing.
  expect(ticks()).toBe(2)
  expect(store.all()).toHaveLength(1)
  expect(store.isManaged("w1:p1")).toBe(true)
})

test("ending an unknown agent is 404 and closes nothing", async () => {
  expect((await endAgent("w9:p9")).statusCode).toBe(404)
  expect(engine.closes).toHaveLength(0)
})

test("ending an agent whose tab holds another agent closes the whole tab", async () => {
  await app.close()
  const snap = sampleSnapshot()
  await setup({ ...snap, agents: snap.agents.map((agent) => (agent.paneId === "w1:p3" ? { ...agent, tabId: "w1:t1" } : agent.paneId === "w1:p1" ? { ...agent } : agent)) })
  const res = await endAgent("w1:p1")
  expect(res.statusCode).toBe(204)
  expect(engine.closes).toEqual(["w1:t1"])
})

test("ending decides on the snapshot the fresh tick returned, not on current()", async () => {
  await app.close()
  const stale = sampleSnapshot()
  const fresh = { ...stale, agents: stale.agents.filter((agent) => agent.paneId !== "w1:p1") }
  const pinned = { tick: async () => structuredClone(fresh), current: () => stale }
  app = buildApp({ engine, store, poller: pinned, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null })
  expect((await endAgent("w1:p1")).statusCode).toBe(404)
  expect(engine.closes).toHaveLength(0)
})

test("a close that engine cannot find is 404, any other failure 502", async () => {
  engine.closeResult = { ok: false, error: "not_found", detail: "gone" }
  expect((await endAgent("w1:p1")).statusCode).toBe(404)
  engine.closeResult = { ok: false, error: "failed", detail: "boom" }
  expect((await endAgent("w1:p1")).statusCode).toBe(502)
})


test("ending decides on a fresh snapshot, not the last poll", async () => {
  // An agent that closed since the last poll is 404.
  const snap = sampleSnapshot()
  engine.snap = { ...snap, agents: snap.agents.filter((agent) => agent.paneId !== "w1:p1") }
  expect((await endAgent("w1:p1")).statusCode).toBe(404)
  expect(engine.closes).toHaveLength(0)
})

test("ending while the engine is down is 502 and closes nothing", async () => {
  engine.snap = null
  const res = await endAgent("w1:p1")
  expect(res.statusCode).toBe(502)
  expect(engine.closes).toHaveLength(0)
})

const SUB_START = { paneId: "w1:p1", sessionId: "s-1", agentId: "a-1", agentType: "Explore", event: "start" }
const SUB_STOP = { ...SUB_START, event: "stop" }

async function subagentsOf(paneId: string): Promise<unknown> {
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  return state.agents.find((agent: { paneId: string }) => agent.paneId === paneId)?.subagents
}

async function setupWithTracker(snap: EngineSnapshot, tracker: SubagentTracker): Promise<void> {
  await app.close()
  engine = fakeEngine(snap)
  poller = createPoller(engine, store)
  await poller.tick()
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null, subagents: tracker })
}

function createSpace(payload: Record<string, unknown>, headers: Record<string, string> = COOKIE, url = "/api/spaces") {
  return app.inject({ method: "POST", url, headers, payload })
}

function holdCreation(): () => void {
  let release = (): void => {}
  engine.createGate = new Promise((resolve) => {
    release = resolve
  })
  return release
}

test("a new space is created in the engine, gets its home folder, is remembered and refreshes", async () => {
  const ticks = countTicks()
  const given = `${dir}/x/../`
  const res = await createSpace({ name: "  my garden  ", cwd: given })
  expect(res.statusCode).toBe(201)
  expect(res.json()).toEqual({ workspaceId: "w7" })
  expect(engine.workspaceCreates).toEqual([["my garden", path.resolve(dir)]])
  expect(spaceHomes.get({ id: "w7", label: "my garden" })).toBe(path.resolve(dir))
  expect(ticks()).toBe(2)
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.spaces).toContainEqual({ id: "w7", label: "my garden", homeFolder: path.resolve(dir), homeLabel: path.basename(dir), topic: "", links: [] })
})

test("a bad space name is 400 bad_name and never reaches engine", async () => {
  const bad: unknown[] = ["", "   ", "-x", ".x", "_x", "a/b", "naïve", "x".repeat(41), "a;b", 5, null, undefined]
  for (const name of bad) {
    const res = await createSpace({ name, cwd: dir })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_name" })
  }
  expect(engine.workspaceCreates).toHaveLength(0)
  expect((await createSpace({ name: "x".repeat(40), cwd: dir })).statusCode).toBe(201)
})

test("a space name equal to an existing label is 409 name_taken, case-insensitive", async () => {
  for (const name of ["alpha", "ALPHA", " Alpha "]) {
    const res = await createSpace({ name, cwd: dir })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toEqual({ error: "name_taken" })
  }
  expect(engine.workspaceCreates).toHaveLength(0)
})

test("a bad space folder is 400 bad_folder and stores nothing", async () => {
  const file = path.join(dir, "a-file.txt")
  await writeFile(file, "x")
  for (const cwd of ["relative/dir", "", path.join(dir, "missing"), file, 5, null, undefined]) {
    const res = await createSpace({ name: "garden", cwd })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_folder" })
  }
  expect(engine.workspaceCreates).toHaveLength(0)
  expect(spaceHomes.get({ id: "w7", label: "garden" })).toBeNull()
})

test("a failed workspace creation is 502 create_failed, stores nothing and releases the guard", async () => {
  engine.workspaceResult = { ok: false, detail: "nope" }
  const res = await createSpace({ name: "garden", cwd: dir })
  expect(res.statusCode).toBe(502)
  expect(res.json()).toEqual({ error: "create_failed" })
  expect(spaceHomes.get({ id: "w7", label: "garden" })).toBeNull()
  engine.workspaceResult = { ok: true, workspaceId: "w7" }
  expect((await createSpace({ name: "garden", cwd: dir })).statusCode).toBe(201)
})

test("space creation shares the one-at-a-time guard with agent creation", async () => {
  let release = holdCreation()
  const agent = startAgent({ name: "one", kind: KIND, cwd: dir })
  await new Promise((resolve) => setTimeout(resolve, 10))
  const blockedSpace = await createSpace({ name: "garden", cwd: dir })
  expect(blockedSpace.statusCode).toBe(409)
  expect(blockedSpace.json()).toEqual({ error: "busy" })
  release()
  expect((await agent).statusCode).toBe(201)

  release = holdCreation()
  const space = createSpace({ name: "garden", cwd: dir })
  await new Promise((resolve) => setTimeout(resolve, 10))
  const blockedAgent = await startAgent({ name: "two", kind: KIND, cwd: dir })
  expect(blockedAgent.statusCode).toBe(409)
  expect(blockedAgent.json()).toEqual({ error: "busy" })
  const blockedSecond = await createSpace({ name: "shed", cwd: dir })
  expect(blockedSecond.json()).toEqual({ error: "busy" })
  release()
  expect((await space).statusCode).toBe(201)
  expect(engine.workspaceCreates.map(([label]) => label)).toEqual(["garden"])
})

test("extra space body fields are ignored", async () => {
  const res = await createSpace({ name: "garden", cwd: dir, label: "evil", workspaceId: "w1", focus: true, args: ["--focus"] })
  expect(res.statusCode).toBe(201)
  expect(engine.workspaceCreates).toEqual([["garden", path.resolve(dir)]])
})

test("space creation needs the session cookie and a local Host, also on encoded paths", async () => {
  const attempts = [
    createSpace({ name: "garden", cwd: dir }, pageHeaders()),
    createSpace({ name: "garden", cwd: dir }, sessionHeaders("nope")),
    createSpace({ name: "garden", cwd: dir }, { ...COOKIE, host: "evil.example" }),
  ]
  for (const res of await Promise.all(attempts)) expect(res.statusCode).toBe(403)
  for (const url of ["/%61pi/spaces", "/API/spaces", "/api//spaces", "/api/%73paces"]) {
    expect([403, 404]).toContain((await createSpace({ name: "garden", cwd: dir }, {}, url)).statusCode)
  }
  expect(engine.workspaceCreates).toHaveLength(0)
})

function renameSpace(payload: Record<string, unknown>, workspaceId = "w1", headers: Record<string, string> = COOKIE, url = `/api/spaces/${workspaceId}`) {
  return app.inject({ method: "PATCH", url, headers, payload })
}

function closeSpace(payload: Record<string, unknown>, workspaceId = "w1", headers: Record<string, string> = COOKIE, url = `/api/spaces/${workspaceId}`) {
  return app.inject({ method: "DELETE", url, headers, payload })
}

async function setupTwoSpaces(): Promise<void> {
  await app.close()
  const snap = sampleSnapshot()
  await setup({ ...snap, spaces: [...snap.spaces, { id: "w2", label: "Beta Team" }] })
}

test("renaming a space renames it in the engine, keeps its home folder and refreshes once after deciding on a fresh tick", async () => {
  await spaceHomes.set({ id: "w1", label: "alpha" }, dir)
  const ticks = countTicks()
  const res = await renameSpace({ name: "  my garden " })
  expect(res.statusCode).toBe(204)
  expect(engine.renames).toEqual([["w1", "my garden"]])
  expect(ticks()).toBe(2)
  expect(spaceHomes.get({ id: "w1", label: "my garden" })).toBe(dir)
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.spaces[0]).toMatchObject({ id: "w1", label: "my garden", homeFolder: dir })
})

test("renaming an unknown space is 404", async () => {
  expect((await renameSpace({ name: "garden" }, "w9")).statusCode).toBe(404)
  expect(engine.renames).toHaveLength(0)
})

test("a bad new space name is 400 bad_name", async () => {
  for (const name of ["", "  ", "-x", "a/b", "x".repeat(41), 5, null, undefined]) {
    const res = await renameSpace({ name })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_name" })
  }
  expect(engine.renames).toHaveLength(0)
})

test("a new space name equal to another space's label is 409 name_taken, case-insensitive", async () => {
  await setupTwoSpaces()
  for (const name of ["Beta Team", "beta team", " BETA TEAM "]) {
    const res = await renameSpace({ name })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toEqual({ error: "name_taken" })
  }
  expect(engine.renames).toHaveLength(0)
})

test("an unchanged space name is 204 without calling the engine; a case change is a rename", async () => {
  const ticks = countTicks()
  expect((await renameSpace({ name: " alpha " })).statusCode).toBe(204)
  expect(engine.renames).toHaveLength(0)
  expect(ticks()).toBe(1)
  expect((await renameSpace({ name: "Alpha" })).statusCode).toBe(204)
  expect(engine.renames).toEqual([["w1", "Alpha"]])
})

test("a failed rename is 502 rename_failed and keeps the home entry", async () => {
  await spaceHomes.set({ id: "w1", label: "alpha" }, dir)
  engine.renameResult = { ok: false, error: "failed", detail: "boom" }
  const res = await renameSpace({ name: "garden" })
  expect(res.statusCode).toBe(502)
  expect(res.json()).toEqual({ error: "rename_failed" })
  expect(spaceHomes.get({ id: "w1", label: "alpha" })).toBe(dir)
})

test("closing a space needs its exact current name, closes it in the engine and keeps the history", async () => {
  await postMessage("w1:p1", "do it")
  await spaceHomes.set({ id: "w1", label: "alpha" }, dir)
  for (const confirmName of ["Alpha", "alph", "", 5, undefined]) {
    const res = await closeSpace({ confirmName })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "confirm_mismatch" })
  }
  expect(engine.workspaceCloses).toHaveLength(0)
  const ticks = countTicks()
  const res = await closeSpace({ confirmName: "  alpha " })
  expect(res.statusCode).toBe(204)
  expect(engine.workspaceCloses).toEqual(["w1"])
  expect(ticks()).toBe(2)
  expect(store.all()).toHaveLength(1)
  expect(spaceHomes.get({ id: "w1", label: "alpha" })).toBeNull()
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.spaces).toEqual([])
})

test("closing an unknown space is 404; one the engine cannot find is 404, any other failure 502 close_failed", async () => {
  expect((await closeSpace({ confirmName: "alpha" }, "w9")).statusCode).toBe(404)
  await spaceHomes.set({ id: "w1", label: "alpha" }, dir)
  engine.workspaceCloseResult = { ok: false, error: "not_found", detail: "gone" }
  expect((await closeSpace({ confirmName: "alpha" })).statusCode).toBe(404)
  engine.workspaceCloseResult = { ok: false, error: "failed", detail: "boom" }
  const failed = await closeSpace({ confirmName: "alpha" })
  expect(failed.statusCode).toBe(502)
  expect(failed.json()).toEqual({ error: "close_failed" })
  expect(spaceHomes.get({ id: "w1", label: "alpha" })).toBe(dir)
})

test("closing a space shares the one-at-a-time guard with creation", async () => {
  let release = holdCreation()
  const space = createSpace({ name: "garden", cwd: dir })
  await new Promise((resolve) => setTimeout(resolve, 10))
  const blocked = await closeSpace({ confirmName: "alpha" })
  expect(blocked.statusCode).toBe(409)
  expect(blocked.json()).toEqual({ error: "busy" })
  release()
  expect((await space).statusCode).toBe(201)
  expect(engine.workspaceCloses).toHaveLength(0)

  release = holdCreation()
  const closing = closeSpace({ confirmName: "alpha" })
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect((await createSpace({ name: "shed", cwd: dir })).json()).toEqual({ error: "busy" })
  expect((await startAgent({ name: "two", kind: KIND, cwd: dir })).json()).toEqual({ error: "busy" })
  release()
  expect((await closing).statusCode).toBe(204)
})

test("renaming and closing a space need the session cookie and a local Host, also on encoded paths", async () => {
  const attempts = [
    renameSpace({ name: "garden" }, "w1", pageHeaders()),
    renameSpace({ name: "garden" }, "w1", sessionHeaders("nope")),
    renameSpace({ name: "garden" }, "w1", { ...COOKIE, host: "evil.example" }),
    closeSpace({ confirmName: "alpha" }, "w1", pageHeaders()),
    closeSpace({ confirmName: "alpha" }, "w1", sessionHeaders("nope")),
    closeSpace({ confirmName: "alpha" }, "w1", { ...COOKIE, host: "evil.example" }),
  ]
  for (const res of await Promise.all(attempts)) expect(res.statusCode).toBe(403)
  for (const url of ["/%61pi/spaces/w1", "/API/spaces/w1", "/api//spaces/w1", "/api/%73paces/w1"]) {
    expect([403, 404]).toContain((await renameSpace({ name: "garden" }, "w1", {}, url)).statusCode)
    expect([403, 404]).toContain((await closeSpace({ confirmName: "alpha" }, "w1", {}, url)).statusCode)
  }
  expect(engine.renames).toHaveLength(0)
  expect(engine.workspaceCloses).toHaveLength(0)
})


async function setupWithAgentsIn(cwd: string): Promise<void> {
  await app.close()
  const snap = sampleSnapshot()
  await setup({ ...snap, agents: snap.agents.map((agent) => ({ ...agent, cwd })) })
}

test("an agent started without a folder starts in the space's home folder", async () => {
  await setupWithAgentsIn(dir)
  for (const extra of [{}, { cwd: "" }]) {
    engine.creates = []
    const res = await startAgent({ name: "fresh", kind: KIND, ...extra })
    expect(res.statusCode).toBe(201)
    expect(engine.creates).toEqual([["w1", path.resolve(dir), "fresh"]])
  }
})

test("the stored home folder wins over the agents' folder, and a given folder wins over both", async () => {
  const home = path.join(dir, "home")
  const chosen = path.join(dir, "chosen")
  await mkdir(home)
  await mkdir(chosen)
  await setupWithAgentsIn(dir)
  await spaceHomes.set({ id: "w1", label: "alpha" }, home)
  expect((await startAgent({ name: "one", kind: KIND })).statusCode).toBe(201)
  expect((await startAgent({ name: "two", kind: KIND, cwd: chosen })).statusCode).toBe(201)
  expect(engine.creates).toEqual([["w1", home, "one"], ["w1", chosen, "two"]])
})

test("without a folder and without a home folder, starting is 400 no_folder", async () => {
  await app.close()
  await setup({ spaces: [{ id: "w1", label: "alpha" }], agents: [] })
  const res = await startAgent({ name: "fresh", kind: KIND })
  expect(res.statusCode).toBe(400)
  expect(res.json()).toEqual({ error: "no_folder" })
  expect(engine.creates).toHaveLength(0)
})

test("a home folder that no longer exists is 400 bad_folder", async () => {
  const res = await startAgent({ name: "fresh", kind: KIND })
  expect(res.statusCode).toBe(400)
  expect(res.json()).toEqual({ error: "bad_folder" })
  expect(engine.creates).toHaveLength(0)
})

test("a stored home deleted after the last poll falls back to the agents' folder", async () => {
  const home = path.join(dir, "home")
  await mkdir(home)
  await setupWithAgentsIn(dir)
  await spaceHomes.set({ id: "w1", label: "alpha" }, home)
  expect((await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json().spaces[0].homeFolder).toBe(home)
  await rm(home, { recursive: true })
  const res = await startAgent({ name: "fresh", kind: KIND })
  expect(res.statusCode).toBe(201)
  expect(engine.creates).toEqual([["w1", path.resolve(dir), "fresh"]])
})

test("a stored home saved under another space name is not used", async () => {
  const home = path.join(dir, "home")
  await mkdir(home)
  await setupWithAgentsIn(dir)
  await spaceHomes.set({ id: "w1", label: "garden" }, home)
  expect((await startAgent({ name: "fresh", kind: KIND })).statusCode).toBe(201)
  expect(engine.creates).toEqual([["w1", path.resolve(dir), "fresh"]])
})

function react(id: string, emoji: unknown, headers: Record<string, string> = COOKIE) {
  return app.inject({ method: "POST", url: `/api/messages/${encodeURIComponent(id)}/reactions`, headers, payload: { emoji } })
}

async function storedReply(paneId = "w1:p1", text = "Done. Merge it?") {
  const agent = sampleSnapshot().agents.find((candidate) => candidate.paneId === paneId)
  if (!agent) throw new Error("no agent")
  return store.add({ kind: "reply", workspaceId: agent.workspaceId, paneId, agentName: agent.name, agentType: agent.agentType, text, transcriptPath: "" })
}

test("✅ stores the reaction only and sends nothing; a repeat is a no-op", async () => {
  const reply = await storedReply()
  const res = await react(reply.id, "✅")
  expect(res.statusCode).toBe(200)
  expect(res.json()).toMatchObject({ reaction: { messageId: reply.id, emoji: "✅" }, prompt: null })
  const again = await react(reply.id, "✅")
  expect(again.statusCode).toBe(200)
  expect(again.json()).toEqual(res.json())
  expect(engine.prompts).toHaveLength(0)
  expect(store.all()).toEqual([reply])
  expect(store.reactions()).toEqual([expect.objectContaining({ messageId: reply.id, emoji: "✅" })])
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.reactions).toEqual(store.reactions())
})

test("👍 on a reply with several questions tells the agent it may be ambiguous", async () => {
  const reply = await storedReply("w1:p1", "Merge it?\nOr wait for CI?")
  expect((await react(reply.id, "👍")).statusCode).toBe(200)
  const text = "Yes, go ahead. It asked more than one question, so the 👍 may be ambiguous; ask if unsure."
  expect(engine.prompts).toEqual([["w1:p1", `${text}\n\n${REPLY_INSTRUCTION}`]])
  expect(store.all()[1]).toMatchObject({ kind: "prompt", text, replyTo: reply.id })
})

test("👍 sends exactly one go-ahead prompt with the instruction and stores prompt and reaction", async () => {
  const reply = await storedReply()
  const res = await react(reply.id, "👍")
  expect(res.statusCode).toBe(200)
  expect(engine.prompts).toEqual([["w1:p1", "Yes, go ahead.\n\n" + REPLY_INSTRUCTION]])
  const prompt = store.all()[1]
  expect(prompt).toMatchObject({ kind: "prompt", paneId: "w1:p1", agentName: "alpha", text: "Yes, go ahead.", queued: false, replyTo: reply.id })
  expect(store.isManaged("w1:p1")).toBe(true)
  expect(store.reactions()).toEqual([expect.objectContaining({ messageId: reply.id, emoji: "👍" })])
  expect(res.json()).toMatchObject({ reaction: { messageId: reply.id, emoji: "👍" }, prompt })
})

test("a second 👍 is 409 already_reacted and sends nothing, also when both arrive at once", async () => {
  const reply = await storedReply()
  const [first, second] = await Promise.all([react(reply.id, "👍"), react(reply.id, "👍")])
  expect([first.statusCode, second.statusCode].sort()).toEqual([200, 409])
  const third = await react(reply.id, "👍")
  expect(third.statusCode).toBe(409)
  expect(third.json()).toEqual({ error: "already_reacted" })
  expect(engine.prompts).toHaveLength(1)
  expect(store.all()).toHaveLength(2)
})

test("👍 to a working agent is stored as queued", async () => {
  const reply = await storedReply("w1:p2")
  await react(reply.id, "👍")
  expect(store.all()[1]).toMatchObject({ kind: "prompt", queued: true, replyTo: reply.id })
})

test("a failed 👍 send stores neither prompt nor reaction and answers like a message send", async () => {
  const reply = await storedReply()
  engine.promptResult = { ok: false, error: "agent_blocked", detail: "blocked" }
  const blocked = await react(reply.id, "👍")
  expect(blocked.statusCode).toBe(409)
  expect(blocked.json()).toEqual({ error: "agent_blocked" })
  engine.promptResult = { ok: false, error: "failed", detail: "boom" }
  const failed = await react(reply.id, "👍")
  expect(failed.statusCode).toBe(502)
  expect(failed.json()).toEqual({ error: "engine_failed" })
  expect(store.all()).toEqual([reply])
  expect(store.reactions()).toEqual([])
  expect(store.isManaged("w1:p1")).toBe(false)
  engine.promptResult = { ok: true }
  expect((await react(reply.id, "👍")).statusCode).toBe(200)
})

test("👍 on a reply whose agent is gone is 404 and stores nothing", async () => {
  const reply = await storedReply()
  await closePane("w1:p1")
  const res = await react(reply.id, "👍")
  expect(res.statusCode).toBe(404)
  expect(res.json()).toEqual({ error: "not_found" })
  expect(engine.prompts).toHaveLength(0)
  expect(store.reactions()).toEqual([])
  expect((await react(reply.id, "✅")).statusCode).toBe(200)
})

test("👍 to an agent type without an adapter is 422 and stores nothing", async () => {
  const reply = await storedReply("w1:p3")
  expect((await react(reply.id, "👍")).statusCode).toBe(422)
  expect(store.reactions()).toEqual([])
})

test("reactions need an agent reply and a known emoji", async () => {
  const reply = await storedReply()
  const prompt = await store.add({ kind: "prompt", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "hi", queued: false })
  const blocked = await store.add({ kind: "blocked", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude" })
  for (const id of [prompt.id, blocked.id, "nope"]) {
    const res = await react(id, "✅")
    expect(res.statusCode).toBe(404)
    expect(res.json()).toEqual({ error: "not_found" })
  }
  for (const emoji of ["🎉", "", 1, undefined]) {
    const res = await react(reply.id, emoji)
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_emoji" })
  }
  expect(store.reactions()).toEqual([])
  expect(engine.prompts).toHaveLength(0)
})

test("reactions need the session cookie and a local Host, also on encoded paths", async () => {
  const reply = await storedReply()
  const attempts = [
    react(reply.id, "👍", pageHeaders()),
    react(reply.id, "👍", sessionHeaders("wrong")),
    react(reply.id, "👍", { ...COOKIE, host: "evil.example" }),
    app.inject({ method: "POST", url: `/%61pi/messages/${reply.id}/reactions`, payload: { emoji: "👍" } }),
    app.inject({ method: "POST", url: `/api/messages/${reply.id}/%72eactions`, payload: { emoji: "👍" } }),
    app.inject({ method: "POST", url: `/API/messages/${reply.id}/reactions`, payload: { emoji: "👍" } }),
  ]
  const results = await Promise.all(attempts)
  for (const res of results.slice(0, 3)) expect(res.statusCode).toBe(403)
  for (const res of results.slice(3)) expect([403, 404]).toContain(res.statusCode)
  expect(engine.prompts).toHaveLength(0)
  expect(store.reactions()).toEqual([])
})

test("a message can reply to an earlier message in the same space", async () => {
  const reply = await storedReply()
  const res = await app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p2", text: "see above", replyTo: reply.id } })
  expect(res.statusCode).toBe(200)
  expect(store.all()[1]).toMatchObject({ kind: "prompt", paneId: "w1:p2", text: "see above", replyTo: reply.id })
  expect(engine.prompts[0]).toEqual(["w1:p2", "see above\n\n" + REPLY_INSTRUCTION])
})

test("replyTo must name an existing message in the same space", async () => {
  const foreign = await store.add({ kind: "reply", workspaceId: "w2", paneId: "w2:p1", agentName: "x", agentType: "claude", text: "hi", transcriptPath: "" })
  for (const replyTo of ["nope", foreign.id, 5, ""]) {
    const res = await app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p1", text: "hi", replyTo } })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_reply_to" })
  }
  expect(engine.prompts).toHaveLength(0)
  expect(store.all()).toEqual([foreign])
  expect((await postMessage("w1:p1", "plain")).json()).not.toHaveProperty("replyTo")
})

test("👍 is only for the pane's latest message; ✅ works on any reply", async () => {
  const old = await storedReply()
  const newest = await storedReply()
  const res = await react(old.id, "👍")
  expect(res.statusCode).toBe(409)
  expect(res.json()).toEqual({ error: "not_latest" })
  expect((await react(old.id, "✅")).statusCode).toBe(200)
  await store.add({ kind: "blocked", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude" })
  expect((await react(newest.id, "👍")).json()).toEqual({ error: "not_latest" })
  expect(engine.prompts).toHaveLength(0)
  expect(store.reactions().map((reaction) => reaction.emoji)).toEqual(["✅"])
})

test("a newer message to the pane also makes a reply stale for 👍", async () => {
  const reply = await storedReply()
  await postMessage("w1:p1", "actually, wait")
  expect((await react(reply.id, "👍")).json()).toEqual({ error: "not_latest" })
  expect(engine.prompts).toHaveLength(1)
})

test("👍 is refused when the pane now holds a differently named agent or another space", async () => {
  const reply = await storedReply()
  const snap = sampleSnapshot()
  engine.snap = { ...snap, agents: snap.agents.map((agent) => (agent.paneId === "w1:p1" ? { ...agent, name: "renamed" } : agent)) }
  await poller.tick()
  expect((await react(reply.id, "👍")).statusCode).toBe(404)
  engine.snap = { ...snap, agents: snap.agents.map((agent) => (agent.paneId === "w1:p1" ? { ...agent, workspaceId: "w2" } : agent)) }
  await poller.tick()
  expect((await react(reply.id, "👍")).statusCode).toBe(404)
  expect(engine.prompts).toHaveLength(0)
})

test("once the engine took the go-ahead, a failed store answers accepted and cannot lead to a second send", async () => {
  const reply = await storedReply()
  const addReaction = store.addReaction
  store.addReaction = async () => {
    throw new Error("disk full")
  }
  const first = await react(reply.id, "👍")
  expect(first.statusCode).toBe(200)
  expect(first.json()).toMatchObject({ reaction: { messageId: reply.id, emoji: "👍" } })
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.reactions).toEqual([expect.objectContaining({ messageId: reply.id, emoji: "👍" })])
  store.addReaction = addReaction
  const again = await react(reply.id, "👍")
  expect(again.statusCode).toBe(409)
  expect(again.json()).toEqual({ error: "already_reacted" })
  expect(engine.prompts).toHaveLength(1)
})

test("a failed prompt store after the engine took the go-ahead also answers accepted", async () => {
  const reply = await storedReply()
  const add = store.add
  store.add = async () => {
    throw new Error("disk full")
  }
  const first = await react(reply.id, "👍")
  store.add = add
  expect(first.statusCode).toBe(200)
  expect(first.json()).toMatchObject({ reaction: { messageId: reply.id, emoji: "👍" }, prompt: null })
  expect((await react(reply.id, "👍")).statusCode).toBe(409)
  expect(engine.prompts).toHaveLength(1)
})

test("👍 waits out a reply the engine is still storing for that pane", async () => {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const held: Store = { ...store, add: async (message) => {
    if (message.kind === "reply") await gate
    return store.add(message)
  } }
  const events = createMemoryEngineEvents()
  const heldApp = buildApp({ engine, store: held, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null, replies: { events } })
  try {
    const old = await storedReply()
    await store.setManaged("w1:p1")
    const heldReact = (id: string) =>
      heldApp.inject({ method: "POST", url: `/api/messages/${id}/reactions`, headers: COOKIE, payload: { emoji: "👍" } })
    events.push({ kind: "reply", paneId: "w1:p1", replyId: "r-held", text: "Wait, delete the branch?", sessionId: "s-1" })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const during = await heldReact(old.id)
    expect(during.statusCode).toBe(409)
    expect(during.json()).toEqual({ error: "not_latest" })
    expect(engine.prompts).toHaveLength(0)
    release()
    await vi.waitFor(() => expect(store.all().at(-1)).toMatchObject({ text: "Wait, delete the branch?" }))
    expect((await heldReact(old.id)).json()).toEqual({ error: "not_latest" })
    const newest = store.all().at(-1)
    if (!newest) throw new Error("no reply")
    expect(newest).toMatchObject({ kind: "reply", text: "Wait, delete the branch?" })
    expect((await heldReact(newest.id)).statusCode).toBe(200)
    expect(engine.prompts).toHaveLength(1)
  } finally {
    release()
    await heldApp.close()
  }
})

test("👍 is refused while another prompt to the pane is being sent", async () => {
  const reply = await storedReply()
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const prompt = engine.prompt
  engine.prompt = async (paneId, text) => {
    await gate
    return prompt(paneId, text)
  }
  const sending = postMessage("w1:p1", "one more thing")
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect((await react(reply.id, "👍")).json()).toEqual({ error: "not_latest" })
  release()
  await sending
  engine.prompt = prompt
  expect(engine.prompts.map(([, text]) => text.split("\n")[0])).toEqual(["one more thing"])
})

const SENT = "do it\n\n" + REPLY_INSTRUCTION
const MINUTE = 60_000
const HOUR = 60 * MINUTE

let clock = 1_000_000

function lastTyped(): string {
  return engine.prompts[engine.prompts.length - 1][1]
}

// The first message carries the instruction inline; its hook call proves the hook works.
function putProfile(payload: unknown, headers: Record<string, string> = COOKIE, url = "/api/profile") {
  return app.inject({ method: "PUT", url, headers: { "content-type": "application/json", ...headers }, payload: JSON.stringify(payload) })
}

async function stateName(): Promise<string> {
  return (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json().me.displayName
}

test("state carries my display name, the default before one is saved, also with the engine down", async () => {
  expect(await stateName()).toBe("Ada Lovelace")
  await app.close()
  await setup(null)
  expect(await stateName()).toBe("Ada Lovelace")
})

test("PUT /api/profile saves a trimmed name, and an empty string resets to the default", async () => {
  const res = await putProfile({ displayName: "  Countess  " })
  expect(res.statusCode).toBe(204)
  expect(res.body).toBe("")
  expect(await stateName()).toBe("Countess")
  expect((await putProfile({ displayName: "" })).statusCode).toBe(204)
  expect(await stateName()).toBe("Ada Lovelace")
})

test("PUT /api/profile refuses a bad name with 400 bad_name and keeps the old one", async () => {
  await putProfile({ displayName: "Countess" })
  for (const payload of [{ displayName: "   " }, { displayName: "x".repeat(41) }, { displayName: "a\nb" }, { displayName: "a\u0007" }, { displayName: 5 }, {}, [], null]) {
    const res = await putProfile(payload)
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_name" })
  }
  expect(await stateName()).toBe("Countess")
})

test("PUT /api/profile needs the session cookie and a local Host, and encoded paths do not bypass it", async () => {
  expect((await putProfile({ displayName: "Mallory" }, pageHeaders())).statusCode).toBe(403)
  expect((await putProfile({ displayName: "Mallory" }, sessionHeaders("wrong"))).statusCode).toBe(403)
  expect((await putProfile({ displayName: "Mallory" }, { ...COOKIE, host: "evil.example" })).statusCode).toBe(403)
  for (const url of ["/%61pi/profile", "/api/%70rofile", "/API/profile", "/api//profile"]) {
    expect([403, 404]).toContain((await putProfile({ displayName: "Mallory" }, {}, url)).statusCode)
  }
  expect((await putProfile({ displayName: "Mallory" }, HOOK)).statusCode).toBe(403)
  expect(await stateName()).toBe("Ada Lovelace")
})

test("PUT /api/profile/avatar saves a known choice, null resets it, and it needs the session", async () => {
  const myAvatar = async (): Promise<unknown> => (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json().me.avatar
  expect(await myAvatar()).toBeNull()
  expect((await putProfile({ avatar: "owl" }, COOKIE, "/api/profile/avatar")).statusCode).toBe(204)
  expect(await myAvatar()).toBe("owl")
  for (const payload of [{ avatar: "dragon" }, { avatar: 1 }, {}, [], null]) {
    const res = await putProfile(payload, COOKIE, "/api/profile/avatar")
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_avatar" })
  }
  expect((await putProfile({ avatar: "cat" }, pageHeaders(), "/api/profile/avatar")).statusCode).toBe(403)
  expect((await putProfile({ avatar: "cat" }, HOOK, "/api/profile/avatar")).statusCode).toBe(403)
  expect(await myAvatar()).toBe("owl")
  expect((await putProfile({ avatar: null }, COOKIE, "/api/profile/avatar")).statusCode).toBe(204)
  expect(await myAvatar()).toBeNull()
  expect(await stateName()).toBe("Ada Lovelace")
})

test("my display name never reaches the agent: not in a prompt, not in a go-ahead", async () => {
  await putProfile({ displayName: "Zelda Quill" })
  expect((await postMessage("w1:p1", "please fix the build")).statusCode).toBe(200)
  const reply = await storedReply()
  expect((await react(reply.id, "👍")).statusCode).toBe(200)
  expect(engine.prompts).toHaveLength(2)
  for (const [, text] of engine.prompts) {
    expect(text).not.toContain("Zelda")
    expect(text).not.toContain("Quill")
  }
})

test("both favicons are public, versioned and revalidated", async () => {
  const webRoot = path.join(dir, "web")
  const web = await webApp()
  await writeFile(path.join(webRoot, "favicon.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"/>")
  await writeFile(path.join(webRoot, "favicon-unread.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"/>")
  try {
    const ok = await web.inject({ method: "GET", url: "/favicon.svg", headers: COOKIE })
    expect(ok.statusCode).toBe(200)
    expect(ok.headers["content-type"]).toMatch(/image\/svg\+xml/)
    expect(ok.headers["cache-control"]).toBe("no-cache")
    const versioned = await web.inject({ method: "GET", url: "/favicon.svg?v=4" })
    expect(versioned.statusCode).toBe(200)
    expect(versioned.headers["cache-control"]).toBe("no-cache")
    expect((await web.inject({ method: "GET", url: "/favicon.svg" })).statusCode).toBe(200)
    expect((await web.inject({ method: "GET", url: "/favicon.svg", headers: { ...COOKIE, host: "evil.example" } })).statusCode).toBe(403)
    expect((await web.inject({ method: "GET", url: "/favicon-unread.svg", headers: COOKIE })).statusCode).toBe(200)
    const unread = await web.inject({ method: "GET", url: "/favicon-unread.svg?v=4" })
    expect(unread.statusCode).toBe(200)
    expect(unread.headers["cache-control"]).toBe("no-cache")
  } finally {
    await web.close()
  }
})

test("a send with replyTo never passes my display name to the agent", async () => {
  await putProfile({ displayName: "Zelda Quill" })
  const reply = await storedReply()
  const res = await app.inject({ method: "POST", url: "/api/messages", headers: COOKIE, payload: { paneId: "w1:p1", text: "yes, merge it", replyTo: reply.id } })
  expect(res.statusCode).toBe(200)
  expect(engine.prompts).toHaveLength(1)
  expect(engine.prompts[0][1]).not.toContain("Zelda")
  expect(engine.prompts[0][1]).not.toContain("Quill")
})

function renameAgent(payload: Record<string, unknown>, paneId = "w1:p1", headers: Record<string, string> = COOKIE, url = `/api/agents/${paneId}`) {
  return app.inject({ method: "PATCH", url, headers, payload })
}

test("renaming an agent renames its tab, on a fresh tick, then refreshes once more", async () => {
  const ticks = countTicks()
  const res = await renameAgent({ name: "  fixer " })
  expect(res.statusCode).toBe(204)
  expect(engine.tabRenames).toEqual([["w1:t1", "fixer"]])
  expect(ticks()).toBe(2)
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.agents.find((agent: { paneId: string }) => agent.paneId === "w1:p1")).toMatchObject({ name: "fixer", gone: false })
})

test("renaming an agent keeps its account pin, so a resume stays on its login", async () => {
  const accounts = openAccountsStore({ dir, enabled: () => true, followsSession: (kind) => kind === "codex" })
  const work = (await accounts.add("codex", "Work"))!
  await accounts.setAgent({ paneId: "w1:p1", name: "alpha" }, "codex", work.id)
  const space = { id: "w1", label: "alpha" }
  accounts.folderFor({ kind: "codex", agent: { paneId: "w1:p1", name: "alpha" }, space, lead: false, fresh: true })
  await app.close()
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null, accounts })
  expect((await renameAgent({ name: "fixer" })).statusCode).toBe(204)
  const run = (name: string) => accounts.folderFor({ kind: "codex", agent: { paneId: "w1:p1", name }, space, lead: false, fresh: false })
  expect(run("fixer").folder).toBe(accounts.folderOf("codex", work.id))
  expect(run("alpha")).toEqual({ folder: null })
  await accounts.settled()
})

test("renaming an agent that is gone on the fresh tick is 404", async () => {
  expect((await renameAgent({ name: "fixer" }, "w9:p9")).statusCode).toBe(404)
  const snap = sampleSnapshot()
  engine.snap = { ...snap, agents: snap.agents.filter((agent) => agent.paneId !== "w1:p1") }
  expect((await renameAgent({ name: "fixer" })).statusCode).toBe(404)
  expect(engine.tabRenames).toHaveLength(0)
})

test("a bad agent name is 400 bad_name; another live agent's name in the space is 409 name_taken", async () => {
  for (const name of ["", "-x", "a b", "a/b", "x".repeat(41), 5, null, undefined]) {
    const res = await renameAgent({ name })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: "bad_name" })
  }
  for (const name of ["beta", "BETA", "Gamma"]) {
    const res = await renameAgent({ name })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toEqual({ error: "name_taken" })
  }
  expect(engine.tabRenames).toHaveLength(0)
})

test("an unchanged agent name is 204 without calling the engine; a case change is a rename", async () => {
  expect((await renameAgent({ name: " alpha " })).statusCode).toBe(204)
  expect(engine.tabRenames).toHaveLength(0)
  expect((await renameAgent({ name: "Alpha" })).statusCode).toBe(204)
  expect(engine.tabRenames).toEqual([["w1:t1", "Alpha"]])
})


test("a failed tab rename is 502 rename_failed", async () => {
  engine.tabRenameResult = { ok: false, error: "failed", detail: "boom" }
  const res = await renameAgent({ name: "fixer" })
  expect(res.statusCode).toBe(502)
  expect(res.json()).toEqual({ error: "rename_failed" })
})

test("a renamed agent still takes a 👍 on its reply from before the rename", async () => {
  await store.setManaged("w1:p1")
  const reply = await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "Merge it?", transcriptPath: "" })
  expect((await renameAgent({ name: "fixer" })).statusCode).toBe(204)
  const res = await app.inject({ method: "POST", url: `/api/messages/${reply.id}/reactions`, headers: COOKIE, payload: { emoji: "👍" } })
  expect(res.statusCode).toBe(200)
  expect(engine.prompts.at(-1)?.[0]).toBe("w1:p1")
})

test("renaming an agent needs the session cookie and a local Host, also on encoded paths", async () => {
  const attempts = [
    renameAgent({ name: "fixer" }, "w1:p1", pageHeaders()),
    renameAgent({ name: "fixer" }, "w1:p1", sessionHeaders("nope")),
    renameAgent({ name: "fixer" }, "w1:p1", { ...COOKIE, host: "evil.example" }),
  ]
  for (const res of await Promise.all(attempts)) expect(res.statusCode).toBe(403)
  for (const url of ["/%61pi/agents/w1:p1", "/API/agents/w1:p1", "/api//agents/w1:p1", "/api/%61gents/w1:p1"]) {
    expect([403, 404]).toContain((await renameAgent({ name: "fixer" }, "w1:p1", {}, url)).statusCode)
  }
  expect(engine.tabRenames).toHaveLength(0)
})

const RESETS_S = 1_800_000_000
const USAGE = {
  paneId: "w1:p1",
  sessionId: "s-1",
  modelId: "invented-model",
  context: { size: 200_000, usedPercentage: 62 },
  limits: { fiveHour: { usedPercentage: 41, resetsAt: RESETS_S }, sevenDay: null },
  costUsd: 0.5,
}

async function stateNow() {
  return (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
}

async function usageOf(paneId: string): Promise<unknown> {
  return (await stateNow()).agents.find((agent: { paneId: string }) => agent.paneId === paneId)?.usage
}

async function setupWithUsage(snap: EngineSnapshot, tracker: UsageTracker): Promise<void> {
  await app.close()
  engine = fakeEngine(snap)
  poller = createPoller(engine, store)
  await poller.tick()
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null, usage: tracker })
}

function pinPoller(stale: EngineSnapshot, fresh: EngineSnapshot | null): void {
  poller = { ...poller, tick: async () => structuredClone(fresh), current: () => stale }
}

async function rebuildWith(stale: EngineSnapshot, fresh: EngineSnapshot | null): Promise<void> {
  await app.close()
  pinPoller(stale, fresh)
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null })
}

test("closing a space decides on a fresh snapshot: an id now held by another space is confirm_mismatch, a gone space 404", async () => {
  const stale = sampleSnapshot()
  await rebuildWith(stale, { ...stale, spaces: [{ id: "w1", label: "infra" }] })
  const reused = await closeSpace({ confirmName: "alpha" })
  expect(reused.statusCode).toBe(400)
  expect(reused.json()).toEqual({ error: "confirm_mismatch" })
  await rebuildWith(stale, { ...stale, spaces: [] })
  expect((await closeSpace({ confirmName: "alpha" })).statusCode).toBe(404)
  await rebuildWith(stale, null)
  expect((await closeSpace({ confirmName: "alpha" })).statusCode).toBe(502)
  expect(engine.workspaceCloses).toHaveLength(0)
})

test("renaming a space decides on a fresh snapshot", async () => {
  const stale = sampleSnapshot()
  await rebuildWith(stale, { ...stale, spaces: [] })
  expect((await renameSpace({ name: "garden" })).statusCode).toBe(404)
  await rebuildWith(stale, { ...stale, spaces: [{ id: "w1", label: "alpha" }, { id: "w2", label: "garden" }] })
  expect((await renameSpace({ name: "garden" })).json()).toEqual({ error: "name_taken" })
  await rebuildWith(stale, null)
  expect((await renameSpace({ name: "garden" })).statusCode).toBe(502)
  expect(engine.renames).toHaveLength(0)
})

test("a space the engine cannot find on rename is 404", async () => {
  engine.renameResult = { ok: false, error: "not_found", detail: "gone" }
  expect((await renameSpace({ name: "garden" })).statusCode).toBe(404)
})

test("space and agent renames share the one-at-a-time guard", async () => {
  const release = holdCreation()
  const space = createSpace({ name: "garden", cwd: dir })
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect((await renameSpace({ name: "garden" })).json()).toEqual({ error: "busy" })
  expect((await renameAgent({ name: "fixer" })).json()).toEqual({ error: "busy" })
  release()
  expect((await space).statusCode).toBe(201)
  expect(engine.renames).toHaveLength(0)
  expect(engine.tabRenames).toHaveLength(0)
})

test("a new agent in a reused pane cannot take a 👍 meant for the renamed agent before it", async () => {
  await store.setManaged("w1:p1")
  const reply = await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "Merge it?", transcriptPath: "" })
  expect((await renameAgent({ name: "fixer" })).statusCode).toBe(204)
  const snap = sampleSnapshot()
  engine.snap = { ...snap, agents: snap.agents.map((agent) => (agent.paneId === "w1:p1" ? { ...agent, name: "docs", tabId: "w1:t7", sessionId: "s-9" } : agent)) }
  await poller.tick()
  const res = await app.inject({ method: "POST", url: `/api/messages/${reply.id}/reactions`, headers: COOKIE, payload: { emoji: "👍" } })
  expect(res.statusCode).toBe(404)
  expect(engine.prompts).toHaveLength(0)
})

function holdTick(): () => void {
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const tick = poller.tick
  poller.tick = async () => {
    await gate
    return tick()
  }
  return release
}

function goAhead(messageId: string) {
  return app.inject({ method: "POST", url: `/api/messages/${messageId}/reactions`, headers: COOKIE, payload: { emoji: "👍" } })
}

function withPane(paneId: string, extra: Partial<EngineSnapshot["agents"][number]>): EngineSnapshot {
  const snap = sampleSnapshot()
  return { ...snap, agents: snap.agents.map((agent) => (agent.paneId === paneId ? { ...agent, ...extra } : agent)) }
}

test("decisions are taken under the guard: a second rename or close while the first waits for its tick is busy", async () => {
  let release = holdTick()
  const first = renameSpace({ name: "garden" })
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect((await renameSpace({ name: "garden" })).json()).toEqual({ error: "busy" })
  expect((await renameAgent({ name: "fixer" })).json()).toEqual({ error: "busy" })
  release()
  expect((await first).statusCode).toBe(204)
  expect(engine.renames).toEqual([["w1", "garden"]])

  await app.close()
  await setup()
  release = holdTick()
  const closing = closeSpace({ confirmName: "alpha" })
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect((await closeSpace({ confirmName: "alpha" })).json()).toEqual({ error: "busy" })
  expect((await endAgent("w1:p1")).json()).toEqual({ error: "busy" })
  release()
  expect((await closing).statusCode).toBe(204)
  expect(engine.workspaceCloses).toEqual(["w1"])
})

test("creating a space or an agent decides on a fresh snapshot inside the guard", async () => {
  await app.close()
  const stale = sampleSnapshot()
  pinPoller(stale, { ...stale, spaces: [...stale.spaces, { id: "w2", label: "garden" }] })
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null })
  expect((await createSpace({ name: "garden", cwd: dir })).json()).toEqual({ error: "name_taken" })
  pinPoller(stale, { ...stale, agents: [...stale.agents, { ...stale.agents[0], paneId: "w1:p8", tabId: "w1:t8", name: "fresh" }] })
  await app.close()
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null })
  expect((await startAgent({ name: "fresh", kind: KIND, cwd: dir })).json()).toEqual({ error: "name_taken" })
  pinPoller(stale, { ...stale, spaces: [] })
  await app.close()
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null })
  expect((await startAgent({ name: "other", kind: KIND, cwd: dir })).statusCode).toBe(404)
  expect(engine.workspaceCreates).toHaveLength(0)
  expect(engine.creates).toHaveLength(0)
})

test("ending checks the name the dialog showed: a changed agent is 409 changed and nothing closes", async () => {
  const changed = await app.inject({ method: "DELETE", url: "/api/agents/w1:p1", headers: COOKIE, payload: { expectName: "fixer" } })
  expect(changed.statusCode).toBe(409)
  expect(changed.json()).toEqual({ error: "changed" })
  expect(engine.closes).toHaveLength(0)
  const same = await app.inject({ method: "DELETE", url: "/api/agents/w1:p1", headers: COOKIE, payload: { expectName: "ALPHA" } })
  expect(same.statusCode).toBe(204)
  expect(engine.closes).toEqual(["w1:t1"])
})

test("a 👍 never reaches an agent with another session than the one that wrote the reply", async () => {
  await store.setManaged("w1:p1")
  const reply = await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "Merge it?", transcriptPath: "", sessionId: "s-1" })
  // Restarted in the same pane under the same name.
  engine.snap = withPane("w1:p1", { sessionId: "s-2" })
  await poller.tick()
  const res = await goAhead(reply.id)
  expect(res.statusCode).toBe(409)
  expect(res.json()).toEqual({ error: "agent_changed" })
  expect(engine.prompts).toHaveLength(0)
  expect(store.reactions()).toHaveLength(0)
})

test("a 👍 on a reply from the same session goes through; an old reply without a session goes by name", async () => {
  await store.setManaged("w1:p1")
  const reply = await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "Merge it?", transcriptPath: "", sessionId: "s-1" })
  expect((await goAhead(reply.id)).statusCode).toBe(200)
  const old = await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "Ship it?", transcriptPath: "" })
  expect((await goAhead(old.id)).statusCode).toBe(200)
  expect(engine.prompts.map(([paneId]) => paneId)).toEqual(["w1:p1", "w1:p1"])
})

test("with no session on either side, a rename then a new agent in the same pane cannot take the old 👍", async () => {
  engine.snap = withPane("w1:p1", { sessionId: null })
  await poller.tick()
  await store.setManaged("w1:p1")
  const reply = await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "Merge it?", transcriptPath: "" })
  expect((await renameAgent({ name: "fixer" })).statusCode).toBe(204)
  engine.snap = withPane("w1:p1", { sessionId: null, name: "fixer" })
  await poller.tick()
  expect((await goAhead(reply.id)).statusCode).toBe(404)
  expect(engine.prompts).toHaveLength(0)
})

test("a 👍 decides on a fresh snapshot: a session changed since the last poll is agent_changed", async () => {
  await store.setManaged("w1:p1")
  const reply = await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "Merge it?", transcriptPath: "", sessionId: "s-1" })
  engine.snap = withPane("w1:p1", { sessionId: "s-2" })
  expect(poller.current()?.agents.find((agent) => agent.paneId === "w1:p1")?.sessionId).toBe("s-1")
  const res = await goAhead(reply.id)
  expect(res.statusCode).toBe(409)
  expect(res.json()).toEqual({ error: "agent_changed" })
  expect(engine.prompts).toHaveLength(0)
})

test("a 👍 on a reply with a session, to an agent that reports none, is agent_changed", async () => {
  await store.setManaged("w1:p1")
  const reply = await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "Merge it?", transcriptPath: "", sessionId: "s-1" })
  engine.snap = withPane("w1:p1", { sessionId: null })
  const res = await goAhead(reply.id)
  expect(res.statusCode).toBe(409)
  expect(res.json()).toEqual({ error: "agent_changed" })
  expect(engine.prompts).toHaveLength(0)
})

test("a 👍 while the engine is unreachable is 502 and sends nothing", async () => {
  await store.setManaged("w1:p1")
  const reply = await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "Merge it?", transcriptPath: "", sessionId: "s-1" })
  engine.snap = null
  expect((await goAhead(reply.id)).statusCode).toBe(502)
  expect(engine.prompts).toHaveLength(0)
  expect(store.reactions()).toHaveLength(0)
})

test("ending during a held creation is busy", async () => {
  const release = holdCreation()
  const space = createSpace({ name: "garden", cwd: dir })
  await new Promise((resolve) => setTimeout(resolve, 10))
  const res = await endAgent("w1:p1")
  expect(res.statusCode).toBe(409)
  expect(res.json()).toEqual({ error: "busy" })
  release()
  expect((await space).statusCode).toBe(201)
  expect(engine.closes).toHaveLength(0)
})

test("a tick that throws releases the guard", async () => {
  const tick = poller.tick
  poller.tick = async () => {
    throw new Error("boom")
  }
  expect((await renameSpace({ name: "garden" })).statusCode).toBe(502)
  expect((await endAgent("w1:p1")).statusCode).toBe(502)
  poller.tick = tick
  expect((await renameSpace({ name: "garden" })).statusCode).toBe(204)
})

const ABOUT = { topic: "Billing rewrite", links: [{ label: "Repo", url: "https://example.com/repo" }] }
const ALPHA = { id: "w1", label: "alpha" }

function putAbout(payload: Record<string, unknown>, workspaceId = "w1", headers: Record<string, string> = COOKIE) {
  return app.inject({ method: "PUT", url: `/api/spaces/${workspaceId}/about`, headers, payload })
}

async function startFresh(): Promise<void> {
  expect((await startIn(dir)).statusCode).toBe(201)
  engine.snap?.agents.push({ paneId: "w1:p9", tabId: "w1:t9", workspaceId: "w1", name: "fresh", agentType: KIND, status: "idle", sessionId: "s-9", cwd: dir })
  await poller.tick()
}

test("a space's topic and links are saved and shown in state", async () => {
  expect((await putAbout(ABOUT)).statusCode).toBe(204)
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.spaces[0]).toMatchObject(ABOUT)
  expect(spaceHomes.about(ALPHA)).toEqual(ABOUT)
})

test("the about route keeps auto links the page never saw and removes those it dropped", async () => {
  const source = { paneId: "w1:p1", agentName: "Ada", messageId: "m1", at: "2026-12-01T10:00:00.000Z" }
  const pr = (n: number) => ({ label: `PR #${n} · widgets`, url: `https://github.com/acme/widgets/pull/${n}`, auto: source })
  await spaceHomes.editAutoLinks(ALPHA, (current) => ({ auto: { ...current.auto, shown: [pr(1), pr(2)] } }))
  expect((await putAbout(ABOUT)).statusCode).toBe(204)
  expect(spaceHomes.autoLinks(ALPHA).shown).toEqual([pr(1), pr(2)])
  expect((await putAbout({ ...ABOUT, autoSeen: ["pr:github.com/acme/widgets#1"], autoKept: [] })).statusCode).toBe(204)
  expect(spaceHomes.autoLinks(ALPHA)).toEqual({ shown: [pr(2)], more: [], removed: ["pr:github.com/acme/widgets#1"] })
  const state = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json()
  expect(state.spaces[0].autoLinks.map((link: { id: string }) => link.id)).toEqual(["pr:github.com/acme/widgets#2"])
})

test("an auto-written topic shows when it was written, and the owner can restore the previous one", async () => {
  const restore = (payload: Record<string, unknown>, workspaceId = "w1") => app.inject({ method: "POST", url: `/api/spaces/${workspaceId}/about/restore`, headers: COOKIE, payload })
  expect((await putAbout(ABOUT)).statusCode).toBe(204)
  await spaceHomes.editAutoLinks(ALPHA, () => ({ topic: "PR #1 · widgets: open" }))
  const before = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json().spaces[0]
  expect(before).toMatchObject({ topic: "PR #1 · widgets: open", topicAutoAt: expect.any(String), topicHistory: [{ text: ABOUT.topic, by: "owner" }] })
  expect((await restore({ index: 0 })).statusCode).toBe(204)
  const after = (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json().spaces[0]
  expect(after.topic).toBe(ABOUT.topic)
  expect(after.topicAutoAt).toBeUndefined()
  expect(after.topicHistory[0]).toMatchObject({ text: "PR #1 · widgets: open", by: "auto" })
  expect((await restore({ index: 5 })).statusCode).toBe(404)
  expect((await restore({ index: "0" })).statusCode).toBe(400)
  expect((await restore({ index: 0 }, "w9")).statusCode).toBe(404)
})

test("the about route checks its body, the space and the session", async () => {
  expect((await putAbout({ topic: "x".repeat(201), links: [] })).json()).toEqual({ error: "bad_topic" })
  const bad = await putAbout({ topic: "", links: [{ label: "a", url: "javascript:alert(1)" }] })
  expect(bad.statusCode).toBe(400)
  expect(bad.json()).toEqual({ error: "bad_url", index: 0 })
  expect((await putAbout(ABOUT, "w9")).statusCode).toBe(404)
  expect((await putAbout(ABOUT, "w1", { "content-type": "application/json" })).statusCode).toBe(403)
  const { "x-standup": _header, ...withoutHeader } = COOKIE
  expect((await putAbout(ABOUT, "w1", withoutHeader)).statusCode).toBe(403)
  expect(spaceHomes.about(ALPHA)).toEqual({ topic: "", links: [] })
})

test("a space's emoji is saved, shown in state, cleared, and checked", async () => {
  const putEmoji = (payload: Record<string, unknown>, workspaceId = "w1", headers: Record<string, string> = COOKIE) =>
    app.inject({ method: "PUT", url: `/api/spaces/${workspaceId}/emoji`, headers, payload })
  const spaceState = async () => (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json().spaces[0]
  expect((await putEmoji({ emoji: "🌱" })).statusCode).toBe(204)
  expect((await spaceState()).emoji).toBe("🌱")
  expect((await putEmoji({ emoji: "ab" })).json()).toEqual({ error: "bad_emoji" })
  expect((await putEmoji({})).statusCode).toBe(400)
  expect((await putEmoji({ emoji: "🌱" }, "w9")).statusCode).toBe(404)
  const { "x-standup": _header, ...withoutHeader } = COOKIE
  expect((await putEmoji({ emoji: "" }, "w1", withoutHeader)).statusCode).toBe(403)
  expect((await putEmoji({ emoji: "" })).statusCode).toBe(204)
  expect("emoji" in (await spaceState())).toBe(false)
  expect(engine.renames).toEqual([])
})

test("a new agent's first prompt carries the space's topic and links once", async () => {
  await putAbout(ABOUT)
  await startFresh()
  expect((await postMessage("w1:p9", "fix the build")).statusCode).toBe(200)
  expect((await postMessage("w1:p9", "and the tests")).statusCode).toBe(200)
  const context = `About this space (alpha): Billing rewrite\nLinks:\n- Repo: https://example.com/repo\n\n${RECORD_DECISION_LINE}`
  // A new agent leads with helpers by default.
  const instructions = `${REPLY_INSTRUCTION}\n\n${DELEGATE_INSTRUCTION}`
  expect(engine.prompts[0]).toEqual(["w1:p9", `fix the build\n\n${context}\n\n${instructions}`])
  expect(engine.prompts[1]).toEqual(["w1:p9", `and the tests\n\n${instructions}`])
  expect(store.all().map((message) => (message.kind === "prompt" ? message.text : null))).toEqual(["fix the build", "and the tests"])
})

test("a refused first prompt keeps the context for the next one; agents the app did not start never get it", async () => {
  await putAbout(ABOUT)
  await startFresh()
  engine.promptResult = { ok: false, error: "agent_blocked", detail: "" }
  expect((await postMessage("w1:p9", "fix the build")).statusCode).toBe(409)
  engine.promptResult = { ok: true }
  await postMessage("w1:p9", "fix the build")
  await postMessage("w1:p1", "hello there")
  expect(engine.prompts[1][1]).toContain("About this space (alpha)")
  expect(engine.prompts[2][1]).not.toContain("About this space")
})

test("an agent command typed alone goes exactly as written and leaves the first prompt's context for the next message", async () => {
  await putAbout(ABOUT)
  await startFresh()
  expect((await postMessage("w1:p9", "/compact")).statusCode).toBe(200)
  expect((await postMessage("w1:p9", "/review 12")).statusCode).toBe(200)
  expect((await postMessage("w1:p9", "fix the build")).statusCode).toBe(200)
  expect(engine.prompts[0]).toEqual(["w1:p9", "/compact"])
  expect(engine.prompts[1]).toEqual(["w1:p9", "/review 12"])
  expect(engine.prompts[2][1]).toContain("About this space (alpha)")
  expect(engine.prompts[2][1]).toContain(REPLY_INSTRUCTION)
  const prompts = store.all().filter((message) => message.kind === "prompt")
  expect(prompts.map((message) => message.kind === "prompt" && message.command === true)).toEqual([true, true, false])
})

test("a command leaves nothing pending, and text that is not one line of /name is a normal message", async () => {
  await postMessage("w1:p1", "/compact")
  expect(engine.prompts.at(-1)).toEqual(["w1:p1", "/compact"])
  // Nothing is left pending, so the model switch is not refused as busy.
  const switched = await app.inject({ method: "PUT", url: "/api/agents/w1:p1/model", headers: { ...COOKIE, "content-type": "application/json" }, payload: JSON.stringify({ model: "opus", expectName: "alpha" }) })
  expect(switched.statusCode).toBe(204)
  await postMessage("w1:p2", "/usr/bin is missing\nplease check")
  expect(engine.prompts.at(-1)?.[1]).toContain(REPLY_INSTRUCTION)
})

function groupCall(method: "POST" | "PATCH" | "DELETE" | "PUT", url: string, payload?: Record<string, unknown>, headers: Record<string, string> = COOKIE) {
  return app.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) })
}

async function stateGroups(): Promise<unknown> {
  return (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json().groups
}

async function newGroup(name: string): Promise<string> {
  const res = await groupCall("POST", "/api/groups", { name })
  expect(res.statusCode).toBe(201)
  return res.json().id
}

test("groups are created, renamed, collapsed, moved and deleted through the api, never in the engine", async () => {
  const reviews = await newGroup("Reviews")
  const migration = await newGroup("Migration")
  expect((await groupCall("PUT", "/api/spaces/w1/group", { groupId: reviews })).statusCode).toBe(204)
  expect((await groupCall("PATCH", `/api/groups/${migration}`, { move: "up" })).statusCode).toBe(204)
  expect((await groupCall("PATCH", `/api/groups/${reviews}`, { collapsed: true })).statusCode).toBe(204)
  expect((await groupCall("PATCH", `/api/groups/${reviews}`, { name: "Code reviews", emoji: "🔧" })).statusCode).toBe(204)
  expect(await stateGroups()).toEqual([
    { id: migration, name: "Migration", emoji: "", collapsed: false, spaceIds: [] },
    { id: reviews, name: "Code reviews", emoji: "🔧", collapsed: true, spaceIds: ["w1"] },
  ])
  expect((await groupCall("DELETE", `/api/groups/${reviews}`)).statusCode).toBe(204)
  expect(await stateGroups()).toEqual([{ id: migration, name: "Migration", emoji: "", collapsed: false, spaceIds: [] }])
  expect(engine.renames).toEqual([])
})

test("group routes check names, bodies, ids and the session", async () => {
  const id = await newGroup("Reviews")
  expect((await groupCall("POST", "/api/groups", { name: "reviews" })).json()).toEqual({ error: "name_taken" })
  expect((await groupCall("POST", "/api/groups", { name: "a\nb" })).statusCode).toBe(400)
  expect((await groupCall("POST", "/api/groups", { name: "x".repeat(41) })).statusCode).toBe(400)
  expect((await groupCall("PATCH", `/api/groups/${id}`, { name: "A", collapsed: true })).statusCode).toBe(400)
  expect((await groupCall("PATCH", `/api/groups/${id}`, { move: "left" })).statusCode).toBe(400)
  expect((await groupCall("PATCH", `/api/groups/${id}`, { emoji: "ab" })).json()).toEqual({ error: "bad_emoji" })
  expect((await groupCall("PATCH", `/api/groups/${id}`, { emoji: "🧪", collapsed: true })).statusCode).toBe(400)
  expect((await groupCall("POST", "/api/groups", { name: "Other", emoji: 5 })).statusCode).toBe(400)
  expect((await groupCall("PATCH", `/api/groups/${id}`, { emoji: "🧪" })).statusCode).toBe(204)
  expect(await stateGroups()).toEqual([{ id, name: "Reviews", emoji: "🧪", collapsed: false, spaceIds: [] }])
  expect((await groupCall("PATCH", "/api/groups/nope", { collapsed: true })).statusCode).toBe(404)
  expect((await groupCall("PUT", "/api/spaces/w1/group", { groupId: "nope" })).statusCode).toBe(404)
  expect((await groupCall("PUT", "/api/spaces/w9/group", { groupId: id })).statusCode).toBe(404)
  expect((await groupCall("PUT", "/api/spaces/w1/group", { groupId: 5 })).statusCode).toBe(400)
  expect((await groupCall("POST", "/api/groups", { name: "Other" }, { "content-type": "application/json" })).statusCode).toBe(403)
  const { "x-standup": _header, ...withoutHeader } = COOKIE
  expect((await groupCall("DELETE", `/api/groups/${id}`, undefined, withoutHeader)).statusCode).toBe(403)
  for (let i = 1; i < 30; i++) await newGroup(`G${i}`)
  expect((await groupCall("POST", "/api/groups", { name: "One more" })).json()).toEqual({ error: "too_many" })
})

test("spaces are dragged into groups and reordered, and groups placed, without touching the engine", async () => {
  await setup({ spaces: [{ id: "w1", label: "alpha" }, { id: "w2", label: "beta" }, { id: "w3", label: "gamma" }], agents: [] })
  const spaceIds = async (): Promise<string[]> => (await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })).json().spaces.map((space: { id: string }) => space.id)
  const reviews = await newGroup("Reviews")
  const migration = await newGroup("Migration")
  expect((await groupCall("PUT", "/api/spaces/w3/place", { groupId: null, before: "w1" })).statusCode).toBe(204)
  expect(await spaceIds()).toEqual(["w3", "w1", "w2"])
  expect((await groupCall("PUT", "/api/spaces/w1/place", { groupId: reviews, before: null })).statusCode).toBe(204)
  expect((await groupCall("PATCH", `/api/groups/${migration}`, { before: reviews })).statusCode).toBe(204)
  expect(await stateGroups()).toEqual([
    { id: migration, name: "Migration", emoji: "", collapsed: false, spaceIds: [] },
    { id: reviews, name: "Reviews", emoji: "", collapsed: false, spaceIds: ["w1"] },
  ])
  expect((await groupCall("PUT", "/api/spaces/w1/place", { groupId: reviews, before: "w9" })).statusCode).toBe(404)
  expect((await groupCall("PUT", "/api/spaces/w1/place", { groupId: "nope", before: null })).statusCode).toBe(404)
  expect((await groupCall("PUT", "/api/spaces/w9/place", { groupId: null, before: null })).statusCode).toBe(404)
  expect((await groupCall("PUT", "/api/spaces/w1/place", { groupId: null })).statusCode).toBe(400)
  expect((await groupCall("PUT", "/api/spaces/w1/place", { groupId: 5, before: null })).statusCode).toBe(400)
  expect((await groupCall("PUT", "/api/spaces/w1/place", { groupId: null, before: "" })).statusCode).toBe(400)
  expect((await groupCall("PATCH", `/api/groups/${reviews}`, { before: 3 })).statusCode).toBe(400)
  expect((await groupCall("PATCH", `/api/groups/${reviews}`, { before: "nope" })).statusCode).toBe(404)
  const { "x-standup": _header, ...withoutHeader } = COOKIE
  expect((await groupCall("PUT", "/api/spaces/w1/place", { groupId: null, before: null }, withoutHeader)).statusCode).toBe(403)
  expect(engine.renames).toEqual([])
})

test("a space keeps its group across a rename and leaves it when closed", async () => {
  const id = await newGroup("Reviews")
  await groupCall("PUT", "/api/spaces/w1/group", { groupId: id })
  expect((await app.inject({ method: "PATCH", url: "/api/spaces/w1", headers: COOKIE, payload: { name: "alpha2" } })).statusCode).toBe(204)
  expect(await stateGroups()).toEqual([{ id, name: "Reviews", emoji: "", collapsed: false, spaceIds: ["w1"] }])
  expect((await app.inject({ method: "DELETE", url: "/api/spaces/w1", headers: COOKIE, payload: { confirmName: "alpha2" } })).statusCode).toBe(204)
  engine.snap?.spaces.push({ id: "w1", label: "alpha2" })
  await poller.tick()
  expect(await stateGroups()).toEqual([{ id, name: "Reviews", emoji: "", collapsed: false, spaceIds: [] }])
})

test("state carries each live agent's checkout from the folder cache", async () => {
  await app.close()
  const looked: string[][] = []
  const agentFolders = {
    refresh: async (cwds: string[]) => {
      looked.push(cwds)
    },
    get: (cwd: string) => (cwd === "C:/work/alpha" ? { repo: "shop", branch: "fix-1", isWorktree: true } : undefined),
  }
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null, agentFolders })
  const res = await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })
  const agents: { paneId: string; folder: unknown }[] = res.json().agents
  expect(looked).toEqual([["C:/work/alpha", "C:/work/beta", "C:/work/alpha"]])
  expect(agents.find((agent) => agent.paneId === "w1:p1")?.folder).toEqual({ repo: "shop", branch: "fix-1", isWorktree: true })
  expect(agents.find((agent) => agent.paneId === "w1:p2")?.folder).toBeNull()
})

test("state carries the open PR for each agent's branch and the sign-in hint", async () => {
  await app.close()
  const asked: { cwd: string; branch: string | null }[][] = []
  const pr = { number: 12, title: "Fix cart", url: "https://github.com/acme/shop/pull/12", isDraft: false }
  const agentFolders = {
    refresh: async () => undefined,
    get: (cwd: string) => (cwd === "C:/work/alpha" ? { repo: "shop", branch: "fix-1", isWorktree: true } : null),
  }
  const agentPrs = {
    refresh: (checkouts: { cwd: string; branch: string | null }[]) => {
      asked.push(checkouts)
    },
    get: (cwd: string) => (cwd === "C:/work/alpha" ? pr : null),
    needsSignIn: () => true,
    idle: async () => undefined,
  }
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: KEY, hookToken: TOKEN, webRoot: null, agentFolders, agentPrs })
  const res = await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })
  const body: { prsNeedSignIn?: boolean; agents: { paneId: string; pr?: unknown }[] } = res.json()
  expect(asked[0]).toContainEqual({ cwd: "C:/work/alpha", branch: "fix-1" })
  expect(asked[0]).toContainEqual({ cwd: "C:/work/beta", branch: null })
  expect(body.agents.find((agent) => agent.paneId === "w1:p1")?.pr).toEqual(pr)
  // No branch, no PR field.
  expect(body.agents.find((agent) => agent.paneId === "w1:p2")?.pr).toBeUndefined()
  expect(body.prsNeedSignIn).toBe(true)
})

test("state has no PRs and no hint without a PR lookup", async () => {
  const res = await app.inject({ method: "GET", url: "/api/state", headers: COOKIE })
  const body: { prsNeedSignIn?: boolean; agents: { pr?: unknown }[] } = res.json()
  expect(body.prsNeedSignIn).toBeUndefined()
  expect(body.agents.every((agent) => agent.pr === undefined)).toBe(true)
})

test("a second instance's cookie does not sign the first out: the name is per data folder", async () => {
  const { cookieNameFor } = await import("../../src/server/http/sessionGate.js")
  expect(cookieNameFor("C:/Users/x/.got6-old")).not.toBe(cookieNameFor("C:/Users/x/.got6-process-try"))
  expect(cookieNameFor("C:/Users/x/.got6-old")).toBe(cookieNameFor("C:/Users/x/.got6-old"))
  expect(cookieNameFor("C:/Users/x/.got6-old")).toMatch(/^hc_key_[0-9a-f]{10}$/)
})

test("the lead's calls never change an agent marked mine; the owner's still do", async () => {
  const lead = { ...COOKIE, "x-got6-lead": "1" }
  expect((await app.inject({ method: "PUT", url: "/api/agents/w1:p1/mine", headers: COOKIE, payload: { expectName: "alpha", on: true } })).statusCode).toBe(204)
  const renamed = await renameAgent({ name: "fixer" }, "w1:p1", lead)
  expect(renamed.statusCode).toBe(403)
  expect(renamed.json()).toEqual({ error: "mine" })
  expect((await app.inject({ method: "PUT", url: "/api/agents/w1:p1/delegate", headers: lead, payload: { on: true } })).statusCode).toBe(403)
  expect((await app.inject({ method: "PUT", url: "/api/agents/w1:p1/model", headers: lead, payload: { expectName: "alpha", model: "opus" } })).statusCode).toBe(403)
  expect((await app.inject({ method: "POST", url: "/api/agents/w1:p1/fresh", headers: lead, payload: { expectName: "alpha" } })).statusCode).toBe(403)
  expect((await app.inject({ method: "POST", url: "/api/agents/w1:p1/handover", headers: lead, payload: { expectName: "alpha" } })).statusCode).toBe(403)
  expect(engine.tabRenames).toEqual([])
  expect((await renameAgent({ name: "fixer" })).statusCode).toBe(204)
})

test("the lead's space delete is 409 agents_running while an agent works; once all are idle it goes", async () => {
  const lead = { ...COOKIE, [LEAD_HEADER]: "1" }
  const refused = await closeSpace({ confirmName: "alpha" }, "w1", lead)
  expect(refused.statusCode).toBe(409)
  expect(refused.json()).toEqual({ error: "agents_running", agents: ["beta"] })
  expect(engine.workspaceCloses).toHaveLength(0)
  engine.snap = { ...sampleSnapshot(), agents: sampleSnapshot().agents.map((agent) => ({ ...agent, status: "idle" as const })) }
  expect((await closeSpace({ confirmName: "alpha" }, "w1", lead)).statusCode).toBe(204)
  expect(engine.workspaceCloses).toEqual(["w1"])
})
