import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { ApplyResult } from "../../src/server/engine/placeRoutes.js"
import { registerPresetRoutes } from "../../src/server/presets/presetRoutes.js"
import { openPresetStore, type PresetStore } from "../../src/server/presets/presetStore.js"
import type { PlacePick } from "../../src/shared/place.js"
import { NO_PICK, type BuiltInId, type PresetPick } from "../../src/shared/presets.js"
import type { Role } from "../../src/shared/roleModels.js"
import { tempDir } from "./tempDir.js"

type Agent = EngineSnapshot["agents"][number]
const agent = (paneId: string, workspaceId: string, name: string, status: Agent["status"] = "idle"): Agent => ({ paneId, tabId: `${paneId}:t`, workspaceId, name, agentType: "alpha", status, sessionId: null, cwd: "/work" })
const pick = (model: string | null, effort: string | null = null): PresetPick & PlacePick => ({ kind: "alpha", provider: null, model, effort })
const roles = (lead: PresetPick, rest: PresetPick): Record<Role, PresetPick> => ({ lead, builder: rest, reviewer: rest, quiet: rest })
const BUILT: Record<BuiltInId, Record<Role, PresetPick>> = { thrifty: roles(pick("small"), pick("small")), standard: roles(pick("mid"), pick("mid")), deep: roles(pick("big", "high"), pick("big")) }

let dir: string
let store: PresetStore
let app: FastifyInstance
let snapshot: EngineSnapshot
let where: Map<string, PlacePick>
let moves: { paneId: string; name: string; pick: PlacePick }[]
let waiting: Map<string, PlacePick>

async function build(): Promise<void> {
  app = Fastify()
  registerPresetRoutes(app, {
    store,
    poller: { current: () => snapshot },
    withFreshSnapshot: (_reply, change) => change(snapshot),
    places: {
      current: (one) => where.get(one.paneId) ?? { kind: "alpha", provider: null, model: null, effort: null },
      queued: (paneId) => waiting.get(paneId),
      moveIdle: async (_fresh, paneId, name, to): Promise<ApplyResult> => {
        moves.push({ paneId, name, pick: to })
        if (name === "stuck") return { ok: false, status: 409, error: "not_ready" }
        // As the place switch does: where it is already drops a waiting switch.
        if (JSON.stringify(where.get(paneId)) === JSON.stringify(to)) return (waiting.delete(paneId), { ok: true, done: "none" })
        const busy = snapshot.agents.find((one) => one.paneId === paneId)?.status === "working"
        if (busy) waiting.set(paneId, to)
        else where.set(paneId, to)
        return { ok: true, done: busy ? "queued" : "same" }
      },
    },
    roleOf: (one) => (one.name.startsWith("rev") ? "reviewer" : "builder"),
    isLead: (one) => one.name === "lead",
    has: () => true,
    deskId: () => "desk",
  })
  await app.ready()
}

beforeEach(async () => {
  dir = await tempDir("got6-presets-")
  await writeFile(path.join(dir, "presets.json"), "{}")
  store = await openPresetStore(dir, { spaces: () => [], lead: () => NO_PICK }, () => BUILT)
  snapshot = { spaces: [{ id: "desk", label: "Desk" }, { id: "w1", label: "alpha" }, { id: "w2", label: "beta" }], agents: [agent("d:1", "desk", "lead"), agent("w1:1", "w1", "ada"), agent("w1:2", "w1", "rev-1", "working"), agent("w2:1", "w2", "stuck")] }
  where = new Map(snapshot.agents.map((one) => [one.paneId, pick("mid")]))
  moves = []
  waiting = new Map()
  await build()
})
afterEach(async () => {
  await app.close()
})

const send = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown, lead = false) => app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }), ...(lead ? { headers: { "x-got6-lead": "1" } } : {}) })

