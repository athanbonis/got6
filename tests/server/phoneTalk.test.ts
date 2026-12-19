import { mkdir, writeFile } from "node:fs/promises"
import { createServer, request as httpRequest } from "node:http"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { pageCsp } from "../../src/server/core/pageCsp.js"
import { createPhoneStore, type PhoneStore } from "../../src/server/phone/deviceStore.js"
import { createPairing } from "../../src/server/phone/pairing.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openLeadEngineStore } from "../../src/server/settings/leadEngineStore.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { createSettingsService, type SettingsService } from "../../src/server/settings/settingsService.js"
import { createMemorySettingsStore } from "../../src/server/settings/settingsStore.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

// Talk and voice input on a phone through Tailscale Serve: the page, the speech workers and a reload of the page.
// A fake engine and a fake `tailscale status` only; nothing real runs.

const KEY = "session-key-123"
const NAME = "studio-pc.tail4c2e.ts.net"
const ORIGIN = `https://${NAME}`
const WORKER = "/assets/voiceWorker-abc.js"

let dir: string
let app: FastifyInstance
let phoneStore: PhoneStore
let settings: SettingsService
let servePort: number
let cookie: string

interface Sent {
  status: number
  headers: Record<string, string | string[] | undefined>
  text: string
}

function send(method: string, url: string, headers: Record<string, string>, body?: unknown): Promise<Sent> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const req = httpRequest({ host: "127.0.0.1", port: servePort, method, path: url, setHost: false, headers: { ...headers, ...(payload === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) }) } }, (res) => {
      let text = ""
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => (text += chunk))
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }))
    })
    req.on("error", reject)
    req.end(payload)
  })
}

const desktop = (method: "GET" | "PUT" | "POST", url: string, payload?: object) => app.inject({ method, url, headers: sessionHeaders(KEY), ...(payload === undefined ? {} : { payload }) })
// What Safari sends for the page's own fetch calls.
const api = (extra: Record<string, string> = {}) => ({ host: NAME, origin: ORIGIN, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "x-standup": "1", cookie, ...extra })
// What Safari sends when it loads the page itself.
const load = (site: string, extra: Record<string, string> = {}) => ({ host: NAME, "sec-fetch-site": site, "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", cookie, ...extra })
const worker = () => ({ host: NAME, "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin", "sec-fetch-dest": "worker", cookie })

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen({ host: "127.0.0.1", port: 0 }, resolve))
  const address = probe.address()
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return typeof address === "object" && address !== null ? address.port : 0
}

const engineFacts = { kinds: ["claude"], allKinds: ["claude"], installed: () => true, loginWorks: async () => true, providerKind: () => false, providerReady: () => false }

beforeEach(async () => {
  dir = await makeTempDir("got6-phone-talk-")
  const webRoot = path.join(dir, "web")
  await mkdir(path.join(webRoot, "assets"), { recursive: true })
  await writeFile(path.join(webRoot, "index.html"), "<!doctype html><title>Got6</title>")
  await writeFile(path.join(webRoot, WORKER.slice(1)), "postMessage(1)")
  servePort = await freePort()
  const engine = fakeEngine(sampleSnapshot())
  const store = await openStore(dir)
  const poller = createPoller(engine, store)
  await poller.tick()
  phoneStore = createPhoneStore({ file: null, now: () => 1_000_000, initial: null })
  settings = createSettingsService({ store: createMemorySettingsStore(), sources: () => ({ user: {}, policy: {} }) })
  app = buildApp({
    leadEngine: { store: openLeadEngineStore(dir, () => engineFacts), facts: () => engineFacts },
    engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }), sessionKey: KEY, hookToken: "hook-token", webRoot,
    got6Settings: settings,
    phone: {
      store: phoneStore, pairing: createPairing(() => 1_000_000), interfaces: () => ({}), now: () => 1_000_000, servePorts: [servePort],
      tailscale: async () => JSON.stringify({ BackendState: "Running", Self: { DNSName: `${NAME}.`, TailscaleIPs: ["100.101.7.22"] } }),
      hostSetup: async () => ({ platform: "linux", distro: "arch", ufwOn: true }),
      ping: async () => true,
    },
  })
  await app.listen({ host: "127.0.0.1", port: 0 })
  await desktop("PUT", "/api/phone", { on: true, mode: "tailscale-serve", hostName: NAME })
  const { code } = (await desktop("POST", "/api/phone/pairing", { scope: "full" })).json()
  const paired = await send("POST", "/api/phone/pair", { host: NAME, origin: ORIGIN, "sec-fetch-site": "same-origin", "x-standup": "1" }, { code, name: "iPhone" })
  expect(paired.status).toBe(200)
  cookie = /(hc_key_device[^=]*=[^;]+)/.exec(String(paired.headers["set-cookie"]))?.[1] ?? ""
})
afterEach(async () => {
  await app.close()
  await removeTempDir(dir)
})

