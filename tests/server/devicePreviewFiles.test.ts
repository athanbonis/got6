import { mkdir, realpath, symlink, writeFile } from "node:fs/promises"
import { request as httpRequest } from "node:http"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createPhoneStore } from "../../src/server/phone/deviceStore.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { makeTempDir, removeTempDir } from "./tempDir.js"

// A phone opens a page, its files, a video and a folder from its own listener, with no preview origin set.

const KEY = "session-key-123"
const HOOK = "hook-token"
let dir: string
let proj: string
let app: FastifyInstance
let phonePort: number

type Reply = { status: number; headers: Record<string, string | string[] | undefined>; body: string }

function send(method: string, url: string, headers: Record<string, string>, body?: unknown): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const req = httpRequest({ host: "127.0.0.1", port: phonePort, method, path: url, setHost: false, headers: { ...headers, ...(payload === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) }) } }, (res) => {
      let text = ""
      res.setEncoding("utf8")
      res.on("data", (chunk: string) => (text += chunk))
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }))
    })
    req.on("error", reject)
    req.end(payload)
  })
}

const host = (): string => `127.0.0.1:${phonePort}`
const apiHeaders = (cookie: string): Record<string, string> => ({ host: host(), origin: `http://${host()}`, "sec-fetch-site": "same-origin", "x-standup": "1", cookie })
// What a sandboxed frame sends for its files: no cookie, no app header, cross-site.
const frameHeaders = (extra: Record<string, string> = {}): Record<string, string> => ({ host: host(), "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors", ...extra })

async function pairAs(scope: "lead" | "full"): Promise<string> {
  const code = (await app.inject({ method: "POST", url: "/api/phone/pairing", headers: sessionHeaders(KEY), payload: { scope } })).json().code
  const res = await send("POST", "/api/phone/pair", { host: host(), origin: `http://${host()}`, "sec-fetch-site": "same-origin", "x-standup": "1" }, { code, name: "Phone" })
  expect(res.status).toBe(200)
  return String(res.headers["set-cookie"]).split(";")[0] ?? ""
}

beforeEach(async () => {
  dir = await realpath(await makeTempDir("got6-device-previews-"))
  proj = path.join(dir, "proj")
  for (const sub of ["site/pages", "site/kit", "site/shots", "notes", ".hidden"]) await mkdir(path.join(proj, sub), { recursive: true })
  await writeFile(path.join(proj, "site/pages/a.html"), '<!doctype html><link rel="stylesheet" href="../kit/kit.css"><img src="../shots/s.png"><a href="../report.md">r</a>')
  await writeFile(path.join(proj, "site/kit/kit.css"), "body{}")
  await writeFile(path.join(proj, "site/shots/s.png"), "png")
  await writeFile(path.join(proj, "site/report.md"), "# r")
  await writeFile(path.join(proj, ".hidden/secret.css"), "x")
  await writeFile(path.join(proj, "clip.mp4"), Buffer.alloc(1000, 7))
  await writeFile(path.join(proj, "notes/n.md"), "# n")
  await writeFile(path.join(dir, "outside.mp4"), "o")
  await symlink(dir, path.join(proj, "site/out")).catch(() => undefined)
  const store = await openStore(dir)
  const snapshot = sampleSnapshot()
  const engine = fakeEngine({ ...snapshot, agents: snapshot.agents.map((agent) => ({ ...agent, cwd: proj })) })
  const poller = createPoller(engine, store)
  await poller.tick()
  app = buildApp({
    engine, store, poller, sessionKey: KEY, hookToken: HOOK, webRoot: null,
    spaceHomes: await openSpaceHomes(dir),
    profile: await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" }),
    phone: { store: createPhoneStore({ file: null, now: () => 1_000_000 }), interfaces: () => ({}), allowAddress: () => true, portFor: () => 0 },
  })
  await app.listen({ host: "127.0.0.1", port: 0 })
  await app.inject({ method: "PUT", url: "/api/phone", headers: sessionHeaders(KEY), payload: { on: true, address: "127.0.0.1" } })
  const res = await app.inject({ method: "POST", url: "/api/phone/pairing", headers: sessionHeaders(KEY), payload: { scope: "lead" } })
  phonePort = Number(new URL(res.json().pairUrl).port)
})
afterEach(async () => {
  await app.close()
  await removeTempDir(dir)
})

const ask = async (cookie: string, route: string, file: string): Promise<{ status: number; json: Record<string, unknown> }> => {
  const res = await send("POST", route, apiHeaders(cookie), { path: file })
  return { status: res.status, json: JSON.parse(res.body) as Record<string, unknown> }
}

