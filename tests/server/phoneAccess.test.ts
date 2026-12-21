import { request as httpRequest } from "node:http"
import { openLeadEngineStore } from "../../src/server/settings/leadEngineStore.js"
import { leadFacts } from "../../src/server/settings/leadFacts.js"
import type { NetworkInterfaceInfo } from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { DEVICE_ROUTES, deviceRule, FAILS_PER_MINUTE, routesOf } from "../../src/server/phone/deviceGate.js"
import { FULL_DENIED_ROUTES, fullDenied } from "../../src/server/http/sessionGate.js"
import { createDeviceListener } from "../../src/server/phone/deviceListener.js"
import { createPhoneStore, DEVICE_IDLE_MS, DEVICE_MAX_AGE_MS, FULL_MAX_AGE_MS, type PhoneStore } from "../../src/server/phone/deviceStore.js"
import { runGit } from "../../src/server/core/git.js"
import { createMemoryLeadDesk, type LeadDesk } from "../../src/server/lead/leadDesk.js"
import { type NewDecision } from "../../src/shared/leadDesk.js"
import { createLeadDone } from "../../src/server/lead/leadDone.js"
import { createOpenLinks, type OpenLinks } from "../../src/server/core/openLinks.js"
import { CODE_WRONG_MAX, createPairing, PAIRING_TRIES, PAIRING_TTL_MS, type Pairing } from "../../src/server/phone/pairing.js"
import { createPermissionRequests } from "../../src/server/permissions/permissions.js"
import { createMemoryFirstRun } from "../../src/server/settings/firstRunStore.js"
import { setupCheck } from "../../src/shared/firstRun.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { createMemoryApprovedFolders } from "../../src/server/repos/approvedFolders.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createMemoryArtifactStore, type ArtifactStore } from "../../src/server/agentTools/artifactStore.js"
import { fakeEngine, sampleSnapshot, type FakeEngine } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

// Phone access through two real listeners: the desktop one and the phone one, both on 127.0.0.1 with their own ports.
// A fake engine only; no real agent starts.

const KEY = "session-key-123"
const COOKIE_NAME = "hc_key"
const DEVICE_COOKIE = `${COOKIE_NAME}_device`

const testLeadFacts = () => leadFacts({ loginWorks: async () => null, providerReady: () => false })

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
let artifacts: ArtifactStore
// Removals from the Claude Code settings through the Setup page; never from a device.
let hooksApplied: number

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