test("store: no file migrates once, writes presets.json, and keeps the old choices as project presets", async () => {
  const fresh = await tempDir("got6-presets-mig-")
  const opened = await openPresetStore(fresh, { spaces: () => [{ id: "w1", label: "Harbor", roles: { builder: { model: "m-1" } } }], lead: () => pick("m-9") }, () => BUILT)
  expect(opened.state().active).toBe("my-setup")
  expect(opened.presetFor("w1").name).toBe("Harbor")
  expect(opened.presetFor("w1").roles.builder.model).toBe("m-1")
  expect(opened.presetFor(null).roles.lead).toEqual(pick("m-9"))
  const written = JSON.parse(await readFile(path.join(fresh, "presets.json"), "utf8"))
  expect(written.projects).toEqual({ w1: "harbor" })
  // Opened again: read, not migrated a second time.
  const again = await openPresetStore(fresh, { spaces: () => { throw new Error("migrated twice") }, lead: () => NO_PICK }, () => BUILT)
  expect(again.state()).toEqual(opened.state())
})

test("store: an unreadable file gives the built-ins and no migration", async () => {
  const fresh = await tempDir("got6-presets-bad-")
  await writeFile(path.join(fresh, "presets.json"), "{not json")
  const opened = await openPresetStore(fresh, { spaces: () => { throw new Error("no") }, lead: () => NO_PICK }, () => BUILT)
  expect(opened.state()).toEqual({ active: "standard", saved: [], projects: {} })
  expect(opened.all().map((one) => one.id)).toEqual(["thrifty", "standard", "deep"])
})

test("the list says which running agents are on their own pick", async () => {
  where.set("w1:1", pick("big"))
  const body = (await send("GET", "/api/presets")).json()
  expect(body.active).toBe("standard")
  expect(body.presets.map((one: { id: string }) => one.id)).toEqual(["thrifty", "standard", "deep"])
  expect(body.ownPicks).toEqual([{ paneId: "w1:1", name: "ada", workspaceId: "w1" }])
  const one = (await send("GET", "/api/agents/w1:1/preset")).json()
  expect(one).toEqual({ preset: { id: "standard", name: "Standard" }, role: "builder", target: pick("mid"), own: true })
  expect((await send("GET", "/api/agents/nope/preset")).statusCode).toBe(404)
  // Set to move back after its turn: no longer its own pick.
  waiting.set("w1:1", pick("mid"))
  expect((await send("GET", "/api/presets")).json().ownPicks).toEqual([])
  expect((await send("GET", "/api/agents/w1:1/preset")).json().own).toBe(false)
})

test("a switch moves each agent once: idle now, mid-turn when its turn ends, a stuck one stays", async () => {
  const res = await send("PUT", "/api/presets/active", { id: "deep" })
  expect(res.json()).toEqual({ moved: { now: 2, queued: 1, kept: ["stuck"] } })
  expect(store.state().active).toBe("deep")
  expect(moves.map((one) => [one.name, one.pick.model])).toEqual([["lead", "big"], ["ada", "big"], ["rev-1", "big"], ["stuck", "big"]])
  // Already on it: nothing is sent twice.
  moves = []
  expect((await send("PUT", "/api/presets/active", { id: "deep" })).json()).toEqual({ moved: { now: 0, queued: 0, kept: ["stuck"] } })
  expect(moves.map((one) => one.name)).toEqual(["stuck"])
})

test("a switch resets an agent's own pick, and leaves projects with their own preset alone", async () => {
  await send("PUT", "/api/spaces/w2/preset", { id: "standard" })
  moves = []
  where.set("w1:1", pick("other", "low"))
  await send("PUT", "/api/presets/active", { id: "thrifty" })
  expect(moves.map((one) => one.name)).toEqual(["lead", "ada", "rev-1"])
  expect(where.get("w1:1")).toEqual(pick("small"))
})

test("a project's own preset moves only that project's agents, never the lead; the desk has none", async () => {
  snapshot.agents.push(agent("w1:9", "w1", "lead"))
  const res = await send("PUT", "/api/spaces/w1/preset", { id: "deep" })
  expect(res.json().moved.now).toBe(1)
  expect(moves.map((one) => one.name)).toEqual(["ada", "rev-1"])
  expect(store.state().projects).toEqual({ w1: "deep" })
  moves = []
  await send("PUT", "/api/spaces/w1/preset", { id: null })
  expect(store.state().projects).toEqual({})
  // rev-1's move to deep was still waiting for its turn: dropped, as it is on mid already.
  expect(moves.map((one) => [one.name, one.pick.model])).toEqual([["ada", "mid"], ["rev-1", "mid"]])
  expect(waiting.size).toBe(0)
  expect((await send("PUT", "/api/spaces/desk/preset", { id: "deep" })).statusCode).toBe(404)
  expect((await send("PUT", "/api/spaces/w9/preset", { id: "deep" })).statusCode).toBe(404)
  expect((await send("PUT", "/api/spaces/w1/preset", { id: "nope" })).statusCode).toBe(400)
})

