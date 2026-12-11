import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"

// The compact hook posts the way src/hook/compact-hook.mjs does: the hook token only, no Origin, no app header, no
// cookie. Through the whole app (session gate included) it must reach its route, which checks the token itself.

let dir: string
let app: FastifyInstance | null = null
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-compact-gate-"))
})
afterEach(async () => {
  await app?.close()
  app = null
  await rm(dir, { recursive: true, force: true })
})

async function wired(): Promise<FastifyInstance> {
  const engine = fakeEngine(sampleSnapshot())
  const store = await openStore(dir)
  const poller = createPoller(engine, store)
  const spaceHomes = await openSpaceHomes(dir)
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes, profile, sessionKey: "session-key-123", hookToken: "hook-token-456", webRoot: null })
  await poller.tick()
  return app
}

const hookPost = (token: string) => ({
  method: "POST" as const,
  url: "/api/hook/compact",
  headers: { host: "127.0.0.1:4517", "content-type": "application/json", "x-hook-token": token },
  payload: { event: "precompact", paneId: "w1:p1", sessionId: "s-1", trigger: "auto" },
})

test("the compact hook gets past the session gate with its hook token", async () => {
  const server = await wired()
  const response = await server.inject(hookPost("hook-token-456"))
  expect(response.statusCode).not.toBe(403)
  expect([200, 204]).toContain(response.statusCode)
})

test("without the right hook token the compact route still refuses", async () => {
  const server = await wired()
  expect((await server.inject(hookPost("wrong-token"))).statusCode).toBe(403)
})
