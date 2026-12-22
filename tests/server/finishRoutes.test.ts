import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { dropFinished, registerFinishRoutes, type FinishDeps } from "../../src/server/spaces/finishRoutes.js"
import type { SpacePlan } from "../../src/shared/leadPlan.js"
import type { SpaceFinish } from "../../src/shared/types.js"

const PR = "https://github.com/acme/widgets/pull/1"
const EMPTY: EngineSnapshot = { spaces: [{ id: "w1", label: "garden" }, { id: "w2", label: "shop" }], agents: [] }
const STAFFED = { ...EMPTY, agents: [{ paneId: "p1", workspaceId: "w1" }] } as unknown as EngineSnapshot
const PLAN: SpacePlan = { items: [{ text: "Start", state: "open", at: "2026-12-22T09:00:00.000Z" }], updatedAt: "2026-12-22T09:00:00.000Z" }

let app: FastifyInstance
let saved: Map<string, SpaceFinish | null>
let snapshot: EngineSnapshot
let plans: Record<string, SpacePlan>
let followUps: string[]
let failSave: boolean
let deps: FinishDeps

beforeEach(async () => {
  saved = new Map()
  snapshot = EMPTY
  plans = {}
  followUps = []
  failSave = false
  deps = {
    spaceHomes: {
      finish: (space) => saved.get(space.id) ?? null,
      setFinish: async (space, finish) => {
        if (failSave) throw new Error("disk")
        saved.set(space.id, finish)
      },
    },
    plans: () => plans,
    followUpSpaces: () => followUps,
  }
  app = Fastify()
  registerFinishRoutes(app, { ...deps, withFreshSnapshot: (_reply, change) => change(snapshot) })
  await app.ready()
})
afterEach(async () => {
  await app.close()
})

const put = async (payload: object, id = "w1"): Promise<number> => (await app.inject({ method: "PUT", url: `/api/spaces/${id}/finish`, payload })).statusCode

test("Finished and Keep are saved with the PRs the page showed", async () => {
  expect(await put({ said: "finished", seen: [PR] })).toBe(204)
  expect(saved.get("w1")).toEqual({ said: "finished", seen: [PR] })
  expect(await put({ said: "keep", seen: [PR, PR] })).toBe(204)
  expect(saved.get("w1")).toEqual({ said: "keep", seen: [PR] })
})

test("refuses bad values and unknown spaces, and reports a failed save", async () => {
  for (const body of [{}, { said: "done", seen: [] }, { said: "keep" }, { said: "keep", seen: ["javascript:x"] }, { said: "keep", seen: [1] }]) expect(await put(body)).toBe(400)
  expect(await put({ said: "keep", seen: [] }, "nope")).toBe(404)
  failSave = true
  expect(await put({ said: "keep", seen: [] })).toBe(500)
  expect(saved.size).toBe(0)
})

test("Finished is refused when an agent, a plan or a follow-up came meanwhile", async () => {
  snapshot = STAFFED
  expect(await put({ said: "finished", seen: [] })).toBe(409)
  snapshot = EMPTY
  plans = { w1: PLAN }
  expect(await put({ said: "finished", seen: [] })).toBe(409)
  plans = {}
  followUps = ["w1"]
  expect(await put({ said: "finished", seen: [] })).toBe(409)
  expect(await put({ said: "finished", seen: [] }, "w2")).toBe(204)
  expect(saved.has("w1")).toBe(false)
})

test("new work takes Finished off for good; Keep and quiet projects stay as they are", async () => {
  const finished: SpaceFinish = { said: "finished", seen: [PR] }
  saved.set("w1", finished).set("w2", finished)
  await dropFinished(EMPTY, deps)
  expect(saved.get("w1")).toEqual(finished)
  await dropFinished(STAFFED, deps)
  expect(saved.get("w1")).toBeNull()
  expect(saved.get("w2")).toEqual(finished)
  saved.set("w1", { said: "keep", seen: [PR] })
  await dropFinished(STAFFED, deps)
  expect(saved.get("w1")).toEqual({ said: "keep", seen: [PR] })
})
