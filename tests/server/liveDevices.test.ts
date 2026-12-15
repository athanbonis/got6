import { request as httpRequest } from "node:http"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createStateEvents, EVENTS_ROUTE } from "../../src/server/http/stateEvents.js"
import { createSettingsService, type SettingsService } from "../../src/server/settings/settingsService.js"
import { createMemorySettingsStore } from "../../src/server/settings/settingsStore.js"

import { createPhoneStore, FULL_IDLE_MS, type PhoneStore } from "../../src/server/phone/deviceStore.js"
import { runGit } from "../../src/server/core/git.js"
import { createMemoryLeadDesk, type LeadDesk } from "../../src/server/lead/leadDesk.js"
import { type NewDecision } from "../../src/shared/leadDesk.js"
import { createLeadDone } from "../../src/server/lead/leadDone.js"
import { createOpenLinks, type OpenLinks } from "../../src/server/core/openLinks.js"
import { createPairing, type Pairing } from "../../src/server/phone/pairing.js"
import { createPermissionRequests } from "../../src/server/permissions/permissions.js"
import { createMemoryFirstRun } from "../../src/server/settings/firstRunStore.js"
import { setupCheck } from "../../src/shared/firstRun.js"
import { memoryPeopleFiles, openPeople } from "../../src/server/lead/people.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

// Two pages at once: the desk and a paired Full access device on the phone listener. A fake engine only; no real agent starts.

const KEY = "session-key-123"
const COOKIE_NAME = "hc_key"
const DEVICE_COOKIE = `${COOKIE_NAME}_device`

let dir: string
let store: Store
let engine: FakeEngine
let poller: Poller
let app: FastifyInstance
let phoneStore: PhoneStore
let pairing: Pairing
let openLinks: OpenLinks
let time: number
let desktopPort: number
let leadDesk: LeadDesk
// Removals from the Claude Code settings through the Setup page; never from a device.
let hooksApplied: number
let events: ReturnType<typeof createStateEvents>
let settings: SettingsService

interface Sent {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
  json(): any
}

// A raw HTTP request, so Host, Origin and Fetch Metadata can be anything a browser or an attacker might send.
function send(port: number, method: string, url: string, headers: Record<string, string>, body?: unknown): Promise<Sent> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const req = httpRequest({ host: "127.0.0.1", port, method, path: url, setHost: false, headers: { ...headers, ...(payload === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) }) } }, (res) => {
      let text = ""
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => (text += chunk))
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text, json: () => JSON.parse(text) }))
    })
    req.on("error", reject)
    req.end(payload)
  })
}

const desktop = (method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url, headers: sessionHeaders(KEY), ...(payload === undefined ? {} : { payload: payload as object }) })

async function phoneOn(): Promise<number> {
  const res = await desktop("PUT", "/api/phone", { on: true, address: "127.0.0.1" })
  expect(res.statusCode).toBe(200)
  // It listens only while a code is open or a device is paired.
  pairing.start("lead")
  const url: string = (await desktop("GET", "/api/phone")).json().url
  return Number(new URL(url).port)
}

let phonePort: number
const phoneHost = () => `127.0.0.1:${phonePort}`
// What the phone's own page sends.
const phoneHeaders = (extra: Record<string, string> = {}): Record<string, string> => ({ host: phoneHost(), origin: `http://${phoneHost()}`, "sec-fetch-site": "same-origin", "x-standup": "1", ...extra })
const withDevice = (token: string, extra: Record<string, string> = {}) => phoneHeaders({ cookie: `${DEVICE_COOKIE}=${token}`, ...extra })
const phone = (method: string, url: string, headers: Record<string, string>, body?: unknown) => send(phonePort, method, url, headers, body)

async function newCode(scope?: "lead" | "full"): Promise<string> {
  const res = await desktop("POST", "/api/phone/pairing", scope === undefined ? undefined : { scope })
  expect(res.statusCode).toBe(200)
  phonePort = Number(new URL(res.json().pairUrl).port)
  return res.json().code
}