test("new, edit, remove: an edit in use moves its agents; a used own preset can't go; a built-in resets", async () => {
  const made = await send("POST", "/api/presets", { name: "Night shift", from: "deep" })
  expect(made.statusCode).toBe(201)
  expect(made.json()).toEqual({ id: "night-shift" })
  expect(store.all().find((one) => one.id === "night-shift")?.roles.builder).toEqual(pick("big"))
  // Not in use: saved, nobody moves.
  expect((await send("PUT", "/api/presets/night-shift", { name: "Nights", roles: roles(pick("big"), pick("small")) })).json()).toEqual({ moved: { now: 0, queued: 0, kept: [] } })
  expect(store.all().find((one) => one.id === "night-shift")?.name).toBe("Nights")
  await send("PUT", "/api/presets/active", { id: "night-shift" })
  expect((await send("DELETE", "/api/presets/night-shift")).json()).toEqual({ error: "in_use" })
  // A built-in keeps its name; edited while in use, its agents move.
  await send("PUT", "/api/presets/active", { id: "standard" })
  moves = []
  expect((await send("PUT", "/api/presets/standard", { name: "Mine", roles: roles(pick("mid"), pick("tiny")) })).json().moved.now).toBe(1)
  expect(store.all().find((one) => one.id === "standard")?.name).toBe("Standard")
  expect(moves.map((one) => one.name)).toEqual(["ada", "rev-1", "stuck"])
  expect((await send("DELETE", "/api/presets/standard")).statusCode).toBe(200)
  expect(store.all().find((one) => one.id === "standard")?.roles.builder).toEqual(pick("mid"))
  expect((await send("DELETE", "/api/presets/night-shift")).statusCode).toBe(200)
  expect(store.all().map((one) => one.id)).toEqual(["thrifty", "standard", "deep"])
  expect((await send("POST", "/api/presets", { name: "" })).statusCode).toBe(400)
  expect((await send("PUT", "/api/presets/nope", { name: "X" })).statusCode).toBe(404)
})

test("the lead can't change presets", async () => {
  expect((await send("PUT", "/api/presets/active", { id: "deep" }, true)).statusCode).toBe(403)
  expect((await send("POST", "/api/presets", { name: "X" }, true)).statusCode).toBe(403)
  expect((await send("PUT", "/api/presets/deep", { name: "X" }, true)).statusCode).toBe(403)
  expect((await send("DELETE", "/api/presets/deep", undefined, true)).statusCode).toBe(403)
  expect((await send("PUT", "/api/spaces/w1/preset", { id: "deep" }, true)).statusCode).toBe(403)
  expect(store.state().active).toBe("standard")
  expect(moves).toEqual([])
})

test("a preset's research setting: saved, moves nobody, reset restores the default", async () => {
  const research = { mode: "on", budget: { usd: 5, minutes: 10, model: "haiku" } }
  expect((await send("PUT", "/api/presets/standard", { research })).statusCode).toBe(200)
  expect(store.state().saved.find((one) => one.id === "standard")?.research).toEqual(research)
  expect(moves).toEqual([])
  // Kept across a reopen.
  const reopened = await openPresetStore(dir, { spaces: () => [], lead: () => NO_PICK }, () => BUILT)
  expect(reopened.state().saved.find((one) => one.id === "standard")?.research).toEqual(research)
  expect((await send("DELETE", "/api/presets/standard")).statusCode).toBe(200)
  expect(store.state().saved).toEqual([])
})

test("a preset's research setting: Thrifty takes no suggest, a bad cap is refused", async () => {
  const budget = { usd: 1, minutes: 10, model: "haiku" }
  expect((await send("PUT", "/api/presets/thrifty", { research: { mode: "suggest", budget } })).statusCode).toBe(400)
  expect((await send("PUT", "/api/presets/standard", { research: { mode: "on", budget: { ...budget, minutes: 0 } } })).statusCode).toBe(400)
  expect(store.state().saved).toEqual([])
  expect((await send("PUT", "/api/presets/thrifty", { research: { mode: "on", budget } })).statusCode).toBe(200)
})
