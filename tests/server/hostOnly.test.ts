import { request as httpRequest } from "node:http"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { DEVICE_ROUTES, routesOf } from "../../src/server/phone/deviceGate.js"
import { HOST_ONLY_ROUTES, isHostOnly } from "../../src/server/phone/hostOnly.js"
import { createPhoneStore } from "../../src/server/phone/deviceStore.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import type { DevicePreviewConfig } from "../../src/server/previews/devicePreviews.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { IDLE_INSTALL } from "../../src/shared/install.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

// PC-only actions through two real listeners on loopback. Nothing is launched: the launcher and terminal are fakes.

const KEY = "session-key-123"
const HOOK = "hook-token"

let dir: string
let app: FastifyInstance
let phonePort: number
let launched: number
let terminals: number
let delivered: number
let installs: number
let previews: DevicePreviewConfig

function send(port: number, method: string, url: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const req = httpRequest({ host: "127.0.0.1", port, method, path: url, setHost: false, headers: { ...headers, ...(payload === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) }) } }, (res) => {
      let text = ""
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => (text += chunk))
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }))
    })
    req.on("error", reject)
    req.end(payload)
  })
}

const phoneHeaders = (): Record<string, string> => {
  const host = `127.0.0.1:${phonePort}`
  return { host, origin: `http://${host}`, "sec-fetch-site": "same-origin", "x-standup": "1", "x-hook-token": HOOK }
}

// A concrete URL for each listed route.
const URLS: Record<string, string> = {
  "/api/accounts/:kind/:id/sign-in": "/api/accounts/claude/a1/sign-in",
  "/api/setup/install/:tool": "/api/setup/install/claude",
  "/api/setup/sign-in/:tool": "/api/setup/sign-in/claude",
}
const urlOf = (route: string): string => URLS[route] ?? route

beforeEach(async () => {
  dir = await makeTempDir("got6-host-only-")
  launched = 0
  terminals = 0
  delivered = 0
  installs = 0
  previews = { publicOrigin: null, frameAncestor: null }
  const store = await openStore(dir)
  const engine = fakeEngine(sampleSnapshot())
  const poller = createPoller(engine, store)
  await poller.tick()
  app = buildApp({
    engine, store, poller, sessionKey: KEY, hookToken: HOOK, webRoot: null,
    spaceHomes: await openSpaceHomes(dir),
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    launch: async () => void launched++,
    findEditor: async () => null,
    signIn: { deliver: () => void delivered++, used: () => undefined },
    accounts: openAccountsStore({ dir, enabled: () => true }),
    openTerminal: async () => {
      terminals++
      return { ok: true }
    },
    devicePreviews: () => previews,
    // Stand-ins: nothing installs; a start is only counted.
    install: {
      installer: {
        view: () => ({ plans: [], job: IDLE_INSTALL }),
        start: async () => {
          installs++
          return { ok: true }
        },
        cancel: () => false,
        stopAll: () => undefined,
      },
      signInRun: () => ({ command: "claude", env: {} }),
    },
    phone: { store: createPhoneStore({ file: null, now: () => 1_000_000 }), interfaces: () => ({}), allowAddress: () => true, portFor: () => 0 },
  })
  await app.listen({ host: "127.0.0.1", port: 0 })
  await app.inject({ method: "PUT", url: "/api/phone", headers: sessionHeaders(KEY), payload: { on: true, address: "127.0.0.1" } })
  // It listens only while a code is open or a device is paired.
  const res = await app.inject({ method: "POST", url: "/api/phone/pairing", headers: sessionHeaders(KEY), payload: { scope: "lead" } })
  phonePort = Number(new URL(res.json().pairUrl).port)
})
afterEach(async () => {
  await app.close()
  await removeTempDir(dir)
})

test("every PC-only route exists, and none is on the phone's list", () => {
  const routes = routesOf(app)
  for (const rule of HOST_ONLY_ROUTES) {
    expect(routes.some((route) => route.method === rule.method && route.url === rule.route), rule.route).toBe(true)
    expect(DEVICE_ROUTES.some((route) => route.method === rule.method && route.route === rule.route), rule.route).toBe(false)
  }
  expect(isHostOnly("HEAD", "/api/open-path/editor")).toBe(true)
  expect(isHostOnly("GET", "/api/open-path")).toBe(false)
  expect(isHostOnly("GET", undefined)).toBe(false)
})

