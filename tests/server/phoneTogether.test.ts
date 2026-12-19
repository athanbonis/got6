import { createServer, request as httpRequest } from "node:http"
import { connect } from "node:net"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createStateEvents, EVENTS_ROUTE } from "../../src/server/http/stateEvents.js"
import { createPhoneStore, type PhoneStore } from "../../src/server/phone/deviceStore.js"
import type { DevicePreviewConfig } from "../../src/server/previews/devicePreviews.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { createImageStore } from "../../src/server/messages/images.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"
import { MAX_IMAGE_BYTES } from "../../src/shared/imageId.js"

// Scope, Tailscale HTTPS, PC-only actions and live updates on at once. A fake engine; no real Tailscale.

const KEY = "session-key-123"
const NAME = "studio-pc.tail4c2e.ts.net"
const ORIGIN = `https://${NAME}`

let dir: string
let app: FastifyInstance
let phoneStore: PhoneStore
let events: ReturnType<typeof createStateEvents>
let servePort: number
let previews: DevicePreviewConfig

interface Sent {
  status: number
  headers: Record<string, string | string[] | undefined>
  json(): any
}

function send(method: string, url: string, headers: Record<string, string>, body?: unknown): Promise<Sent> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const req = httpRequest({ host: "127.0.0.1", port: servePort, method, path: url, setHost: false, headers: { ...headers, ...(payload === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) }) } }, (res) => {
      let text = ""
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => (text += chunk))
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, json: () => JSON.parse(text) }))
    })
    req.on("error", reject)
    req.end(payload)
  })
}

const served = (token = "", extra: Record<string, string> = {}): Record<string, string> => ({ host: NAME, origin: ORIGIN, "sec-fetch-site": "same-origin", "x-standup": "1", ...(token === "" ? {} : { cookie: `hc_key_device=${token}` }), ...extra })
const desktop = (method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) => app.inject({ method, url, headers: sessionHeaders(KEY), ...(payload === undefined ? {} : { payload: payload as object }) })

async function pair(name: string, scope: "lead" | "full"): Promise<string> {
  const { code } = (await desktop("POST", "/api/phone/pairing", { scope })).json()
  const res = await send("POST", "/api/phone/pair", served(), { code, name })
  expect(res.status).toBe(200)
  return /hc_key_device=([^;]+)/.exec(String(res.headers["set-cookie"]))?.[1] ?? ""
}

interface Stream {
  status: number
  ended: Promise<void>
  close(): void
}

// What EventSource sends: no Origin and no app header.
function openStream(token: string, extra: Record<string, string> = {}): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const headers = { host: NAME, cookie: `hc_key_device=${token}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", accept: "text/event-stream", ...extra }
    const req = httpRequest({ host: "127.0.0.1", port: servePort, path: EVENTS_ROUTE, setHost: false, headers }, (res) => {
      res.resume()
      res.on("error", () => undefined)
      const ended = new Promise<void>((done) => res.on("close", () => done()))
      resolve({ status: res.statusCode ?? 0, ended, close: () => req.destroy() })
    })
    req.on("error", reject)
    req.end()
  })
}

beforeEach(async () => {
  dir = await makeTempDir("got6-together-")
  previews = { publicOrigin: null, frameAncestor: null }
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen({ host: "127.0.0.1", port: 0 }, resolve))
  servePort = (probe.address() as { port: number }).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  const engine = fakeEngine(sampleSnapshot())
  const store = await openStore(dir)
  const poller = createPoller(engine, store)
  await poller.tick()
  phoneStore = createPhoneStore({ file: null })
  events = createStateEvents({ coalesceMs: 1 })
  app = buildApp({
    engine, store, poller, images: createImageStore(path.join(dir, "images")), spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }), sessionKey: KEY, hookToken: "hook-token", webRoot: null,
    launch: async () => undefined, findEditor: async () => null, stateEvents: events, devicePreviews: () => previews,
    phone: { store: phoneStore, interfaces: () => ({}), servePorts: [servePort], tailscale: async () => "{}", hostSetup: async () => ({ platform: "linux", distro: "arch", ufwOn: false }), ping: async () => false },
  })
  await app.listen({ host: "127.0.0.1", port: 0 })
  expect((await desktop("PUT", "/api/phone", { on: true, mode: "tailscale-serve", hostName: NAME })).statusCode).toBe(200)
})
afterEach(async () => {
  await app.close()
  await removeTempDir(dir)
})

test("over HTTPS a Full access device gets live updates, with the name or name:443 as Host", async () => {
  const full = await pair("Laptop", "full")
  for (const host of [NAME, `${NAME}:443`]) {
    const stream = await openStream(full, { host })
    expect(stream.status, host).toBe(200)
    stream.close()
  }
  expect((await openStream(full, { origin: `http://${NAME}` })).status).toBe(403)
  expect((await openStream(full, { "sec-fetch-site": "cross-site" })).status).toBe(403)
  expect((await openStream(full, { "tailscale-funnel-request": "?1" })).status).toBe(403)
  expect((await openStream(await pair("Pixel 8", "lead"))).status).toBe(403)
})

