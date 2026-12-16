import { createServer, request as httpRequest } from "node:http"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createPhoneStore, type PhoneStore } from "../../src/server/phone/deviceStore.js"
import { createPairing, type Pairing } from "../../src/server/phone/pairing.js"
import { CHECK_HOLD_MS } from "../../src/server/phone/phoneRoutes.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openLeadEngineStore } from "../../src/server/settings/leadEngineStore.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

// Tailscale Serve mode: the device listener on 127.0.0.1 behind `tailscale serve`, HTTPS on the tailnet name.
// A fake engine, a fake `tailscale status` and a fake ping only; nothing real runs and nothing leaves this machine.

const KEY = "session-key-123"
const DEVICE_COOKIE = "hc_key_device"
const NAME = "studio-pc.tail4c2e.ts.net"
const ORIGIN = `https://${NAME}`

let dir: string
let app: FastifyInstance
let phoneStore: PhoneStore
let pairing: Pairing
let time: number
let servePort: number
let statusRuns: number
let pinged: string[]
// false: `tailscale serve` isn't set up, so nothing reaches the local port.
let servedUp: boolean

interface Sent {
  status: number
  headers: Record<string, string | string[] | undefined>
  json(): any
}

function send(port: number, method: string, url: string, headers: Record<string, string>, body?: unknown): Promise<Sent> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const req = httpRequest({ host: "127.0.0.1", port, method, path: url, setHost: false, headers: { ...headers, ...(payload === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) }) } }, (res) => {
      let text = ""
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => (text += chunk))
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, json: () => JSON.parse(text) }))
    })
    req.on("error", reject)
    req.end(payload)
  })
}

// What Tailscale Serve passes on: the browser's Host (the name, maybe with :443) and its https Origin.
const served = (extra: Record<string, string> = {}): Record<string, string> => ({ host: NAME, origin: ORIGIN, "sec-fetch-site": "same-origin", "x-standup": "1", ...extra })
const device = (method: string, url: string, headers: Record<string, string>, body?: unknown) => send(servePort, method, url, headers, body)
const desktop = (method: "GET" | "PUT" | "POST" | "DELETE", url: string, payload?: unknown) => app.inject({ method, url, headers: sessionHeaders(KEY), ...(payload === undefined ? {} : { payload: payload as object }) })

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen({ host: "127.0.0.1", port: 0 }, resolve))
  const address = probe.address()
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return typeof address === "object" && address !== null ? address.port : 0
}

const engineFacts = { kinds: ["claude"], allKinds: ["claude"], installed: () => true, loginWorks: async () => true, providerKind: () => false, providerReady: () => false }

async function build(saved?: object): Promise<void> {
  const engine = fakeEngine(sampleSnapshot())
  const store = await openStore(dir)
  const poller = createPoller(engine, store)
  await poller.tick()
  phoneStore = createPhoneStore({ file: null, now: () => time, initial: saved === undefined ? null : JSON.stringify(saved) })
  pairing = createPairing(() => time)
  app = buildApp({
    leadEngine: { store: openLeadEngineStore(dir, () => engineFacts), facts: () => engineFacts },
    engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }), sessionKey: KEY, hookToken: "hook-token", webRoot: null,
    phone: {
      store: phoneStore, pairing, interfaces: () => ({}), now: () => time,
      servePorts: [servePort],
      tailscale: async () => {
        statusRuns++
        return JSON.stringify({ BackendState: "Running", Self: { DNSName: `${NAME}.`, TailscaleIPs: ["100.101.7.22"] } })
      },
      hostSetup: async () => ({ platform: "linux", distro: "arch", ufwOn: true }),
      // Stands in for Tailscale Serve: the request goes to the local port with the name as Host.
      ping: async (url) => {
        pinged.push(url)
        if (!servedUp) return false
        const res = await device("GET", new URL(url).pathname, { host: NAME, "x-standup": "1" }).catch(() => null)
        return res?.status === 200 && res.json().ok === true
      },
    },
  })
  await app.listen({ host: "127.0.0.1", port: 0 })
}

const serveOn = () => desktop("PUT", "/api/phone", { on: true, mode: "tailscale-serve", hostName: NAME })

async function newCode(scope: "lead" | "full" = "lead"): Promise<{ code: string; pairUrl: string }> {
  const res = await desktop("POST", "/api/phone/pairing", { scope })
  expect(res.statusCode).toBe(200)
  return res.json()
}

async function pair(): Promise<string> {
  const res = await device("POST", "/api/phone/pair", served(), { code: (await newCode()).code, name: "Pixel 8" })
  expect(res.status).toBe(200)
  return /hc_key_device=([^;]+)/.exec(String(res.headers["set-cookie"]))?.[1] ?? ""
}

const listening = async (): Promise<boolean> => (await desktop("GET", "/api/phone")).json().url !== null

