import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import type { ChangelogReader } from "../../src/server/updates/changelogRoutes.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { sessionHeaders } from "./session.js"

const KEY = "session-key-123"

let dir: string
let app: FastifyInstance | null = null

async function start(changelog: ChangelogReader): Promise<FastifyInstance> {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-changelog-"))
  const store = await openStore(dir)
  const engine = fakeEngine(sampleSnapshot())
  const poller = createPoller(engine, store)
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile: await openProfile(dir), sessionKey: KEY, hookToken: "hook", webRoot: null, changelog })
  return app
}

beforeEach(() => {
  app = null
})

afterEach(async () => {
  await app?.close()
  await rm(dir, { recursive: true, force: true })
})

test("returns the parsed sections", async () => {
  const server = await start(async () => "## Unreleased\n\n### New\n- A line.\n")
  const response = await server.inject({ method: "GET", url: "/api/changelog", headers: sessionHeaders(KEY) })
  expect(response.statusCode).toBe(200)
  expect(response.json()).toEqual({ sections: [{ title: "Unreleased", date: null, groups: [{ title: "New", lines: ["A line."] }] }] })
})

test("a missing or failing file gives no sections", async () => {
  const missing = await start(async () => null)
  const first = await missing.inject({ method: "GET", url: "/api/changelog", headers: sessionHeaders(KEY) })
  expect(first.json()).toEqual({ sections: [] })
  await missing.close()
  await rm(dir, { recursive: true, force: true })
  const failing = await start(async () => {
    throw new Error("boom")
  })
  const second = await failing.inject({ method: "GET", url: "/api/changelog", headers: sessionHeaders(KEY) })
  expect(second.json()).toEqual({ sections: [] })
})