// On, with a code open so it listens (it listens only while a device is paired or a code is open).
async function phoneOn(): Promise<number> {
  const res = await desktop("PUT", "/api/phone", { on: true, address: "127.0.0.1" })
  expect(res.statusCode).toBe(200)
  expect(res.json().url).toBeNull()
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
  // A code starts the listener again if it had stopped; tests use a new port each start.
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
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  const homes = await openSpaceHomes(dir)
  phoneStore = createPhoneStore({ file: null, now: () => time })
  pairing = createPairing(() => time)
  openLinks = createOpenLinks()
  leadDesk = createMemoryLeadDesk()
  artifacts = createMemoryArtifactStore()
  app = buildApp({
    artifactStore: artifacts,
    engine, store, poller, spaceHomes: homes, profile, sessionKey: KEY, hookToken: "hook-token", webRoot: null, openLinks,
    leadDesk, leadDone: createLeadDone({ append: async () => undefined }), managed: { root: path.join(dir, "Got6"), git: runGit }, approvedFolders: { store: createMemoryApprovedFolders(), dataDir: path.join(dir, "data") }, signIn: { deliver: () => undefined, used: () => undefined },
    permissions: { endpoint: { find: () => null }, requests: createPermissionRequests() },
    setup: { firstRun: createMemoryFirstRun(), check: async (id) => setupCheck(id, "ready", "", { account: { name: "me@example.com", plan: "max" } }), hooks: { state: async () => ({ state: "found", items: [] }), apply: async () => { hooksApplied++; return [] } } },
    schedule: { initial: null, save: () => undefined },
    accounts: openAccountsStore({ dir, enabled: () => true }),
    leadEngine: { store: openLeadEngineStore(dir, () => testLeadFacts()), facts: () => testLeadFacts() },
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

// --- Listener and addresses

test("setting off: no second listener, and turning it off closes it", async () => {
  await app.close()
  await build({ allowLoopback: true })
  expect((await desktop("GET", "/api/phone")).json()).toMatchObject({ on: false, url: null })
  // On, then off again: the old port no longer answers.
  phonePort = await phoneOn()
  expect((await phone("GET", "/", phoneHeaders({ "sec-fetch-mode": "navigate" }))).status).toBe(200)
  expect((await desktop("PUT", "/api/phone", { on: false })).json()).toMatchObject({ on: false, url: null })
  await expect(phone("GET", "/", phoneHeaders())).rejects.toThrow()
})

test("public, wildcard, loopback and link-local addresses are refused; a missing one too", async () => {
  await app.close()
  await build({ allowLoopback: false })
  for (const address of ["8.8.8.8", "0.0.0.0", "::", "127.0.0.1", "169.254.1.1", "fe80::1", "not-an-ip"]) {
    const res = await desktop("PUT", "/api/phone", { on: true, address })
    expect(res.statusCode, address).toBe(400)
    expect(res.json()).toEqual({ error: "bad_address" })
  }
  // Private, but not on this machine.
  expect((await desktop("PUT", "/api/phone", { on: true, address: "192.168.77.5" })).json()).toEqual({ error: "not_here" })
  expect((await desktop("GET", "/api/phone")).json()).toMatchObject({ on: false, url: null })
})

test("the listener itself never binds every address", async () => {
  const listener = createDeviceListener(() => () => undefined)
  expect(await listener.start({ mode: "address", address: "0.0.0.0", port: 0 })).toEqual({ ok: false, error: "bad_address" })
  expect(await listener.start({ mode: "address", address: "::", port: 0 })).toEqual({ ok: false, error: "bad_address" })
  // Even a test override that allows everything never gets every address.
  const loose = createDeviceListener(() => () => undefined, { allowAddress: () => true })
  expect(await loose.start({ mode: "address", address: "0.0.0.0", port: 0 })).toEqual({ ok: false, error: "bad_address" })
  expect(listener.host()).toBeNull()
})

async function restart(saved: object, phone: { interfaces: () => NodeJS.Dict<NetworkInterfaceInfo[]>; allowAddress?: (address: string) => boolean; portFor?: (port: number) => number }): Promise<PhoneStore> {
  const again = createPhoneStore({ file: null, now: () => time, initial: JSON.stringify(saved) })
  await app.close()
  const homes = await openSpaceHomes(dir)
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: homes, profile, sessionKey: KEY, hookToken: "t", webRoot: null, phone: { store: again, now: () => time, ...phone } })
  await app.listen({ host: "127.0.0.1", port: 0 })
  return again
}

const loopbackAdapter = (name: string) => () => ({ [name]: [{ address: "127.0.0.1", family: "IPv4" as const, internal: true, netmask: "255.0.0.0", mac: "", cidr: null }] })

test("loopback only in Tailscale Serve mode: address mode refuses it, serve mode binds 127.0.0.1 alone", async () => {
  const listener = createDeviceListener(() => () => undefined)
  expect(await listener.start({ mode: "address", address: "127.0.0.1", port: 0 })).toEqual({ ok: false, error: "bad_address" })
  expect(await listener.start({ mode: "tailscale-serve", hostName: "Studio.example.com", port: 0 })).toEqual({ ok: false, error: "bad_host_name" })
  expect(await listener.start({ mode: "tailscale-serve", hostName: "studio-pc.tail4c2e.ts.net", port: 0 })).toEqual({ ok: true })
  expect(listener.listening()?.address).toBe("127.0.0.1")
  expect(listener.expected()).toMatchObject({ hosts: ["studio-pc.tail4c2e.ts.net", "studio-pc.tail4c2e.ts.net:443"], origin: "https://studio-pc.tail4c2e.ts.net", secure: true })
  await listener.stop()
})

// A paired device in a saved file, so the listener has a reason to run.
const savedDevice = () => ({ id: "d1", name: "Pixel", tokenHash: "a".repeat(64), pairedAt: time, lastSeen: time, lastIp: "127.0.0.1", scope: "lead" })

test("a saved phone setting comes back at start, or turns off with a note when the address is gone", async () => {
  await restart({ on: true, address: "192.168.77.5", adapter: "Wi-Fi" }, { interfaces: () => ({}) })
  const view = (await desktop("GET", "/api/phone")).json()
  expect(view).toMatchObject({ on: false, url: null })
  expect(view.note).toContain("192.168.77.5")
})

test("the saved setting comes back only on the same adapter", async () => {
  await restart({ on: true, address: "127.0.0.1", adapter: "Home LAN", devices: [savedDevice()] }, { interfaces: loopbackAdapter("Home LAN"), allowAddress: () => true, portFor: () => 0 })
  // restore runs on listen, without holding up listen().
  await expect.poll(async () => (await desktop("GET", "/api/phone")).json().url).toContain("127.0.0.1:")
  // Same address, another network: off, and the log says why.
  const again = await restart({ on: true, address: "127.0.0.1", adapter: "Home LAN" }, { interfaces: loopbackAdapter("Hotel Wi-Fi"), allowAddress: () => true, portFor: () => 0 })
  await expect.poll(async () => (await desktop("GET", "/api/phone")).json().note).toContain("Hotel Wi-Fi")
  expect((await desktop("GET", "/api/phone")).json()).toMatchObject({ on: false, url: null })
  expect(again.logs().map((entry) => entry.text).join("\n")).toContain("Hotel Wi-Fi")
  // A setting saved without an adapter doesn't come back either.
  await restart({ on: true, address: "127.0.0.1" }, { interfaces: loopbackAdapter("Home LAN"), allowAddress: () => true, portFor: () => 0 })
  await expect.poll(async () => (await desktop("GET", "/api/phone")).json().note).toContain("unknown adapter")
  expect((await desktop("GET", "/api/phone")).json()).toMatchObject({ on: false, url: null })
})

test("turning phone access on saves the address's adapter", async () => {
  const saved = await restart({}, { interfaces: loopbackAdapter("Home LAN"), allowAddress: () => true, portFor: () => 0 })
  expect((await desktop("PUT", "/api/phone", { on: true, address: "127.0.0.1" })).statusCode).toBe(200)
  expect(saved.config()).toEqual({ on: true, mode: "address", address: "127.0.0.1", adapter: "Home LAN", hostName: null, port: null })
})

// --- Host and Origin

test("the phone listener takes only its own Host: loopback names and rebinding names are refused", async () => {
  for (const host of [`127.0.0.1:${desktopPort}`, "localhost", `localhost:${phonePort}`, `evil.example:${phonePort}`, "evil.example", "127.0.0.1", ""]) {
    const res = await phone("GET", "/", { ...phoneHeaders(), host })
    expect(res.status, host).toBe(403)
  }
  expect((await phone("GET", "/", phoneHeaders({ "sec-fetch-mode": "navigate" }))).status).toBe(200)
})

test("a rebinding page can't pair or read even with a right code or a device cookie", async () => {
  const token = await pair()
  const code = await newCode()
  const evil = { host: `evil.example:${phonePort}`, origin: `http://evil.example:${phonePort}`, "sec-fetch-site": "same-origin", "x-standup": "1" }
  expect((await phone("POST", "/api/phone/pair", evil, { code, name: "x" })).status).toBe(403)
  expect((await phone("GET", "/api/phone/lead", { ...evil, cookie: `${DEVICE_COOKIE}=${token}` })).status).toBe(403)
})

test("Origin, Fetch Metadata and the app header are checked on the phone listener", async () => {
  const code = await newCode()
  const tries: [string, Record<string, string>][] = [
    ["other origin", phoneHeaders({ origin: "http://evil.example" })],
    ["https origin", phoneHeaders({ origin: `https://${phoneHost()}` })],
    ["cross-site", phoneHeaders({ "sec-fetch-site": "cross-site" })],
    ["no app header", { host: phoneHost(), origin: `http://${phoneHost()}`, "sec-fetch-site": "same-origin" }],
    ["neither Origin nor Fetch Metadata", { host: phoneHost(), "x-standup": "1" }],
  ]
  for (const [why, headers] of tries) expect((await phone("POST", "/api/phone/pair", headers, { code, name: "x" })).status, why).toBe(403)
  // None of them used up a try.
  expect(pairing.status()?.triesLeft).toBe(CODE_WRONG_MAX)
  expect((await phone("POST", "/api/phone/pair", phoneHeaders(), { code, name: "x" })).status).toBe(200)
})

// --- Pairing

test("pairing gives a per-device cookie: HttpOnly, SameSite=Strict, Path=/, not Secure", async () => {
  const res = await phone("POST", "/api/phone/pair", phoneHeaders(), { code: await newCode(), name: "Pixel 8" })
  expect(res.status).toBe(200)
  const cookie = String(res.headers["set-cookie"])
  expect(cookie).toMatch(new RegExp(`^${DEVICE_COOKIE}=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DEVICE_MAX_AGE_MS / 1000}$`))
  expect(cookie).not.toContain("Secure")
  expect(cookie).not.toContain(KEY)
  const me = await phone("GET", "/api/phone/me", withDevice(tokenFrom(res)))
  expect(me.json()).toMatchObject({ name: "Pixel 8" })
  expect((await desktop("GET", "/api/phone")).json().devices).toMatchObject([{ name: "Pixel 8", lastIp: "127.0.0.1" }])
})

test("a pairing code works once", async () => {
  const code = await newCode()
  expect((await phone("POST", "/api/phone/pair", phoneHeaders(), { code, name: "A" })).status).toBe(200)
  const again = await phone("POST", "/api/phone/pair", phoneHeaders(), { code, name: "B" })
  expect(again.status).toBe(401)
  expect(again.headers["set-cookie"]).toBeUndefined()
  expect(phoneStore.devices()).toHaveLength(1)
})

test("a pairing code expires after two minutes", async () => {
  const code = await newCode()
  time += PAIRING_TTL_MS
  const res = await phone("POST", "/api/phone/pair", phoneHeaders(), { code, name: "A" })
  expect(res.status).toBe(401)
  expect(phoneStore.devices()).toHaveLength(0)
})

test("wrong codes pause only that address; the desktop can still pair a phone", async () => {
  const code = await newCode()
  const wrong = code.endsWith("A") ? `${code.slice(0, -1)}B` : `${code.slice(0, -1)}A`
  for (let i = 0; i < PAIRING_TRIES; i++) {
    const res = await phone("POST", "/api/phone/pair", phoneHeaders(), { code: wrong, name: "x" })
    expect(res.status).toBe(401)
    expect(res.json()).toEqual({ error: "wrong_code" })
  }
  expect((await phone("POST", "/api/phone/pair", phoneHeaders(), { code, name: "x" })).status).toBe(429)
  expect(phoneStore.devices()).toHaveLength(0)
  // Pairing as a whole is not paused: the desktop starts a code as before.
  expect((await desktop("GET", "/api/phone")).json().pausedUntil).toBeNull()
  expect((await desktop("POST", "/api/phone/pairing")).statusCode).toBe(200)
  const log = phoneStore.logs().map((entry) => entry.text).join("\n")
  expect(log).toContain("pairing refused from 127.0.0.1")
  expect(log).toContain("paused pairing for 127.0.0.1")
  expect(log).not.toContain(code)
})

test("no code and a wrong code get the same reply", async () => {
  pairing.cancel()
  const none = await phone("POST", "/api/phone/pair", phoneHeaders(), { code: "AAAAAAAA", name: "x" })
  await newCode()
  const wrong = await phone("POST", "/api/phone/pair", phoneHeaders(), { code: "AAAAAAAA", name: "x" })
  expect([none.status, none.body]).toEqual([wrong.status, wrong.body])
})

test("only the desktop can start pairing or change phone access", async () => {
  const token = await pair()
  for (const [method, url] of [["POST", "/api/phone/pairing"], ["GET", "/api/phone"], ["PUT", "/api/phone"], ["DELETE", "/api/phone/devices"], ["DELETE", "/api/phone/pairing"]] as const) {
    expect((await phone(method, url, withDevice(token), method === "PUT" ? { on: false } : undefined)).status, `${method} ${url}`).toBe(403)
  }
  // And the lead's own calls into the owner's routes can't either.
  const lead = await app.inject({ method: "POST", url: "/api/phone/pairing", headers: { ...sessionHeaders(KEY), "x-got6-lead": "1" } })
  expect(lead.statusCode).toBe(403)
})

test("too many failed sign-ins from one address get 429", async () => {
  for (let i = 0; i < FAILS_PER_MINUTE; i++) expect((await phone("GET", "/api/phone/lead", withDevice("nope"))).status).toBe(401)
  expect((await phone("GET", "/api/phone/lead", withDevice("nope"))).status).toBe(429)
  expect((await phone("POST", "/api/phone/pair", phoneHeaders(), { code: "AAAAAAAA" })).status).toBe(429)
  time += 60_000
  expect((await phone("GET", "/api/phone/lead", withDevice("nope"))).status).toBe(401)
})

test("failed sign-ins from an address don't lock out a paired device on the same address", async () => {
  const token = await pair("Laptop", "full")
  for (let i = 0; i <= FAILS_PER_MINUTE; i++) await phone("GET", "/api/phone/lead", withDevice("nope"))
  expect((await phone("GET", "/api/phone/lead", withDevice("nope"))).status).toBe(429)
  expect((await phone("GET", "/api/state", withDevice(token))).status).toBe(200)
})

// --- Device sessions

test("each device has its own token; revoke signs out only that one, at the next request", async () => {
  const a = await pair("A")
  const b = await pair("B")
  expect(a).not.toBe(b)
  expect((await phone("GET", "/api/phone/lead", withDevice(a))).status).toBe(200)
  const id = phoneStore.devices().find((device) => device.name === "A")?.id
  expect((await desktop("DELETE", `/api/phone/devices/${id}`)).statusCode).toBe(200)
  expect((await phone("GET", "/api/phone/lead", withDevice(a))).status).toBe(401)
  expect((await phone("GET", "/api/phone/lead", withDevice(b))).status).toBe(200)
  await desktop("DELETE", "/api/phone/devices")
  // No device and no code: the listener stops.
  await expect.poll(async () => (await desktop("GET", "/api/phone")).json().url).toBeNull()
  await expect(phone("GET", "/api/phone/lead", withDevice(b))).rejects.toThrow()
  expect(phoneStore.logs().map((entry) => entry.text)).toEqual(expect.arrayContaining(['paired "A" with Lead only from 127.0.0.1 on ' + phoneHost(), 'removed "A" (Lead only)']))
})

test("a session ends after four hours without use", async () => {
  const token = await pair()
  time += DEVICE_IDLE_MS
  expect((await phone("GET", "/api/phone/lead", withDevice(token))).status).toBe(401)
})

test("use refreshes the session, but a refused request does not", async () => {
  const token = await pair()
  time += DEVICE_IDLE_MS - 1000
  expect((await phone("GET", "/api/phone/lead", withDevice(token))).status).toBe(200)
  time += DEVICE_IDLE_MS - 1000
  // Still in: the read above moved last-seen on.
  expect((await phone("GET", "/api/phone/lead", withDevice(token))).status).toBe(200)
  const seen = phoneStore.devices()[0]?.lastSeen
  time += 60_000
  // Out of scope, then a lead send to another agent: both refused, neither refreshes.
  expect((await phone("GET", "/api/state", withDevice(token))).status).toBe(403)
  expect((await phone("POST", "/api/messages", withDevice(token), { paneId: "w1:p1", text: "hi" })).status).toBe(403)
  expect(phoneStore.devices()[0]?.lastSeen).toBe(seen)
  time = (seen ?? 0) + DEVICE_IDLE_MS
  expect((await phone("GET", "/api/phone/lead", withDevice(token))).status).toBe(401)
})

test("a session ends seven days after pairing, even with constant use", async () => {
  const token = await pair()
  const pairedAt = time
  while (time + 3 * 60 * 60_000 < pairedAt + DEVICE_MAX_AGE_MS) {
    time += 3 * 60 * 60_000
    expect((await phone("GET", "/api/phone/me", withDevice(token))).status).toBe(200)
  }
  time = pairedAt + DEVICE_MAX_AGE_MS
  expect((await phone("GET", "/api/phone/me", withDevice(token))).status).toBe(401)
})

// --- Desktop cookie and phone cookie never cross

test("the desktop's session cookie and sign-in keys are refused on the phone listener", async () => {
  const desktopCookie = { cookie: `${COOKIE_NAME}=${KEY}` }
  for (const url of ["/api/phone/lead", "/api/phone/me"]) expect((await phone("GET", url, phoneHeaders(desktopCookie))).status).toBe(401)
  expect((await phone("POST", "/api/messages", phoneHeaders(desktopCookie), { paneId: "w1:p1", text: "hi" })).status).toBe(401)
  // ?key= with the session key or a one-time key: the page loads, but no cookie is set and the one-time key is not spent.
  const oneTime = openLinks.issue()
  for (const key of [KEY, oneTime]) {
    const res = await phone("GET", `/?key=${key}`, phoneHeaders({ "sec-fetch-mode": "navigate" }))
    expect(res.status).toBe(200)
    expect(res.headers["set-cookie"]).toBeUndefined()
    expect(res.body).toContain('data-got6-mode="phone"')
  }
  expect(openLinks.redeem(oneTime)).toBe(true)
  expect(engine.prompts).toHaveLength(0)
})

test("a device cookie means nothing on the desktop listener", async () => {
  const token = await pair()
  const res = await send(desktopPort, "GET", "/api/state", { host: `127.0.0.1:${desktopPort}`, origin: `http://127.0.0.1:${desktopPort}`, "sec-fetch-site": "same-origin", "x-standup": "1", cookie: `${DEVICE_COOKIE}=${token}` })
  expect(res.status).toBe(403)
  // And the desktop page never comes out in phone mode.
  const page = await send(desktopPort, "GET", `/?key=${KEY}`, { host: `127.0.0.1:${desktopPort}`, "sec-fetch-site": "none", "sec-fetch-mode": "navigate" })
  expect(page.body).not.toContain("data-got6-mode")
})

// --- Lead-only scope

test("every route not on the phone allowlist is 403 on the phone listener, even signed in", async () => {
  const token = await pair()
  const routes = routesOf(app)
  expect(routes.length).toBeGreaterThan(100)
  const blocked = routes.filter((route) => route.method !== "HEAD" && route.method !== "OPTIONS" && deviceRule(route.method, route.url) === null)
  expect(blocked.length).toBeGreaterThan(100)
  for (const route of blocked) {
    const url = route.url.replace(/:[A-Za-z]+/g, "x").replace(/\*/g, "x")
    const body = ["POST", "PUT", "PATCH", "DELETE"].includes(route.method) ? {} : undefined
    const res = await phone(route.method, url, withDevice(token), body)
    expect(res.status, `${route.method} ${route.url}`).toBe(403)
  }
  // Unknown paths too.
  expect((await phone("GET", "/api/nothing-here", withDevice(token))).status).toBe(403)
  // Every allowlisted route exists, so the list can't drift from the app.
  for (const rule of DEVICE_ROUTES) {
    // The static files and their wildcard exist only with a built web root, which these tests don't have.
    if (rule.page === true && rule.route !== "/") continue
    expect(routes.some((route) => route.method === rule.method && route.url === rule.route), `${rule.method} ${rule.route}`).toBe(true)
  }
  expect(engine.prompts).toHaveLength(0)
})

async function startLead(): Promise<string> {
  const started = await desktop("POST", "/api/lead-desk/start")
  expect(started.statusCode).toBe(201)
  const { workspaceId, paneId } = started.json()
  engine.snap?.agents.push({ paneId, tabId: "w1:t9", workspaceId, name: "Got6", agentType: "claude", status: "idle", sessionId: "s-lead", cwd: path.join(dir, "Got6", "spaces", "lead-desk") })
  await poller.tick()
  return paneId
}

test("a phone messages the lead and reads its chat, never another agent's", async () => {
  const lead = await startLead()
  const token = await pair()
  const toOther = await phone("POST", "/api/messages", withDevice(token), { paneId: "w1:p1", text: "rm -rf" })
  expect(toOther.status).toBe(403)
  const toLead = await phone("POST", "/api/messages", withDevice(token), { paneId: lead, text: "Where do we stand?" })
  expect(toLead.status).toBe(200)
  expect(engine.prompts.map(([pane]) => pane)).toEqual([lead])
  // Another agent's chat line stays off the phone.
  await store.add({ kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "alpha", agentType: "claude", text: "secret elsewhere", transcriptPath: "" })
  const view = (await phone("GET", "/api/phone/lead", withDevice(token))).json()
  expect(view.lead).toMatchObject({ paneId: lead, running: true })
  expect(view.messages.map((message: { text: string }) => message.text)).toContain("Where do we stand?")
  expect(JSON.stringify(view)).not.toContain("secret elsewhere")
})

test("a Lead-only phone opens the lead's own artifacts only; a Full access one opens any", async () => {
  const report = { type: "report", title: "Status", lede: "All good." } as never
  const mine = await artifacts.save({ spaceId: "lead", paneId: "w9:lead", agent: "lead", lead: true, at: time, artifact: report })
  const other = await artifacts.save({ spaceId: "w1", paneId: "w1:p1", agent: "alpha", at: time, artifact: report })
  // An agent named "lead" is still not the lead.
  const named = await artifacts.save({ spaceId: "w1", paneId: "w1:p2", agent: "lead", at: time, artifact: report })
  const token = await pair()
  const opened = await phone("GET", `/api/artifacts/${mine.id}`, withDevice(token))
  expect(opened.status).toBe(200)
  expect(opened.json()).toMatchObject({ id: mine.id, agent: "lead" })
  for (const id of [other.id, named.id, "0123456789ab"]) {
    const res = await phone("GET", `/api/artifacts/${id}`, withDevice(token))
    expect(res.status, id).toBe(403)
    expect(res.body).not.toContain("Status")
  }
  const full = await pair("Laptop", "full")
  for (const id of [mine.id, other.id]) expect((await phone("GET", `/api/artifacts/${id}`, withDevice(full))).status).toBe(200)
  expect((await phone("GET", "/api/artifacts/0123456789ab", withDevice(full))).status).toBe(404)
  // The desktop is not a device: every artifact opens there.
  expect((await desktop("GET", `/api/artifacts/${other.id}`)).statusCode).toBe(200)
})

function card(title: string, options: string[], extra: Partial<NewDecision> = {}): NewDecision {
  return { title, options, pick: null, why: "", assumed: [], priority: "today", about: { workspaceId: null, space: null, paneId: null, agent: null, sessionId: null, pr: null }, ...extra }
}

async function added(decision: NewDecision): Promise<string> {
  const result = await leadDesk.addDecision(decision)
  if (!result.ok) throw new Error(result.error)
  return result.decision.id
}

test("a phone answers only the lead's cards, and runs only the lead's own card actions", async () => {
  const lead = await startLead()
  const token = await pair()
  const alpha = { workspaceId: "w1", space: "alpha", paneId: "w1:p1", agent: "alpha", sessionId: "s-1", pr: null }
  const agentCard = await added(card("Which db?", [], { about: alpha, raisedBy: { paneId: "w1:p1", name: "alpha" } }))
  const aboutAgent = await added(card("Mark alpha?", ["Yes", "No"], { about: alpha }))
  const clone = await added(card("Clone it?", ["Clone", "No"], { actions: [{ kind: "clone", repo: "acme/app" }, null] }))
  const resume = await added(card("Resume?", ["Resume the lead", "Keep it paused"], { actions: [{ kind: "resume_lead" }, null] }))
  const plain = await added(card("Ship today?", ["Yes", "No"], { about: { ...alpha, paneId: lead, agent: "Got6" } }))
  // What the phone sees: the lead's cards with no action beyond the lead's own.
  const view = (await phone("GET", "/api/phone/lead", withDevice(token))).json()
  expect(view.decisions.map((decision: { id: string }) => decision.id).sort()).toEqual([resume, plain].sort())
  // Typed text, a dismiss or a to-lead on an agent's card: refused, nothing typed anywhere.
  expect((await phone("POST", `/api/lead-desk/decisions/${agentCard}/answer`, withDevice(token), { text: "rm -rf" })).status).toBe(403)
  expect((await phone("POST", `/api/lead-desk/decisions/${agentCard}/dismiss`, withDevice(token))).status).toBe(403)
  expect((await phone("POST", `/api/lead-desk/decisions/${agentCard}/to-lead`, withDevice(token))).status).toBe(403)
  expect((await phone("POST", `/api/lead-desk/decisions/${aboutAgent}/answer`, withDevice(token), { option: 0, text: "Yes" })).status).toBe(403)
  // A clone action is the desktop's to approve.
  expect((await phone("POST", `/api/lead-desk/decisions/${clone}/answer`, withDevice(token), { option: 0, text: "Clone" })).status).toBe(403)
  expect(engine.prompts).toHaveLength(0)
  expect(leadDesk.data().decisions.filter((decision) => decision.answer !== null || decision.closed !== undefined)).toHaveLength(0)
  // The lead's own: allowed, and the lead is told.
  expect((await phone("POST", `/api/lead-desk/decisions/${plain}/answer`, withDevice(token), { option: 0, text: "Yes" })).status).toBe(200)
  expect((await phone("POST", `/api/lead-desk/decisions/${resume}/answer`, withDevice(token), { option: 0, text: "Resume the lead" })).status).toBe(200)
  expect(engine.prompts.map(([pane]) => pane)).toEqual([lead, lead])
  // The desktop still can.
  expect((await desktop("POST", `/api/lead-desk/decisions/${clone}/dismiss`)).statusCode).toBe(200)
})

test("a set begun on the desktop and one phone is finished and sent from another; the recap goes out once with every answer", async () => {
  const lead = await startLead()
  const mine = await pair("Pixel 8")
  const other = await pair("iPhone")
  const about = { workspaceId: "w1", space: "alpha", paneId: lead, agent: "Got6", sessionId: null, pr: null }
  const raisedBy = { paneId: lead, name: "Got6" }
  const ask = (title: string): NewDecision => card(title, ["Yes", "No"], { about, raisedBy })
  const made = await leadDesk.addSet({ title: "1.0 plan", raisedBy, about, recipients: [{ about, name: "Got6" }] }, [ask("Freeze the API?"), ask("Ship a beta?"), ask("Keep v1 webhooks?")])
  if (!made.ok) throw new Error(made.error)
  const [one, two, three] = made.decisions.map((decision) => decision.id)
  const draft = (headers: Record<string, string>, cardId: string | undefined, option: number) => phone("POST", `/api/lead-desk/sets/${made.set.id}/draft`, headers, { cardId, option, text: option === 0 ? "Yes" : "No" })
  const read = async (token: string) => (await phone("GET", "/api/phone/lead", withDevice(token))).json()

  // The phone sees the set as one item (its cards are not loose decisions).
  const first = await read(mine)
  expect(first.decisions).toEqual([])
  expect(first.sets.map((one: { id: string }) => one.id)).toEqual([made.set.id])

  // The desktop answers the first; one phone the second; each draft keeps its device.
  expect((await desktop("POST", `/api/lead-desk/sets/${made.set.id}/draft`, { cardId: one, option: 0, text: "Yes" })).statusCode).toBe(200)
  expect((await draft(withDevice(mine), two, 1)).status).toBe(200)
  // The other phone reads those drafts from the server, answers the last and sends.
  const seen = (await read(other)).sets[0].cards
  expect(seen.map((one: { draft?: { option: number; device?: string } }) => [one.draft?.option ?? null, one.draft?.device ?? null])).toEqual([[0, "This PC"], [1, "Pixel 8"], [null, null]])
  const before = engine.prompts.length
  expect((await phone("POST", `/api/lead-desk/sets/${made.set.id}/send`, withDevice(other), {})).status).toBe(409)
  expect((await draft(withDevice(other), three, 0)).status).toBe(200)
  expect(engine.prompts.length).toBe(before)
  const sent = await phone("POST", `/api/lead-desk/sets/${made.set.id}/send`, withDevice(other), {})
  expect(sent.status).toBe(200)
  const typed = engine.prompts.slice(before).filter(([pane]) => pane === lead)
  expect(typed).toHaveLength(1)
  const text = typed.map(([, said]) => said).join("\n")
  expect(text).toContain('Answers to "1.0 plan" (3 of 3 answered):')
  expect(text).toContain("Freeze the API? → Yes")
  expect(text).toContain("Ship a beta? → No")
  expect(text).toContain("Keep v1 webhooks? → Yes")
  // Both phones now see no set, and a second send types nothing.
  expect((await read(mine)).sets).toEqual([])
  const count = engine.prompts.length
  expect((await phone("POST", `/api/lead-desk/sets/${made.set.id}/send`, withDevice(mine), {})).status).toBe(409)
  expect(engine.prompts.length).toBe(count)
})

test("a set with an agent's question stays off a Lead-only phone, and its routes refuse", async () => {
  const lead = await startLead()
  const token = await pair()
  const alpha = { workspaceId: "w1", space: "alpha", paneId: "w1:p1", agent: "alpha", sessionId: "s-1", pr: null }
  const made = await leadDesk.addSet({ title: "Alpha's", raisedBy: { paneId: "w1:p1", name: "alpha" }, about: alpha, recipients: [{ about: alpha, name: "alpha" }] }, [card("A?", ["Yes", "No"], { about: alpha, raisedBy: { paneId: "w1:p1", name: "alpha" } }), card("B?", ["Yes", "No"], { about: alpha, raisedBy: { paneId: "w1:p1", name: "alpha" } })])
  if (!made.ok) throw new Error(made.error)
  expect((await phone("GET", "/api/phone/lead", withDevice(token))).json().sets).toEqual([])
  const id = made.decisions[0]?.id
  expect((await phone("POST", `/api/lead-desk/sets/${made.set.id}/draft`, withDevice(token), { cardId: id, option: 0, text: "Yes" })).status).toBe(403)
  expect((await phone("POST", `/api/lead-desk/sets/${made.set.id}/send`, withDevice(token), { early: true })).status).toBe(403)
  expect(engine.prompts.filter(([pane]) => pane === lead)).toHaveLength(0)
})

test("a phone's job goes to the lead only, with no space of its choosing", async () => {
  await startLead()
  const token = await pair()
  expect((await phone("POST", "/api/lead-desk/job", withDevice(token), { text: "Do x", workspaceId: "w1" })).status).toBe(403)
  expect(leadDesk.data().held).toHaveLength(0)
  expect((await phone("POST", "/api/lead-desk/job", withDevice(token), { text: "Do y", workspaceId: null })).status).toBe(200)
})

test("pairing codes and tokens never reach the log", async () => {
  const code = await newCode()
  const res = await phone("POST", "/api/phone/pair", phoneHeaders(), { code, name: "Pixel 8" })
  const token = tokenFrom(res)
  await phone("GET", "/api/state", withDevice(token))
  await phone("GET", "/", { ...phoneHeaders(), host: "evil.example" })
  const log = JSON.stringify((await desktop("GET", "/api/phone")).json().log)
  expect(log).toContain("paired")
  expect(log).toContain("refused Host")
  expect(log).not.toContain(code)
  expect(log).not.toContain(token)
})

// --- Full access

test("pairing answers the scope and a /pair link; the code's scope reaches the device", async () => {
  const lead = await desktop("POST", "/api/phone/pairing")
  expect(lead.json()).toMatchObject({ scope: "lead", pairUrl: `http://${phoneHost()}/pair#${lead.json().code}` })
  expect((await desktop("POST", "/api/phone/pairing", { scope: "root" })).statusCode).toBe(400)
  const full = await desktop("POST", "/api/phone/pairing", { scope: "full" })
  expect(full.json()).toMatchObject({ scope: "full", expiresAt: expect.any(Number) })
  const res = await phone("POST", "/api/phone/pair", phoneHeaders(), { code: full.json().code, name: "Laptop" })
  expect(res.json()).toEqual({ name: "Laptop", scope: "full" })
  expect(String(res.headers["set-cookie"])).toContain(`Max-Age=${FULL_MAX_AGE_MS / 1000}`)
  expect((await phone("GET", "/api/phone/me", withDevice(tokenFrom(res)))).json()).toMatchObject({ name: "Laptop", scope: "full" })
  expect((await desktop("GET", "/api/phone")).json().devices).toMatchObject([{ name: "Laptop", scope: "full" }])
  // Not listening: no code.
  await desktop("PUT", "/api/phone", { on: false })
  expect((await desktop("POST", "/api/phone/pairing", { scope: "full" })).statusCode).toBe(409)
})

test("the /pair page opens on the phone listener without sign-in, and not on the desktop", async () => {
  const res = await phone("GET", "/pair", phoneHeaders({ "sec-fetch-mode": "navigate" }))
  expect(res.status).toBe(200)
  expect(res.body).toContain('data-got6-mode="phone"')
  expect((await desktop("GET", "/pair")).statusCode).toBe(404)
})

test("a Full access device reaches the whole app and messages any agent; a Lead-only one does not", async () => {
  const full = await pair("Laptop", "full")
  const lead = await pair("Pixel 8")
  expect((await phone("GET", "/api/state", withDevice(full))).status).toBe(200)
  expect((await phone("GET", "/api/state", withDevice(lead))).status).toBe(403)
  expect((await phone("POST", "/api/messages", withDevice(lead), { paneId: "w1:p1", text: "hi" })).status).toBe(403)
  expect(engine.prompts).toHaveLength(0)
  expect((await phone("POST", "/api/messages", withDevice(full), { paneId: "w1:p1", text: "hi" })).status).toBe(200)
  expect(engine.prompts.map(([pane]) => pane)).toEqual(["w1:p1"])
  // Not signed in: still refused, and it counts as a failed sign-in.
  expect((await phone("GET", "/api/state", phoneHeaders())).status).toBe(401)
  // Origin and the app header are checked as before.
  expect((await phone("GET", "/api/state", withDevice(full, { origin: "http://evil.example" }))).status).toBe(403)
  expect((await phone("GET", "/api/state", { host: phoneHost(), origin: `http://${phoneHost()}`, "sec-fetch-site": "same-origin", cookie: `${DEVICE_COOKIE}=${full}` })).status).toBe(403)
  // Agents' permission asks: a full device may answer (no such ask here), a Lead-only one may not.
  expect((await phone("POST", "/api/permissions/nope", withDevice(full), { allow: true })).status).not.toBe(403)
  expect((await phone("POST", "/api/permissions/nope", withDevice(lead), { allow: true })).status).toBe(403)
  // A full device's job may name a space.
  await startLead()
  expect((await phone("POST", "/api/lead-desk/job", withDevice(full), { text: "Do x", workspaceId: "w1" })).status).not.toBe(403)
})

test("every deny-list route is 403 for a Full access device, and hook routes never answer on the phone listener", async () => {
  const full = await pair("Laptop", "full")
  const lead = await pair("Pixel 8")
  const routes = routesOf(app)
  const denied = routes.filter((route) => route.method !== "HEAD" && route.method !== "OPTIONS" && fullDenied(route.method, route.url))
  // Every entry is a real route, so the list can't drift from the app.
  for (const rule of FULL_DENIED_ROUTES) expect(routes.some((route) => route.url === rule.route && (rule.method === "*" || route.method === rule.method)), `${rule.method} ${rule.route}`).toBe(true)
  expect(denied.length).toBeGreaterThanOrEqual(FULL_DENIED_ROUTES.length)
  const hookOnes = ["/api/open-request", "/api/restart-request", "/api/engine/permission-mcp", "/api/hook/guard", "/api/hook/worktree", "/api/hook/queue", "/api/hook/compact"]
  for (const url of hookOnes) expect(routes.some((route) => route.url === url && fullDenied(route.method, route.url)), url).toBe(true)
  for (const route of denied) {
    const url = route.url.replace(/:[A-Za-z]+/g, "x")
    const body = ["POST", "PUT", "PATCH", "DELETE"].includes(route.method) ? { on: false, scope: "full", confirm: true } : undefined
    for (const headers of [withDevice(full), withDevice(lead), phoneHeaders()]) {
      // The hook token doesn't help either.
      const res = await phone(route.method, url, { ...headers, "x-hook-token": "hook-token" }, body)
      expect(res.status, `${route.method} ${route.url}`).toBe(403)
    }
  }
  expect((await desktop("GET", "/api/phone")).json()).toMatchObject({ on: true, pairing: null })
  expect(phoneStore.devices().map((device) => device.scope).sort()).toEqual(["full", "lead"])
  expect(hooksApplied).toBe(0)
  // The same clean-up from the desktop works, so the refusal above is the gate's.
  expect((await desktop("POST", "/api/setup/hooks", { confirm: true })).statusCode).toBe(200)
  expect(hooksApplied).toBe(1)
})

test("scope changes from the desktop only; a full device lists and removes devices", async () => {
  const full = await pair("Laptop", "full")
  const lead = await pair("Pixel 8")
  const leadId = phoneStore.devices().find((device) => device.name === "Pixel 8")?.id
  for (const token of [full, lead]) expect((await phone("PATCH", `/api/phone/devices/${leadId}`, withDevice(token), { scope: "full" })).status).toBe(403)
  expect((await app.inject({ method: "PATCH", url: `/api/phone/devices/${leadId}`, headers: { ...sessionHeaders(KEY), "x-got6-lead": "1" }, payload: { scope: "full" } })).statusCode).toBe(403)
  expect((await desktop("PATCH", `/api/phone/devices/${leadId}`, { scope: "root" })).statusCode).toBe(400)
  expect((await desktop("PATCH", "/api/phone/devices/nope", { scope: "full" })).statusCode).toBe(404)
  const changed = await desktop("PATCH", `/api/phone/devices/${leadId}`, { scope: "full" })
  expect(changed.json()).toEqual({ device: expect.objectContaining({ id: leadId, name: "Pixel 8", scope: "full" }) })
  expect((await phone("GET", "/api/state", withDevice(lead))).status).toBe(200)
  await desktop("PATCH", `/api/phone/devices/${leadId}`, { scope: "lead" })
  expect((await phone("GET", "/api/state", withDevice(lead))).status).toBe(403)
  // Lead only can't list or remove; Full access can.
  expect((await phone("GET", "/api/phone", withDevice(lead))).status).toBe(403)
  expect((await phone("DELETE", `/api/phone/devices/${leadId}`, withDevice(lead))).status).toBe(403)
  const list = await phone("GET", "/api/phone", withDevice(full))
  expect(list.status).toBe(200)
  expect(list.json().devices.map((device: { name: string; scope: string }) => `${device.name}:${device.scope}`).sort()).toEqual(["Laptop:full", "Pixel 8:lead"])
  expect((await phone("DELETE", `/api/phone/devices/${leadId}`, withDevice(full))).status).toBe(200)
  expect((await phone("GET", "/api/phone/me", withDevice(lead))).status).toBe(401)
  expect(phoneStore.logs().map((entry) => entry.text)).toEqual(expect.arrayContaining(['"Pixel 8" access changed to Full access', '"Pixel 8" access changed to Lead only', 'removed "Pixel 8" (Lead only)']))
})

test("a scope change reaches the device's cookie the next time its page asks who it is", async () => {
  const token = await pair("Pixel 8")
  const id = phoneStore.devices()[0]?.id
  time += 60_000
  await desktop("PATCH", `/api/phone/devices/${id}`, { scope: "full" })
  const up = await phone("GET", "/api/phone/me", withDevice(token))
  expect(up.json()).toMatchObject({ scope: "full" })
  // Still the same token, now kept as long as a Full access session can last from pairing.
  expect(String(up.headers["set-cookie"])).toBe(`${DEVICE_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${(FULL_MAX_AGE_MS - 60_000) / 1000}`)
  await desktop("PATCH", `/api/phone/devices/${id}`, { scope: "lead" })
  const down = await phone("GET", "/api/phone/me", withDevice(token))
  expect(String(down.headers["set-cookie"])).toContain(`Max-Age=${(DEVICE_MAX_AGE_MS - 60_000) / 1000}`)
})