function tokenFrom(res: Sent): string {
  const cookie = String(res.headers["set-cookie"])
  const match = new RegExp(`${DEVICE_COOKIE}=([^;]+)`).exec(cookie)
  if (!match?.[1]) throw new Error(`no device cookie in ${cookie}`)
  return match[1]
}

async function pair(name = "Pixel 8", scope?: "lead" | "full"): Promise<string> {
  const res = await phone("POST", "/api/phone/pair", phoneHeaders(), { code: await newCode(scope), name })
  expect(res.status).toBe(200)
  return tokenFrom(res)
}

async function build(options: { allowLoopback: boolean }): Promise<void> {
  engine = fakeEngine(sampleSnapshot())
  poller = createPoller(engine, store)
  await poller.tick()
  const people = await openPeople(memoryPeopleFiles())
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  const homes = await openSpaceHomes(dir)
  phoneStore = createPhoneStore({ file: null, now: () => time })
  pairing = createPairing(() => time)
  openLinks = createOpenLinks()
  events = createStateEvents({ coalesceMs: 1 })
  settings = createSettingsService({ store: createMemorySettingsStore(), sources: () => ({ user: {}, policy: {} }) })
  leadDesk = createMemoryLeadDesk()
  app = buildApp({
    engine, store, poller, spaceHomes: homes, profile, sessionKey: KEY, hookToken: "hook-token", webRoot: null, openLinks, people,
    leadDesk, leadDone: createLeadDone({ append: async () => undefined }), managed: { root: path.join(dir, "Got6"), git: runGit }, signIn: { deliver: () => undefined, used: () => undefined },
    permissions: { endpoint: { find: () => null }, requests: createPermissionRequests() },
    setup: { firstRun: createMemoryFirstRun(), check: async (id) => setupCheck(id, "ready", "", { account: { name: "me@example.com", plan: "max" } }), hooks: { state: async () => ({ state: "found", items: [] }), apply: async () => { hooksApplied++; return [] } } },
    schedule: { initial: null, save: () => undefined }, stateEvents: events, got6Settings: settings,
    phone: { store: phoneStore, pairing, interfaces: () => ({}), now: () => time, ...(options.allowLoopback ? { allowAddress: () => true, portFor: () => 0 } : {}) },
  })
  await app.listen({ host: "127.0.0.1", port: 0 })
  const address = app.server.address()
  desktopPort = typeof address === "object" && address !== null ? address.port : 0
}

beforeEach(async () => {
  dir = await makeTempDir("got6-phone-")
  store = await openStore(dir)
  time = 1_000_000
  hooksApplied = 0
  await build({ allowLoopback: true })
  phonePort = await phoneOn()
})
afterEach(async () => {
  await app.close()
  await removeTempDir(dir)
})

async function startLead(): Promise<string> {
  const started = await desktop("POST", "/api/lead-desk/start")
  expect(started.statusCode).toBe(201)
  const { workspaceId, paneId } = started.json()
  engine.snap?.agents.push({ paneId, tabId: "w1:t9", workspaceId, name: "Got6", agentType: "claude", status: "idle", sessionId: "s-lead", cwd: path.join(dir, "Got6", "spaces", "lead-desk") })
  await poller.tick()
  return paneId
}

const deviceId = (name: string): string => phoneStore.devices().find((device) => device.name === name)?.id ?? ""
// The desk's page and a device's page, each with its own tab id.
const deskTab = (tab = "desk-tab") => ({ ...sessionHeaders(KEY), "x-got6-tab": tab })
const deskCall = (method: "GET" | "POST", url: string, payload?: unknown, tab = "desk-tab") =>
  app.inject({ method, url, headers: deskTab(tab), ...(payload === undefined ? {} : { payload: payload as object }) })