test("each PC-only route is refused on the device listener", async () => {
  for (const rule of HOST_ONLY_ROUTES) {
    const res = await send(phonePort, rule.method, urlOf(rule.route), phoneHeaders(), rule.method === "POST" ? { path: dir } : undefined)
    // Not signed in: told nothing more than that.
    expect(res.status, rule.route).toBe(401)
    expect(JSON.parse(res.body), rule.route).toEqual({ error: "signed_out" })
    // Another Host never gets that far.
    expect(JSON.parse((await send(phonePort, rule.method, urlOf(rule.route), { ...phoneHeaders(), host: "evil.example" })).body), rule.route).toEqual({ error: "forbidden" })
  }
  expect({ launched, terminals, delivered, installs }).toEqual({ launched: 0, terminals: 0, delivered: 0, installs: 0 })
})

test("each still works on the desk", async () => {
  const desk = (method: "GET" | "POST", url: string, extra: Record<string, string> = {}, payload?: object) => app.inject({ method, url, headers: { ...sessionHeaders(KEY), ...extra }, ...(payload ? { payload } : {}) })
  expect((await desk("POST", "/api/open-path", {}, { path: dir })).statusCode).toBe(204)
  expect(launched).toBe(1)
  expect((await desk("GET", "/api/open-path/editor")).json()).toEqual({ code: false })
  // No such account: the route answers itself, the PC-only check is not in the way.
  expect((await desk("POST", "/api/accounts/claude/a1/sign-in", {}, {})).json()).not.toEqual({ error: "host_only" })
  expect((await app.inject({ method: "POST", url: "/api/open-request", headers: { host: "127.0.0.1:4517", "x-hook-token": HOOK } })).statusCode).toBe(200)
  expect(delivered).toBe(1)
  expect((await desk("POST", "/api/setup/install/claude")).statusCode).toBe(202)
  expect(installs).toBe(1)
  expect((await desk("POST", "/api/setup/sign-in/claude")).statusCode).toBe(204)
  expect(terminals).toBe(1)
})

test("the desk's state says it runs on the PC", async () => {
  expect((await app.inject({ method: "GET", url: "/api/state", headers: sessionHeaders(KEY) })).json().onHost).toBe(true)
})

test("the device page may frame its own origin, and the public preview origin when one is set", async () => {
  const page = async () => String((await send(phonePort, "GET", "/", { ...phoneHeaders(), "sec-fetch-mode": "navigate" })).headers["content-security-policy"])
  expect(await page()).toContain("frame-src http://127.0.0.1:* http://127.0.0.2:* 'self';")
  previews = { publicOrigin: "https://pc.example.ts.net:8443", frameAncestor: null }
  expect(await page()).toContain("frame-src http://127.0.0.1:* http://127.0.0.2:* 'self' https://pc.example.ts.net:8443;")
})

// A Full access device, paired the real way: its state says it is not the PC, and PC-only routes stay refused.
async function pairAs(scope: "lead" | "full"): Promise<Record<string, string>> {
  const code = (await app.inject({ method: "POST", url: "/api/phone/pairing", headers: sessionHeaders(KEY), payload: { scope } })).json().code
  const res = await send(phonePort, "POST", "/api/phone/pair", phoneHeaders(), { code, name: "Laptop" })
  expect(res.status).toBe(200)
  const cookie = String(res.headers["set-cookie"]).split(";")[0] ?? ""
  return { ...phoneHeaders(), cookie }
}

test("a full device's state says it is not on the PC", async () => {
  const headers = await pairAs("full")
  const res = await send(phonePort, "GET", "/api/state", headers)
  expect(res.status).toBe(200)
  expect(JSON.parse(res.body).onHost).toBe(false)
})

test.each(["full", "lead"] as const)("PC-only routes are refused for a %s device and still work on the desk", async (scope) => {
  const headers = await pairAs(scope)
  for (const rule of HOST_ONLY_ROUTES) {
    const res = await send(phonePort, rule.method, urlOf(rule.route), headers, rule.method === "POST" ? { path: dir } : undefined)
    expect(res.status, rule.route).toBe(403)
    expect(JSON.parse(res.body), rule.route).toEqual({ error: "host_only" })
  }
  expect((await send(phonePort, "POST", "/api/open-request", headers)).status).toBe(403)
  expect({ launched, terminals, delivered, installs }).toEqual({ launched: 0, terminals: 0, delivered: 0, installs: 0 })
  expect((await app.inject({ method: "POST", url: "/api/open-path", headers: sessionHeaders(KEY), payload: { path: dir } })).statusCode).toBe(204)
  expect(launched).toBe(1)
})