test("with voice on, the phone page and its speech workers may start the speech runtime, as on the desktop", async () => {
  const policy = async (url: string, headers: Record<string, string>) => String((await send("GET", url, headers)).headers["content-security-policy"])
  expect(await policy("/", load("none"))).not.toContain("wasm-unsafe-eval")
  expect(await policy(WORKER, worker())).not.toContain("wasm-unsafe-eval")
  await settings.change("voiceOn", true)
  for (const [url, headers] of [["/", load("none")], [WORKER, worker()]] as const) {
    const res = await send("GET", url, headers)
    expect(res.status, url).toBe(200)
    expect(String(res.headers["content-security-policy"]), url).toContain("script-src 'self' 'wasm-unsafe-eval'")
  }
  // The desktop page follows the same setting.
  expect(String((await app.inject({ method: "GET", url: "/", headers: { ...sessionHeaders(KEY), "sec-fetch-mode": "navigate" } })).headers["content-security-policy"])).toBe(pageCsp(true))
  await settings.change("voiceOn", false)
  expect(await policy(WORKER, worker())).not.toContain("wasm-unsafe-eval")
})

test("Safari reloading the page loads it again, whatever Sec-Fetch-Site it sends", async () => {
  for (const site of ["none", "same-origin", "same-site", "cross-site"]) {
    const res = await send("GET", "/", load(site))
    expect(res.status, site).toBe(200)
    expect(res.text, site).toContain("<title>Got6</title>")
  }
  // Still a load of the page only: a foreign Origin, a POST, or an API route stays refused.
  expect((await send("GET", "/", load("cross-site", { origin: "https://evil.example" }))).status).toBe(403)
  expect((await send("POST", "/", load("cross-site"))).status).toBe(403)
  expect((await send("GET", "/api/state", load("cross-site"))).status).toBe(403)
  expect((await send("GET", WORKER, { ...worker(), "sec-fetch-site": "cross-site" })).status).toBe(403)
})

test("a refused page load shows a page with a way back, not bare JSON; fetch calls still get JSON", async () => {
  const loaded = await send("GET", "/api/state", load("same-origin"))
  expect(loaded.status).toBe(403)
  expect(String(loaded.headers["content-type"])).toMatch(/^text\/html/)
  expect(loaded.text).toContain('<a href="/">Open Got6</a>')
  expect(loaded.text).not.toContain('"error"')
  const fetched = await send("GET", "/api/state", api({ "x-standup": "" }))
  expect(fetched.status).toBe(403)
  expect(JSON.parse(fetched.text)).toEqual({ error: "forbidden" })
})

test("refusals for a bad origin or a missing app header are in the phone log with the route", async () => {
  await send("GET", "/api/state", api({ "x-standup": "" }))
  await send("GET", WORKER, { ...worker(), "sec-fetch-site": "cross-site" })
  const lines = phoneStore.logs().map((entry) => entry.text)
  expect(lines.some((line) => line.includes("GET /api/state (no app header"))).toBe(true)
  expect(lines.some((line) => line.includes("GET /* (origin, site cross-site, mode same-origin)"))).toBe(true)
})

test("what Talk does at the end of speech is allowed for a Full access phone", async () => {
  await settings.change("voiceOn", true)
  await settings.change("talkOn", true)
  expect((await send("POST", "/api/lead/talk/start", { ...api(), "x-got6-tab": "tab1" })).status).not.toBe(403)
  expect((await send("GET", "/api/lead/talk?after=m1", api())).status).toBe(200)
  expect((await send("GET", "/api/voice-model/whisper-tiny-wasm", api())).status).not.toBe(403)
  expect((await send("GET", "/voice-models/onnx-community/whisper-tiny/config.json", worker())).status).toBe(404)
})