beforeEach(async () => {
  dir = await makeTempDir("got6-serve-")
  time = 1_000_000
  statusRuns = 0
  pinged = []
  servedUp = true
  servePort = await freePort()
  await build()
})
afterEach(async () => {
  await app.close()
  await removeTempDir(dir)
})

test("serve mode needs a .ts.net name; it saves the mode, the name and a fixed port", async () => {
  for (const hostName of ["studio-pc.example.com", `https://${NAME}`, `${NAME}:443`, "Studio-PC.tail4c2e.ts.net", 42]) {
    const res = await desktop("PUT", "/api/phone", { on: true, mode: "tailscale-serve", hostName })
    expect(res.json(), String(hostName)).toEqual({ error: "bad_host_name" })
  }
  expect((await desktop("PUT", "/api/phone", { on: true, mode: "other" })).json()).toEqual({ error: "bad_mode" })
  const res = await serveOn()
  expect(res.statusCode).toBe(200)
  expect(res.json()).toMatchObject({ on: true, mode: "tailscale-serve", hostName: NAME, port: servePort, url: null })
  expect(phoneStore.config()).toMatchObject({ mode: "tailscale-serve", hostName: NAME, port: servePort })
  // The port stays once picked, even when the list would give another.
  await desktop("PUT", "/api/phone", { on: false })
  expect((await serveOn()).json().port).toBe(servePort)
})

test("a code starts it on 127.0.0.1 with an https pairing link; it stops when nothing needs it", async () => {
  await serveOn()
  expect(await listening()).toBe(false)
  await expect(device("GET", "/api/phone/ping", served())).rejects.toThrow()
  const { code, pairUrl } = await newCode()
  expect(pairUrl).toBe(`${ORIGIN}/pair#${code}`)
  expect((await desktop("GET", "/api/phone")).json().url).toBe(ORIGIN)
  expect((await device("GET", "/api/phone/ping", served())).json()).toEqual({ ok: true })
  // Cancel the code: nothing left to listen for.
  await desktop("DELETE", "/api/phone/pairing")
  await expect.poll(listening).toBe(false)
  await expect(device("GET", "/api/phone/ping", served())).rejects.toThrow()
  // Pair one: it keeps listening after the code is used; removing the last device stops it.
  const token = await pair()
  expect(await listening()).toBe(true)
  expect((await device("GET", "/api/phone/me", served({ cookie: `${DEVICE_COOKIE}=${token}` }))).status).toBe(200)
  await desktop("DELETE", "/api/phone/devices")
  await expect.poll(listening).toBe(false)
  // A code that ran out stops it at the next check.
  await newCode()
  time += 2 * 60_000
  await expect.poll(listening).toBe(false)
  // Off is the master switch: no code then.
  await desktop("PUT", "/api/phone", { on: false })
  expect((await desktop("POST", "/api/phone/pairing")).statusCode).toBe(409)
})

test("Host: the name alone or with :443; never the IP, loopback or another name", async () => {
  await serveOn()
  await newCode()
  for (const host of [NAME, `${NAME}:443`]) expect((await device("GET", "/api/phone/ping", served({ host }))).status, host).toBe(200)
  for (const host of [`127.0.0.1:${servePort}`, "127.0.0.1", "localhost", `localhost:${servePort}`, "100.101.7.22", "100.101.7.22:443", `${NAME}:${servePort}`, `${NAME}:80`, "other-pc.tail4c2e.ts.net", `${NAME}.evil.example`, ""]) {
    expect((await device("GET", "/api/phone/ping", served({ host }))).status, host).toBe(403)
  }
})

test("Origin must be the https name; the device cookie is Secure", async () => {
  await serveOn()
  const { code } = await newCode()
  for (const origin of [`http://${NAME}`, `https://${NAME}:${servePort}`, `http://127.0.0.1:${servePort}`, "https://evil.example"]) {
    expect((await device("POST", "/api/phone/pair", served({ origin }), { code, name: "x" })).status, origin).toBe(403)
  }
  // With :443 in Host, the browser's Origin is still the bare https name.
  const res = await device("POST", "/api/phone/pair", served({ host: `${NAME}:443` }), { code, name: "Pixel 8" })
  expect(res.status).toBe(200)
  expect(String(res.headers["set-cookie"])).toMatch(/; HttpOnly; SameSite=Strict; Path=\/; Max-Age=\d+; Secure$/)
})

test("moving while on: a refused move keeps devices working; a real one closes the old address and its code", async () => {
  await serveOn()
  const token = await pair()
  const me = (host: string) => device("GET", "/api/phone/me", served({ host, origin: `https://${host}`, cookie: `${DEVICE_COOKIE}=${token}` }))
  expect((await desktop("PUT", "/api/phone", { on: true, address: "192.168.1.5" })).statusCode).toBe(409)
  expect(phoneStore.config()).toMatchObject({ on: true, mode: "tailscale-serve", hostName: NAME })
  expect((await me(NAME)).status).toBe(200)
  await newCode()
  const other = "new-pc.tail4c2e.ts.net"
  expect((await desktop("PUT", "/api/phone", { on: true, mode: "tailscale-serve", hostName: other })).json()).toMatchObject({ on: true, hostName: other, url: `https://${other}`, pairing: null })
  expect((await me(NAME)).status).toBe(403)
  // The device stays paired, so its list row does not vanish.
  expect(phoneStore.devices()).toHaveLength(1)
})