test("a page opens from the phone's own listener, with the files and notes it links to, and nothing else", async () => {
  const cookie = await pairAs("full")
  const { status, json } = await ask(cookie, "/api/html-preview", path.join(proj, "site/pages/a.html"))
  expect(status).toBe(200)
  const base = String(json.url)
  // The page folder is the first folder below the root, so "../kit/kit.css" and "../shots/s.png" load.
  expect(base).toBe(`/p/${json.token}/pages/a.html`)
  const at = (file: string) => `/p/${json.token}/${file}`
  const page = await send("GET", base, frameHeaders())
  expect(page.status).toBe(200)
  expect(String(page.headers["content-security-policy"])).toContain("sandbox allow-scripts")
  expect(String(page.headers["content-security-policy"])).toContain(`frame-ancestors http://${host()}`)
  expect(page.headers["cache-control"]).toBe("no-store")
  expect(page.body).toContain("got6-preview-esc")
  expect((await send("GET", at("kit/kit.css"), frameHeaders())).headers["content-type"]).toBe("text/css; charset=utf-8")
  expect((await send("GET", at("shots/s.png"), frameHeaders())).status).toBe(200)
  expect((await send("GET", at("report.md"), frameHeaders())).headers["content-type"]).toBe("text/plain; charset=utf-8")
  // Not in the folder, hidden, outside by "..", or out through a link.
  expect((await send("GET", at("../../clip.mp4"), frameHeaders())).status).toBe(404)
  expect((await send("GET", at("..%2F..%2Fclip.mp4"), frameHeaders())).status).toBe(404)
  expect((await send("GET", at("out/outside.mp4"), frameHeaders())).status).toBe(404)
  expect((await send("GET", at(".hidden/secret.css"), frameHeaders())).status).toBe(404)
  expect((await send("GET", `/p/${"A".repeat(22)}/pages/a.html`, frameHeaders())).status).toBe(404)
})

test("the preview file route keeps the exact Host, and the desktop has no such route", async () => {
  const cookie = await pairAs("full")
  const { json } = await ask(cookie, "/api/html-preview", path.join(proj, "site/pages/a.html"))
  const url = String(json.url)
  expect((await send("GET", url, frameHeaders({ host: "evil.example" }))).status).toBe(403)
  // On the desktop's own listener the path is a 404 for a signed-in browser, not a page.
  expect((await app.inject({ method: "GET", url, headers: sessionHeaders(KEY) })).statusCode).toBe(404)
})

test("a video is sent in ranges, which iOS needs, from a link a Full access device asks for", async () => {
  const cookie = await pairAs("full")
  const { status, json } = await ask(cookie, "/api/artifact-preview", path.join(proj, "clip.mp4"))
  expect(status).toBe(200)
  expect(json).toMatchObject({ kind: "video", bytes: 1000 })
  const url = String(json.url)
  const whole = await send("GET", url, frameHeaders())
  expect(whole.status).toBe(200)
  expect(whole.headers["accept-ranges"]).toBe("bytes")
  expect(whole.headers["content-type"]).toBe("video/mp4")
  const part = await send("GET", url, frameHeaders({ range: "bytes=0-1" }))
  expect(part.status).toBe(206)
  expect(part.headers["content-range"]).toBe("bytes 0-1/1000")
  expect(part.body.length).toBe(2)
  expect((await send("GET", url, frameHeaders({ range: "bytes=5000-" }))).status).toBe(416)
  expect((await send("HEAD", url, frameHeaders())).headers["content-length"]).toBe("1000")
})

test("a folder is listed with what a phone can open; a path outside, a hidden folder and a Lead-only device are refused", async () => {
  const full = await pairAs("full")
  const listed = await ask(full, "/api/artifact-preview", `${path.join(proj, "site")}/`)
  expect(listed.status).toBe(200)
  const entries = listed.json.entries as { name: string; kind: string; path: string }[]
  expect(entries.map((entry) => [entry.name, entry.kind])).toEqual([["kit", "folder"], ["pages", "folder"], ["shots", "folder"], ["report.md", "md"]])
  expect(entries[0].path).toBe(path.join(proj, "site/kit"))
  expect((await ask(full, "/api/artifact-preview", `${proj}/`)).json.entries).toHaveLength(3)
  const outside = await ask(full, "/api/artifact-preview", `${dir}/`)
  const hidden = await ask(full, "/api/artifact-preview", `${path.join(proj, ".hidden")}/`)
  const gone = await ask(full, "/api/artifact-preview", `${path.join(dir, "nowhere")}/`)
  expect(outside).toEqual({ status: 403, json: { error: "not_allowed" } })
  expect(hidden).toEqual(outside)
  expect(gone).toEqual(outside)
  expect(await ask(full, "/api/artifact-preview", path.join(dir, "outside.mp4"))).toEqual(outside)
  const lead = await pairAs("lead")
  expect((await send("POST", "/api/artifact-preview", apiHeaders(lead), { path: path.join(proj, "clip.mp4") })).status).toBe(403)
  // The desktop opens these in its own programs.
  const desk = await app.inject({ method: "POST", url: "/api/artifact-preview", headers: sessionHeaders(KEY), payload: { path: path.join(proj, "clip.mp4") } })
  expect(desk.statusCode).toBe(409)
})