test("over HTTPS the state says the page is not on the PC and counts the device; PC-only actions are refused", async () => {
  const full = await pair("Laptop", "full")
  const state = await send("GET", "/api/state", served(full, { "x-got6-tab": "phone-tab" }))
  expect(state.status).toBe(200)
  expect(state.json()).toMatchObject({ onHost: false, presence: expect.any(Object) })
  expect((await desktop("GET", "/api/state")).json().onHost).toBe(true)
  for (const scope of ["full", "lead"] as const) {
    const token = scope === "full" ? full : await pair("Pixel 8", "lead")
    const res = await send("POST", "/api/open-path", served(token), { path: "/tmp" })
    expect([res.status, res.json()]).toEqual([403, { error: "host_only" }])
  }
  expect((await send("POST", "/api/open-path", served(), { path: "/tmp" })).status).toBe(401)
})

test("lowering, removing and turning off end a device's stream over HTTPS too", async () => {
  const idOf = (name: string): string => phoneStore.devices().find((device) => device.name === name)?.id ?? ""
  const first = await pair("Laptop", "full")
  const lowered = await openStream(first)
  expect((await desktop("PATCH", `/api/phone/devices/${idOf("Laptop")}`, { scope: "lead" })).statusCode).toBe(200)
  await lowered.ended
  expect((await openStream(first)).status).toBe(403)
  expect((await send("GET", "/api/state", served(first))).status).toBe(403)
  const removed = await openStream(await pair("Tablet", "full"))
  expect((await desktop("DELETE", `/api/phone/devices/${idOf("Tablet")}`)).statusCode).toBe(200)
  await removed.ended
  const off = await openStream(await pair("Desk 2", "full"))
  expect((await desktop("PUT", "/api/phone", { on: false })).statusCode).toBe(200)
  await off.ended
  await expect.poll(() => events.open().length).toBe(0)
})

test("a public preview origin is framed over HTTPS, but never the device page's own origin", async () => {
  await pair("Laptop", "full")
  const csp = async (): Promise<string> => String((await send("GET", "/pair", { host: NAME, "sec-fetch-site": "none", "sec-fetch-mode": "navigate" })).headers["content-security-policy"])
  previews = { publicOrigin: `${ORIGIN}:8443`, frameAncestor: null }
  expect(await csp()).toContain(`${ORIGIN}:8443`)
  previews = { publicOrigin: ORIGIN, frameAncestor: null }
  expect(await csp()).not.toContain(ORIGIN)
})

// A phone's photo: raw bytes, through the listener behind `tailscale serve`.
function upload(token: string, bytes: Buffer, chunked = false): Promise<{ status: number; body: { id?: string; error?: string } }> {
  return new Promise((resolve, reject) => {
    const length = chunked ? { "transfer-encoding": "chunked" } : { "content-length": String(bytes.length) }
    const req = httpRequest({ host: "127.0.0.1", port: servePort, method: "POST", path: "/api/images", setHost: false, headers: { ...served(token), "content-type": "application/octet-stream", ...length } }, (res) => {
      let text = ""
      res.on("data", (chunk: Buffer) => (text += chunk.toString()))
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(text) }))
    })
    req.on("error", reject)
    req.end(bytes)
  })
}

test("a Full access device attaches a photo and sends it over HTTPS; a Lead only device cannot upload", async () => {
  const photo = Buffer.alloc(6 * 1024 * 1024, 7)
  photo.set([0xff, 0xd8, 0xff, 0xe0])
  const full = await pair("iPhone", "full")
  for (const chunked of [false, true]) {
    const up = await upload(full, photo, chunked)
    expect(up).toMatchObject({ status: 201 })
    const paneId = sampleSnapshot().agents[0]?.paneId
    const sent = await send("POST", "/api/messages", served(full), { paneId, text: "", images: [up.body.id] })
    expect([sent.status, sent.json().images]).toEqual([200, [up.body.id]])
    expect((await send("GET", `/api/images/${up.body.id}`, served(full))).headers["content-type"]).toBe("image/jpeg")
  }
  expect((await upload(full, Buffer.alloc(MAX_IMAGE_BYTES + 1, 7))).status).toBe(413)
  const lead = await pair("Pixel 8", "lead")
  expect((await upload(lead, photo)).status).toBe(403)
  expect((await upload(lead, Buffer.concat([photo, photo]))).status).toBe(403)
})

test("a photo that is too large is refused without cutting the connection while it is still arriving", async () => {
  const full = await pair("iPhone", "full")
  const size = MAX_IMAGE_BYTES + 1024 * 1024
  const socket = connect(servePort, "127.0.0.1")
  try {
    let text = ""
    let ended = false
    socket.on("data", (chunk: Buffer) => (text += chunk.toString()))
    socket.on("error", () => (ended = true))
    socket.on("close", () => (ended = true))
    const head = (line: string, extra: Record<string, string>) => `${[line, ...Object.entries({ ...served(full), ...extra }).map(([name, value]) => `${name}: ${value}`)].join("\r\n")}\r\n\r\n`
    socket.write(head("POST /api/images HTTP/1.1", { "content-type": "application/octet-stream", "content-length": String(size) }))
    await expect.poll(() => text).toContain("413")
    // The rest of the photo, then another request on the same connection.
    socket.write(Buffer.alloc(size, 7))
    socket.write(head("GET /api/state HTTP/1.1", {}))
    await expect.poll(() => text).toContain("HTTP/1.1 200")
    expect(ended).toBe(false)
  } finally {
    socket.destroy()
  }
})
