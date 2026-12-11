import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createBugReports, createRateLimit } from "../../src/server/core/bugReport.js"
import type { GhResult, GhRunner } from "../../src/server/core/gh.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"

const KEY = "session-key-123"
const URL = "https://github.com/athanbonis/got6/issues/9"
const ok = (stdout: string): GhResult => ({ code: 0, stdout, stderr: "", missing: false })

let dir: string
let app: FastifyInstance | null = null
let calls: string[][] = []
let bodies: string[] = []

// A fake gh; the real one is never run.
async function start(replies: GhResult[]): Promise<FastifyInstance> {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-bugroutes-"))
  calls = []
  bodies = []
  const queue = [...replies]
  const run: GhRunner = async (args) => {
    calls.push(args)
    return queue.shift() ?? ok("")
  }
  const bugReports = createBugReports({
    run,
    version: () => "v1.2.3",
    channel: () => "stable",
    osText: () => "test-os",
    repo: () => "athanbonis/got6",
    readLog: async () => "log for jane@example.com in C:\\Users\\jane\\x",
    limit: createRateLimit(2, 1000, () => 0),
    temp: async (body) => {
      bodies.push(body)
      return { path: "/tmp/fake/body.md", remove: async () => undefined }
    },
  })
  const store = await openStore(dir)
  const engine = fakeEngine(sampleSnapshot())
  const poller = createPoller(engine, store)
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir), sessionKey: KEY, hookToken: "hook", webRoot: null, bugReports })
  return app
}

beforeEach(() => {
  app = null
})

afterEach(async () => {
  await app?.close()
  await rm(dir, { recursive: true, force: true })
})

const post = (server: FastifyInstance, url: string, payload: unknown, extra: Record<string, string> = {}) =>
  server.inject({ method: "POST", url, headers: { ...sessionHeaders(KEY), ...extra }, payload: payload as object })

test("preview shows the redacted report and files nothing", async () => {
  const server = await start([])
  const response = await post(server, "/api/bug-report/preview", { what: "Broke for jane@example.com", expected: "ok" })
  expect(response.statusCode).toBe(200)
  const body = response.json<{ title: string; body: string; repo: string }>()
  expect(body.repo).toBe("athanbonis/got6")
  expect(body.body).toContain("v1.2.3")
  expect(body.body).toContain("test-os")
  expect(`${body.title}${body.body}`).not.toMatch(/jane/)
  expect(calls).toHaveLength(0)
})

test("file sends the redacted report through gh and returns the issue", async () => {
  const server = await start([ok("Logged in"), ok(URL)])
  const response = await post(server, "/api/bug-report/file", { what: "Broke", expected: "" })
  expect(response.json()).toEqual({ url: URL, repo: "athanbonis/got6" })
  expect(bodies[0]).not.toMatch(/jane/)
  expect(calls[1]?.slice(0, 4)).toEqual(["issue", "create", "--repo", "athanbonis/got6"])
})

test("an empty or malformed report is refused", async () => {
  const server = await start([])
  expect((await post(server, "/api/bug-report/file", { what: "  ", expected: "" })).statusCode).toBe(400)
  expect((await post(server, "/api/bug-report/file", { what: 5 })).statusCode).toBe(400)
  expect(calls).toHaveLength(0)
})

test("the lead's own calls cannot file", async () => {
  const server = await start([ok(""), ok(URL)])
  const response = await post(server, "/api/bug-report/file", { what: "x", expected: "" }, { [LEAD_HEADER]: "1" })
  expect(response.statusCode).toBe(403)
  expect(calls).toHaveLength(0)
})

test("no gh or not signed in gives a clear error", async () => {
  const server = await start([{ code: 1, stdout: "", stderr: "", missing: true }])
  const response = await post(server, "/api/bug-report/file", { what: "x", expected: "" })
  expect(response.statusCode).toBe(409)
  expect(response.json()).toMatchObject({ error: "no_gh" })
})

test("the third filing in the window is refused", async () => {
  const server = await start([ok(""), ok(URL), ok(""), ok(URL)])
  await post(server, "/api/bug-report/file", { what: "x", expected: "" })
  await post(server, "/api/bug-report/file", { what: "x", expected: "" })
  const third = await post(server, "/api/bug-report/file", { what: "x", expected: "" })
  expect(third.statusCode).toBe(429)
  expect(calls).toHaveLength(4)
})
