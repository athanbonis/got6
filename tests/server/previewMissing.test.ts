import { createServer, request as httpRequest } from "node:http"
import { mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createPhoneStore } from "../../src/server/phone/deviceStore.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"
import { tempDir } from "./tempDir.js"

const KEY = "session-key-123"
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)])
const REFUSED = { status: 403, body: '{"error":"not_allowed"}' }
const MISSING = { status: 404, body: '{"error":"not_found"}' }

type Answer = { status: number; body: string }
type Ask = (file: string) => Promise<Answer>

let dir: string
let root: string
let out: string
let port: number
let app: FastifyInstance

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen({ host: "127.0.0.1", port: 0 }, resolve))
  const { port: free } = probe.address() as { port: number }
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return free
}

beforeEach(async () => {
  dir = await realpath(await tempDir("got6-missing-"))
  root = path.join(dir, "root")
  out = path.join(dir, "out")
  await mkdir(path.join(root, "docs"), { recursive: true })
  await mkdir(path.join(out, "sub"), { recursive: true })
  for (const ext of ["html", "md", "png"]) {
    const bytes = ext === "png" ? PNG : "x"
    for (const name of ["real", ".dot"]) await writeFile(path.join(out, `${name}.${ext}`), bytes)
    await writeFile(path.join(root, "docs", `real.${ext}`), bytes)
    await writeFile(path.join(root, `.dot.${ext}`), bytes)
  }
  await writeFile(path.join(out, "key.txt"), "x")
  port = await freePort()
  const store = await openStore(dir)
  const engine = fakeEngine(sampleSnapshot())
  app = buildApp({
    engine, store, poller: createPoller(engine, store), spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir, { readGitConfig: async () => null, userName: () => "ada" }), sessionKey: KEY, hookToken: "hook-token", webRoot: null,
    managed: { root, git: async () => ({ code: 1, stdout: "", stderr: "" }) },
    phone: { store: createPhoneStore({ file: null }), interfaces: () => ({}), allowAddress: () => true, portFor: () => port, servePorts: [port], tailscale: async () => "{}", hostSetup: async () => ({ platform: "linux", distro: "arch", ufwOn: false }), ping: async () => false },
  })
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

function desk(url: string): Ask {
  return async (file) => {
    const res = await app.inject({ method: "POST", url, headers: sessionHeaders(KEY), payload: { path: file } })
    return { status: res.statusCode, body: res.body }
  }
}

// A paired device on the real device listener, at 127.0.0.1.
async function device(scope: "lead" | "full", url: string): Promise<Ask> {
  if (!app.server.listening) await app.listen({ host: "127.0.0.1", port: 0 })
  const desktop = (method: "PUT" | "POST", to: string, payload: object) => app.inject({ method, url: to, headers: sessionHeaders(KEY), payload })
  expect((await desktop("PUT", "/api/phone", { on: true, mode: "address", address: "127.0.0.1" })).statusCode).toBe(200)
  const headers = { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "x-standup": "1", "content-type": "application/json" }
  const post = (to: string, body: object, cookie?: string) =>
    new Promise<Answer & { cookie: string }>((resolve, reject) => {
      const payload = JSON.stringify(body)
      const req = httpRequest({ host: "127.0.0.1", port, method: "POST", path: to, setHost: false, headers: { ...headers, ...(cookie ? { cookie } : {}), "content-length": String(Buffer.byteLength(payload)) } }, (res) => {
        const chunks: Buffer[] = []
        res.on("data", (chunk: Buffer) => chunks.push(chunk))
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8"), cookie: String(res.headers["set-cookie"]) }))
      })
      req.on("error", reject)
      req.end(payload)
    })
  const { code } = (await desktop("POST", "/api/phone/pairing", { scope })).json()
  const paired = await post("/api/phone/pair", { code, name: scope })
  expect(paired.status).toBe(200)
  const token = /hc_key_device=([^;]+)/.exec(paired.cookie)?.[1] ?? ""
  return async (file) => {
    const { status, body } = await post(url, { path: file }, `hc_key_device=${token}`)
    return { status, body }
  }
}

async function tryLink(target: string, link: string, type: "junction" | "file"): Promise<boolean> {
  try {
    await symlink(target, link, type)
    return true
  } catch {
    // Windows without the right to make links.
    return false
  }
}

const CASES: [string, string, () => Ask | Promise<Ask>][] = [
  ["HTML on the PC page", "html", () => desk("/api/html-preview")],
  ["Markdown on the PC page", "md", () => desk("/api/md-preview")],
  ["Markdown from a Full access device", "md", () => device("full", "/api/md-preview")],
  ["A picture on the PC page", "png", () => desk("/api/local-image")],
  ["A picture from a Full access device", "png", () => device("full", "/api/local-image")],
]

describe.each(CASES)("%s", (_name, ext, asker) => {
  let ask: Ask
  beforeEach(async () => {
    ask = await asker()
  })

  test("an outside path gets one answer, whether or not the file exists", async () => {
    for (const parts of [["real"], ["gone"], [".dot"], [".gone"], ["no", "such", "folder", "gone"], ["key.txt", "gone"]]) {
      const file = `${path.join(out, ...parts)}.${ext}`
      expect(await ask(file), file).toEqual(REFUSED)
    }
    for (const name of ["real", "gone"]) expect(await ask(`${root}${path.sep}..${path.sep}out${path.sep}${name}.${ext}`)).toEqual(REFUSED)
  })

  test("a link that leads outside gets one answer, also when it leads to nothing", async () => {
    const docs = path.join(root, "docs")
    for (const name of [`real.${ext}`, `gone.${ext}`, "key.txt", "gone.txt"]) {
      const link = path.join(docs, `to-${name}.${ext}`)
      if (await tryLink(path.join(out, name), link, "file")) expect(await ask(link), name).toEqual(REFUSED)
      const second = path.join(docs, `twice-${name}.${ext}`)
      if (await tryLink(link, second, "file")) expect(await ask(second), `twice ${name}`).toEqual(REFUSED)
    }
    for (const [name, target] of [["open", out], ["nowhere", path.join(out, "gone")]] as const) {
      const folder = path.join(docs, name)
      if (await tryLink(target, folder, "junction")) for (const file of ["real", "gone"]) expect(await ask(path.join(folder, `${file}.${ext}`)), `${name}/${file}`).toEqual(REFUSED)
    }
    // A ".." in a link's target leaves the linked folder's real parent, not the folder that holds the link.
    if (process.platform !== "win32" && (await tryLink(path.join(out, "sub"), path.join(docs, "sub"), "file"))) {
      for (const name of ["real", "gone"]) {
        const link = path.join(docs, `up-${name}.${ext}`)
        await symlink(`sub/../${name}.${ext}`, link)
        expect(await ask(link), `up ${name}`).toEqual(REFUSED)
      }
    }
  })

  test("a missing file in an allowed folder still says it is missing", async () => {
    expect((await ask(path.join(root, "docs", `real.${ext}`))).status).toBe(200)
    expect(await ask(path.join(root, "docs", `gone.${ext}`))).toEqual(MISSING)
    expect(await ask(path.join(root, "no", "folder", `gone.${ext}`))).toEqual(MISSING)
    const link = path.join(root, "docs", `inside.${ext}`)
    if (await tryLink(path.join(root, `gone.${ext}`), link, "file")) expect(await ask(link)).toEqual(MISSING)
  })

  test("links that go round in circles are refused", async () => {
    const one = path.join(root, "docs", `one.${ext}`)
    const two = path.join(root, "docs", `two.${ext}`)
    if ((await tryLink(two, one, "file")) && (await tryLink(one, two, "file"))) expect(await ask(one)).toEqual(REFUSED)
  })
})

test.each([["html", "/api/html-preview"], ["png", "/api/local-image"]])("%s: a dot name in an allowed folder gets one answer too", async (ext, url) => {
  const ask = desk(url)
  for (const name of [".dot", ".gone"]) expect(await ask(path.join(root, `${name}.${ext}`)), name).toEqual(REFUSED)
})

test("a Full access device gets a preview inside the folders and one answer outside; a Lead-only one no preview or picture", async () => {
  const files = (ext: string) => [path.join(root, "docs", `real.${ext}`), path.join(out, `real.${ext}`), path.join(out, `gone.${ext}`)]
  const fullHtml = await device("full", "/api/html-preview")
  const [inside, ...outside] = await Promise.all(files("html").map(fullHtml))
  expect(inside.status).toBe(200)
  for (const answer of outside) expect(answer).toEqual(REFUSED)
  for (const [ext, url] of [["html", "/api/html-preview"], ["md", "/api/md-preview"], ["png", "/api/local-image"]] as const) {
    const lead = await device("lead", url)
    const answers = await Promise.all(files(ext).map(lead))
    for (const answer of answers) expect(answer).toEqual({ status: 403, body: answers[0].body })
  }
})
