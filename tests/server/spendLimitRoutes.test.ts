import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { registerSpendLimitRoutes } from "../../src/server/usage/spendLimitRoutes.js"

const SNAPSHOT: EngineSnapshot = { spaces: [{ id: "w1", label: "Garden" }], agents: [] }

let app: FastifyInstance
let saved: Map<string, number | null>
let failSave: boolean

beforeEach(async () => {
  saved = new Map()
  failSave = false
  app = Fastify()
  registerSpendLimitRoutes(app, {
    poller: { current: () => SNAPSHOT },
    withFreshSnapshot: (_reply, change) => change(SNAPSHOT),
    spaceHomes: {
      spendLimit: (space) => saved.get(space.id) ?? null,
      setSpendLimit: async (space, tokens) => {
        if (failSave) throw new Error("disk")
        saved.set(space.id, tokens)
      },
    },
    globalTokens: () => 5_000_000,
  })
  await app.ready()
})
afterEach(async () => {
  await app.close()
})

test("reads the override and the global value", async () => {
  const res = await app.inject({ method: "GET", url: "/api/spaces/w1/spend-limit" })
  expect(res.json()).toEqual({ tokens: null, global: 5_000_000 })
})

test("sets and clears the override", async () => {
  expect((await app.inject({ method: "PUT", url: "/api/spaces/w1/spend-limit", payload: { tokens: 200_000 } })).statusCode).toBe(204)
  expect(saved.get("w1")).toBe(200_000)
  expect((await app.inject({ method: "PUT", url: "/api/spaces/w1/spend-limit", payload: { tokens: null } })).statusCode).toBe(204)
  expect(saved.get("w1")).toBeNull()
})

test("refuses bad values, unknown spaces and reports a failed save", async () => {
  for (const tokens of [0, -5, 1.5, "100", 2_000_000_000, undefined]) {
    expect((await app.inject({ method: "PUT", url: "/api/spaces/w1/spend-limit", payload: { tokens } })).statusCode).toBe(400)
  }
  expect((await app.inject({ method: "GET", url: "/api/spaces/nope/spend-limit" })).statusCode).toBe(404)
  expect((await app.inject({ method: "PUT", url: "/api/spaces/nope/spend-limit", payload: { tokens: 10 } })).statusCode).toBe(404)
  failSave = true
  expect((await app.inject({ method: "PUT", url: "/api/spaces/w1/spend-limit", payload: { tokens: 10 } })).statusCode).toBe(500)
  expect(saved.has("w1")).toBe(false)
})