const deviceCall = (token: string, method: string, url: string, body?: unknown, tab = "phone-tab") => phone(method, url, withDevice(token, { "x-got6-tab": tab }), body)

interface Stream {
  status: number
  ended: Promise<void>
  close(): void
}

// What an EventSource on the device's page sends: the device cookie and Fetch Metadata, no app header.
function openDeviceStream(token: string): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port: phonePort, path: EVENTS_ROUTE, setHost: false, headers: { host: phoneHost(), cookie: `${DEVICE_COOKIE}=${token}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", accept: "text/event-stream" } }, (res) => {
      res.resume()
      const ended = new Promise<void>((done) => res.on("close", () => done()))
      resolve({ status: res.statusCode ?? 0, ended, close: () => req.destroy() })
    })
    req.on("error", reject)
    req.end()
  })
}

test("a Full access device opens the event stream without the app header; a Lead-only one can't", async () => {
  const full = await pair("Laptop", "full")
  const lead = await pair("Pixel 8")
  const stream = await openDeviceStream(full)
  expect(stream.status).toBe(200)
  await expect.poll(() => events.open().map((one) => one.owner)).toEqual([deviceId("Laptop")])
  const refused = await openDeviceStream(lead)
  expect(refused.status).toBe(403)
  // Without Sec-Fetch-Site: same-origin the app header is still needed.
  const plain = await phone("GET", EVENTS_ROUTE, { host: phoneHost(), cookie: `${DEVICE_COOKIE}=${full}` })
  expect(plain.status).toBe(403)
  stream.close()
})

test("lowering a device to Lead only ends its streams at once; removing one or all does too", async () => {
  const laptop = await pair("Laptop", "full")
  const tablet = await pair("Tablet", "full")
  const first = await openDeviceStream(laptop)
  const second = await openDeviceStream(tablet)
  await expect.poll(() => events.open().length).toBe(2)
  expect((await desktop("PATCH", `/api/phone/devices/${deviceId("Laptop")}`, { scope: "lead" })).statusCode).toBe(200)
  await first.ended
  expect(events.open().map((one) => one.owner)).toEqual([deviceId("Tablet")])
  // Raising a device's scope ends nothing.
  expect((await desktop("PATCH", `/api/phone/devices/${deviceId("Tablet")}`, { scope: "full" })).statusCode).toBe(200)
  expect(events.open()).toHaveLength(1)
  expect((await desktop("DELETE", `/api/phone/devices/${deviceId("Tablet")}`)).statusCode).toBe(200)
  await second.ended
  expect(events.open()).toHaveLength(0)
  const again = await pair("Phone", "full")
  const third = await openDeviceStream(again)
  await expect.poll(() => events.open().length).toBe(1)
  expect((await desktop("DELETE", "/api/phone/devices")).statusCode).toBe(200)
  await third.ended
  expect(events.open()).toHaveLength(0)
})

test("a stream ends when the device's sign-in runs out", async () => {
  const stream = await openDeviceStream(await pair("Laptop", "full"))
  await expect.poll(() => events.open().length).toBe(1)
  time += FULL_IDLE_MS + 1
  events.changed()
  await stream.ended
  expect(events.open()).toHaveLength(0)
})

test("turning phone access off ends device streams", async () => {
  const stream = await openDeviceStream(await pair("Laptop", "full"))
  await expect.poll(() => events.open().length).toBe(1)
  expect((await desktop("PUT", "/api/phone", { on: false })).statusCode).toBe(200)
  await stream.ended
  await expect.poll(() => events.open().length).toBe(0)
})

test("the desk and a device send to one agent at once: each message stored once, in the order the agent got them", async () => {
  const full = await pair("Laptop", "full")
  const [fromDesk, fromDevice] = await Promise.all([
    deskCall("POST", "/api/messages", { paneId: "w1:p1", text: "from the desk" }),
    deviceCall(full, "POST", "/api/messages", { paneId: "w1:p1", text: "from the laptop" }),
  ])
  expect(fromDesk.statusCode).toBe(200)
  expect(fromDevice.status).toBe(200)
  const prompts = store.all().filter((message) => message.kind === "prompt" && message.paneId === "w1:p1")
  expect(prompts.map((message) => (message.kind === "prompt" ? message.text : ""))).toEqual(engine.prompts.map(([, text]) => text.split("\n\n")[0]))
  expect(prompts).toHaveLength(2)
  // Only the device's message carries a device name.
  expect(prompts.find((message) => message.kind === "prompt" && message.text === "from the laptop")).toMatchObject({ device: "Laptop" })
  expect(prompts.find((message) => message.kind === "prompt" && message.text === "from the desk")).not.toHaveProperty("device")
})

test("two answers to one card: one wins, the other is told where it was answered", async () => {
  await startLead()
  const full = await pair("Laptop", "full")
  const result = await leadDesk.addDecision({ title: "Ship today?", options: ["Yes", "No"], pick: null, why: "", assumed: [], priority: "today", about: { workspaceId: null, space: null, paneId: null, agent: null, sessionId: null, pr: null } })
  if (!result.ok) throw new Error(result.error)
  const url = `/api/lead-desk/decisions/${result.decision.id}/answer`
  const [desk, device] = await Promise.all([deskCall("POST", url, { option: 0, text: "Yes" }), deviceCall(full, "POST", url, { option: 1, text: "No" })])
  const statuses = [desk.statusCode, device.status].sort()
  expect(statuses).toEqual([200, 409])
  const winner = desk.statusCode === 200 ? "This PC" : "Laptop"
  // At the same instant the shared guard refuses the second (busy); a moment later the card says where it was answered.
  const loser = desk.statusCode === 200 ? device.json() : desk.json()
  expect(["busy", "answered"]).toContain(loser.error)
  const retry = desk.statusCode === 200 ? await deviceCall(full, "POST", url, { option: 1, text: "No" }) : null
  const retried = retry === null ? await deskCall("POST", url, { option: 0, text: "Yes" }) : null
  expect(retry?.status ?? retried?.statusCode).toBe(409)
  expect(retry?.json() ?? retried?.json()).toEqual({ error: "answered", device: winner })
  expect(leadDesk.data().decisions.find((decision) => decision.id === result.decision.id)?.answer?.device).toBe(winner)
  // The lead heard one answer only.
  expect(engine.prompts).toHaveLength(1)
})

test("typing shows to the other page only, and a sent message ends it", async () => {
  const full = await pair("Laptop", "full")
  expect((await deviceCall(full, "POST", "/api/presence", { typing: "w1:p1" })).status).toBe(204)
  const desk = (await deskCall("GET", "/api/state")).json().presence
  expect(desk.typing).toEqual([{ paneId: "w1:p1", device: "Laptop" }])
  expect(desk.devices.sort()).toEqual(["Laptop", "This PC"])
  const own = (await deviceCall(full, "GET", "/api/state")).json().presence
  expect(own.typing).toEqual([])
  // Another tab on the same device is another page: it sees it.
  expect((await deviceCall(full, "GET", "/api/state", undefined, "other-tab")).json().presence.typing).toHaveLength(1)
  expect((await deviceCall(full, "POST", "/api/messages", { paneId: "w1:p1", text: "hi" })).status).toBe(200)
  expect((await deskCall("GET", "/api/state")).json().presence.typing).toEqual([])
  expect((await deviceCall(full, "POST", "/api/presence", { typing: 5 })).status).toBe(400)
  expect((await phone("POST", "/api/presence", withDevice(full), { typing: null })).status).toBe(400)
})

test("a presence change tells the stream once; a repeat says nothing", async () => {
  const full = await pair("Laptop", "full")
  await deskCall("GET", "/api/state")
  await deviceCall(full, "GET", "/api/state")
  const before = events.version()
  await deviceCall(full, "POST", "/api/presence", { typing: "w1:p1" })
  await expect.poll(() => events.version()).toBe(before + 1)
  await deviceCall(full, "POST", "/api/presence", { typing: "w1:p1" })
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(events.version()).toBe(before + 1)
})

test("Talk runs on one page: another page is told where, and can take it", async () => {
  await settings.change("talkOn", true)
  const full = await pair("Laptop", "full")
  const started = await deskCall("POST", "/api/lead/talk/start")
  expect(started.statusCode).toBe(200)
  expect(started.json()).toEqual({ n: 1 })
  const refused = await deviceCall(full, "POST", "/api/lead/talk/start")
  expect(refused.status).toBe(409)
  expect(refused.json()).toEqual({ error: "talk_elsewhere", device: "This PC" })
  expect((await deviceCall(full, "GET", "/api/state")).json().presence.talk).toEqual({ device: "This PC", mine: false, n: 1 })
  const taken = await deviceCall(full, "POST", "/api/lead/talk/take")
  expect(taken.status).toBe(200)
  expect(taken.json()).toEqual({ n: 2 })
  expect((await deskCall("GET", "/api/state")).json().presence.talk).toEqual({ device: "Laptop", mine: false, n: 2 })
  expect((await deviceCall(full, "GET", "/api/state")).json().presence.talk).toEqual({ device: "Laptop", mine: true, n: 2 })
  // The old page's end does not end it for the new one.
  expect((await deskCall("POST", "/api/lead/talk/end")).statusCode).toBe(204)
  expect((await deskCall("GET", "/api/state")).json().presence.talk).toEqual({ device: "Laptop", mine: false, n: 2 })
  expect((await deviceCall(full, "POST", "/api/lead/talk/end")).status).toBe(204)
  expect((await deskCall("GET", "/api/state")).json().presence.talk).toBeNull()
  // Lowered to Lead only while holding it: Talk is free again.
  await deviceCall(full, "POST", "/api/lead/talk/start")
  await desktop("PATCH", `/api/phone/devices/${deviceId("Laptop")}`, { scope: "lead" })
  expect((await deskCall("GET", "/api/state")).json().presence.talk).toBeNull()
  expect((await deskCall("POST", "/api/lead/talk/start")).statusCode).toBe(200)
})

test("Talk routes answer 404 while Talk is off", async () => {
  expect((await deskCall("POST", "/api/lead/talk/start")).statusCode).toBe(404)
})

test("only signed-in pages count: no unpaired phone call, Lead-only device or hook-token call adds a page", async () => {
  expect((await deskCall("POST", "/api/presence", { typing: "w1:p1" }, "typer")).statusCode).toBe(204)
  // Enough pages to push the typing page out, if they counted.
  for (let index = 0; index < 205; index++) {
    await phone("GET", "/", phoneHeaders({ "x-got6-tab": `stranger-${index}` }))
    await app.inject({ method: "POST", url: "/api/open-request", headers: { host: "127.0.0.1:4517", "x-standup": "1", "x-got6-tab": `hook-${index}`, authorization: "Bearer hook-token" } })
  }
  const lead = await pair("Pixel 8", "lead")
  await deviceCall(lead, "POST", "/api/lead-desk/job", { text: "hi" })
  const shown = (await deskCall("GET", "/api/state")).json().presence
  expect(shown.typing).toEqual([{ paneId: "w1:p1", device: "This PC" }])
  expect(shown.devices).toEqual(["This PC"])
})

test("Setup's checks say who is signed in on this computer only, never to a Full access device", async () => {
  const laptop = await pair("Laptop", "full")
  for (const url of ["/api/setup/checks", "/api/setup/checks/claude"]) {
    const there = await phone("GET", url, withDevice(laptop))
    expect(there.status).toBe(200)
    expect(there.body).toContain('"state":"ready"')
    expect(there.body).not.toContain("me@example.com")
    expect((await desktop("GET", url)).body).toContain("me@example.com")
  }
})
