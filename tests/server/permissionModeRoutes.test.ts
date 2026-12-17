import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { registerPermissionModeRoutes } from "../../src/server/permissions/permissionModeRoutes.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"

const SNAPSHOT: EngineSnapshot = { spaces: [{ id: "w1", label: "alpha" }], agents: [] }

let dir: string
let homes: SpaceHomes
let app: FastifyInstance
let applied: (string | null)[]

async function build(): Promise<void> {
  app = Fastify()
  registerPermissionModeRoutes(app, {
    poller: { current: () => SNAPSHOT },
    withFreshSnapshot: (_reply, change) => change(SNAPSHOT),
    spaceHomes: homes,
    engine: { applyModes: (id) => void applied.push(id) },
  })
  await app.ready()
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-mode-routes-"))
  homes = await openSpaceHomes(dir)
  applied = []
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const get = (id = "w1") => app.inject({ method: "GET", url: `/api/spaces/${id}/permission-mode` })
const put = (payload: unknown, id = "w1") => app.inject({ method: "PUT", url: `/api/spaces/${id}/permission-mode`, payload: payload as object })

test("auto until set; a known mode is saved, anything else refused", async () => {
  await build()
  expect((await get()).json()).toEqual({ mode: "auto" })
  expect((await put({ mode: "ask" })).statusCode).toBe(204)
  expect((await get()).json()).toEqual({ mode: "ask" })
  expect(homes.permissionMode({ id: "w1", label: "alpha" })).toBe("ask")
  // Running agents in the space are told once the mode is saved; a refused change tells no one.
  expect(applied).toEqual(["w1"])
  expect((await put({ mode: "bypassPermissions" })).json()).toEqual({ error: "bad_mode" })
  expect((await put({ mode: "auto" }, "w9")).statusCode).toBe(404)
  expect((await get("w9")).statusCode).toBe(404)
  expect(applied).toEqual(["w1"])
})

