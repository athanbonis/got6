import { rm } from "node:fs/promises"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { registerStartInMainRoutes } from "../../src/server/spaces/startInMainRoutes.js"
import { NOT_READY_NOTE, startInMainNote } from "../../src/shared/startInMain.js"
import { makeTempDir } from "./tempDir.js"

const SNAPSHOT: EngineSnapshot = { spaces: [{ id: "w1", label: "alpha" }], agents: [] }

let dir: string
let homes: SpaceHomes
let app: FastifyInstance
let ready: boolean

beforeEach(async () => {
  dir = await makeTempDir("got6-main-routes-")
  homes = await openSpaceHomes(dir)
  ready = false
  app = Fastify()
  registerStartInMainRoutes(app, { poller: { current: () => SNAPSHOT }, withFreshSnapshot: (_reply, change) => change(SNAPSHOT), spaceHomes: homes, ready: async () => ready })
  await app.ready()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const get = (id = "w1") => app.inject({ method: "GET", url: `/api/spaces/${id}/start-in-main` })
const put = (payload: unknown, id = "w1") => app.inject({ method: "PUT", url: `/api/spaces/${id}/start-in-main`, payload: payload as object })

test("off until set; saved even before the hooks are in place, and the view says whether they are", async () => {
  expect((await get()).json()).toEqual({ on: false, ready: false })
  expect(homes.anyStartInMain()).toBe(false)
  expect((await put({ on: true })).statusCode).toBe(204)
  expect((await get()).json()).toEqual({ on: true, ready: false })
  expect(homes.anyStartInMain()).toBe(true)
  ready = true
  expect((await get()).json()).toEqual({ on: true, ready: true })
  expect((await put({ on: "yes" })).json()).toEqual({ error: "bad_value" })
  expect((await put({ on: true }, "w9")).statusCode).toBe(404)
  expect((await get("w9")).statusCode).toBe(404)
})

test("the note shows only with the switch on and no agent kind ready", () => {
  expect(startInMainNote({ on: true, ready: false })).toBe(NOT_READY_NOTE)
  expect(startInMainNote({ on: false, ready: false })).toBeNull()
  expect(startInMainNote({ on: true, ready: true })).toBeNull()
})