test("a request from the public internet through Tailscale Funnel is refused", async () => {
  await serveOn()
  const token = await pair()
  const signed = served({ cookie: `${DEVICE_COOKIE}=${token}` })
  expect((await device("GET", "/api/phone/me", signed)).status).toBe(200)
  for (const url of ["/", "/api/phone/ping", "/api/phone/me"]) expect((await device("GET", url, { ...signed, "tailscale-funnel-request": "?1" })).status, url).toBe(403)
  expect(phoneStore.logs().some((entry) => entry.text.includes("turn Funnel off"))).toBe(true)
})

test("the ping answers only on the device listener, and carries nothing", async () => {
  expect((await desktop("GET", "/api/phone/ping")).statusCode).toBe(404)
  await serveOn()
  await newCode()
  const res = await device("GET", "/api/phone/ping", served())
  expect(res.json()).toEqual({ ok: true })
  // The app header is still required.
  expect((await device("GET", "/api/phone/ping", { host: NAME })).status).toBe(403)
})

test("the setup check reaches https://<name>/api/phone/ping and holds the listener up a while", async () => {
  expect((await desktop("GET", "/api/phone/health")).statusCode).toBe(409)
  await serveOn()
  const res = await desktop("GET", "/api/phone/health")
  expect(res.json()).toEqual({ url: ORIGIN, reachable: true })
  expect(pinged).toEqual([`${ORIGIN}/api/phone/ping`])
  expect(await listening()).toBe(true)
  time += CHECK_HOLD_MS
  await expect.poll(listening).toBe(false)
})

test("the setup check says not reachable when Serve doesn't answer", async () => {
  servedUp = false
  await serveOn()
  expect((await desktop("GET", "/api/phone/health")).json()).toEqual({ url: ORIGIN, reachable: false })
})

test("Tailscale detection is desktop-only and read-only", async () => {
  const res = await desktop("GET", "/api/phone/tailscale")
  expect(res.json()).toEqual({ found: true, state: "running", https: false, phones: [], dnsName: NAME, machine: "studio-pc", ips: ["100.101.7.22"], host: { platform: "linux", distro: "arch", ufwOn: true } })
  expect(statusRuns).toBe(1)
  // The lead can't, and a Full access device can't either.
  expect((await app.inject({ method: "GET", url: "/api/phone/tailscale", headers: { ...sessionHeaders(KEY), "x-got6-lead": "1" } })).statusCode).toBe(403)
  await serveOn()
  const { code } = await newCode("full")
  const paired = await device("POST", "/api/phone/pair", served(), { code, name: "Laptop" })
  const cookie = `${DEVICE_COOKIE}=${/hc_key_device=([^;]+)/.exec(String(paired.headers["set-cookie"]))?.[1]}`
  expect((await device("GET", "/api/state", served({ cookie }))).status).toBe(200)
  for (const url of ["/api/phone/tailscale", "/api/phone/health"]) expect((await device("GET", url, served({ cookie }))).status, url).toBe(403)
  expect(statusRuns).toBe(1)
})

test("a saved serve setting comes back at start once a device is paired", async () => {
  await app.close()
  const saved = { on: true, mode: "tailscale-serve", hostName: NAME, port: servePort, devices: [{ id: "d1", name: "Pixel", tokenHash: "a".repeat(64), pairedAt: time, lastSeen: time, lastIp: "127.0.0.1", scope: "lead" }] }
  await build(saved)
  await expect.poll(async () => (await desktop("GET", "/api/phone")).json().url).toBe(ORIGIN)
  expect((await device("GET", "/api/phone/ping", served())).status).toBe(200)
})

test("what runs the lead can be read but never changed from a paired device, Lead only or Full access", async () => {
  await serveOn()
  for (const scope of ["lead", "full"] as const) {
    const { code } = await newCode(scope)
    const paired = await device("POST", "/api/phone/pair", served(), { code, name: scope })
    const cookie = `${DEVICE_COOKIE}=${/hc_key_device=([^;]+)/.exec(String(paired.headers["set-cookie"]))?.[1]}`
    expect((await device("PUT", "/api/lead-desk/engine", served({ cookie }), { auto: true })).status, scope).toBe(403)
    expect((await device("PUT", "/api/lead-desk/engine", served({ cookie }), { kind: "claude" })).status, scope).toBe(403)
  }
  expect((await desktop("GET", "/api/lead-desk/engine")).json().choice).toBeNull()
  expect((await desktop("PUT", "/api/lead-desk/engine", { kind: "claude" })).statusCode).toBe(204)
})
