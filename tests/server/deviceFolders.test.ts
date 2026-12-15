import { mkdir, realpath } from "node:fs/promises"
import { request as httpRequest } from "node:http"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { runGit } from "../../src/server/core/git.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { buildApp } from "../../src/server/http/app.js"
import { openStore } from "../../src/server/messages/store.js"
import { createPhoneStore } from "../../src/server/phone/deviceStore.js"
import { createMemoryApprovedFolders, type ApprovedFolders } from "../../src/server/repos/approvedFolders.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

// A Full access device and folders outside the managed root: only the page on this computer approves one. A fake engine.

const KEY = "session-key-123"

let dir: string
let shop: string
let app: FastifyInstance
let approved: ApprovedFolders
let port: number
let token: string

const desktop = (url: string, payload: object, method: "POST" | "PUT" = "POST") => app.inject({ method, url, headers: sessionHeaders(KEY), payload })

function send(method: string, url: string, body?: object): Promise<{ status: number; headers: Record<string, unknown>; body: any }> {
  return new Promise((resolve, reject) => {
    const host = `127.0.0.1:${port}`
    const req = httpRequest({ host: "127.0.0.1", port, method, path: url, setHost: false, headers: { host, origin: `http://${host}`, "sec-fetch-site": "same-origin", "x-standup": "1", cookie: `hc_key_device=${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) } }, (res) => {
      let text = ""
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => (text += chunk))
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text === "" ? null : JSON.parse(text) }))
    })
    req.on("error", reject)
    req.end(body === undefined ? undefined : JSON.stringify(body))
  })
}

beforeEach(async () => {
  dir = await realpath(await makeTempDir("got6-device-folders-"))
  shop = path.join(dir, "work", "shop")
  await mkdir(shop, { recursive: true })
  await mkdir(path.join(dir, "Got6"))
  await runGit(shop, ["init", "-q"])
  const engine = fakeEngine(sampleSnapshot())
  const store = await openStore(dir)
  const poller = createPoller(engine, store)
  await poller.tick()
  approved = createMemoryApprovedFolders()
  app = buildApp({
    engine, store, poller, sessionKey: KEY, hookToken: "hook-token", webRoot: null,
    spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    managed: { root: path.join(dir, "Got6"), git: runGit }, approvedFolders: { store: approved, dataDir: path.join(dir, "data") },
    phone: { store: createPhoneStore({ file: null }), interfaces: () => ({}), allowAddress: () => true, portFor: () => 0 },
  })
  await app.listen({ host: "127.0.0.1", port: 0 })
  expect((await desktop("/api/phone", { on: true, address: "127.0.0.1" }, "PUT")).statusCode).toBe(200)
  const pairing = (await desktop("/api/phone/pairing", { scope: "full" })).json()
  port = Number(new URL(pairing.pairUrl).port)
  token = ""
  const paired = await send("POST", "/api/phone/pair", { code: pairing.code, name: "Laptop" })
  expect(paired.status).toBe(200)
  token = /hc_key_device=([^;]+)/.exec(String(paired.headers["set-cookie"]))?.[1] ?? ""
})
afterEach(async () => {
  await app.close()
  await removeTempDir(dir)
})

test("a Full access device never approves a folder outside the managed root", async () => {
  expect((await send("POST", "/api/folders/approve", { path: shop })).status).toBe(403)
  expect((await send("POST", "/api/setup/folder-check", { path: shop })).status).toBe(403)
  expect((await send("GET", "/api/setup/projects")).status).toBe(403)
  expect(await send("POST", "/api/spaces", { name: "shop", cwd: shop, approve: true })).toMatchObject({ status: 403, body: { error: "needs_approval" } })
  expect(approved.has(shop)).toBe(false)
  // The same call from the page on this computer works.
  expect((await desktop("/api/spaces", { name: "shop", cwd: shop, approve: true })).statusCode).toBe(201)
  expect(approved.has(shop)).toBe(true)
})

test("a space on a folder approved on the PC can be made from a device", async () => {
  expect((await desktop("/api/folders/approve", { path: shop })).statusCode).toBe(200)
  expect((await send("POST", "/api/spaces", { name: "shop", cwd: shop })).status).toBe(201)
})

test("a device never adds an outside checkout to a space, even confirmed", async () => {
  const made = await desktop("/api/spaces", { name: "Plain" })
  expect(made.statusCode).toBe(201)
  const url = `/api/spaces/${made.json().workspaceId}/repos`
  expect(await send("POST", url, { repo: shop, confirm: true })).toMatchObject({ status: 403, body: { error: "outside_on_pc" } })
  expect((await desktop(url, { repo: shop })).json()).toMatchObject({ error: "confirm_outside" })
  expect((await desktop(url, { repo: shop, confirm: true })).statusCode).toBe(201)
})
