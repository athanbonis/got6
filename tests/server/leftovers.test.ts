import { readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import Fastify from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { GRACE_MS, IDLE_LIMIT_MS } from "../../src/server/processes/leftoverState.js"
import { registerLeftoverRoutes } from "../../src/server/processes/leftoverRoutes.js"
import { createLeftovers, LEFTOVERS_FILE, type Leftovers } from "../../src/server/processes/leftovers.js"
import type { PortInfo, ProcInfo } from "../../src/server/processes/processList.js"
import { makeTempDir } from "./tempDir.js"

const T0 = 1_700_000_000_000
const proc = (pid: number, ppid: number, secs: number, name: string, command = name): ProcInfo => ({ pid, ppid, startMs: T0 + secs * 1000, name, command })

let dir: string
let clock: number
let list: ProcInfo[]
let ports: PortInfo[]
let runs: { paneId: string; pid: number }[]
let status: string
// undefined: the one agent "Ann" with the current status.
let agentList: { paneId: string; name: string; status: string; cwd: string }[] | null | undefined
let killed: number[][]
let leftovers: Leftovers

const build = (): Leftovers =>
  createLeftovers({
    dir,
    tools: { processes: async () => list, ports: async () => ports },
    runs: () => runs,
    agents: () => (agentList === undefined ? [{ paneId: "p1", name: "Ann", status, cwd: "/work" }] : agentList),
    kill: async (tree) => void killed.push(tree.map((p) => p.pid)),
    now: () => clock,
  })

beforeEach(async () => {
  dir = await makeTempDir("got6-left-")
  clock = T0 + 3_600_000
  list = [proc(1, 0, 0, "claude.exe"), proc(2, 1, 600, "npm.cmd", "npm run dev"), proc(3, 2, 601, "node.exe", "node vite.js")]
  ports = [{ pid: 3, port: 5173 }]
  runs = [{ paneId: "p1", pid: 1 }]
  status = "working"
  agentList = undefined
  killed = []
  leftovers = build()
  await leftovers.open()
})
afterEach(() => rm(dir, { recursive: true, force: true }))

test("a check stores each leftover with its details and lists the root", async () => {
  await leftovers.check()
  const stored = JSON.parse(await readFile(path.join(dir, LEFTOVERS_FILE), "utf8"))
  expect(stored.processes.map((p: { pid: number }) => p.pid)).toEqual([2, 3])
  expect(stored.processes[1]).toMatchObject({ command: "node vite.js", ports: [5173], folder: "/work", agentId: "p1", startMs: list[2].startMs })
  expect(leftovers.running().map((item) => item.pid)).toEqual([2])
})

test("an idle agent: notice first, then the whole tree is stopped after the grace", async () => {
  status = "idle"
  await leftovers.check()
  clock += IDLE_LIMIT_MS
  await leftovers.check()
  expect(leftovers.running()[0].notice).toBe("Stopping dev in 60 s")
  expect(killed).toEqual([])
  clock += GRACE_MS
  await leftovers.check()
  expect(killed).toEqual([[3, 2]])
  expect(leftovers.running()).toEqual([])
})

test("an ended agent's leftovers are stopped, found again by their saved record", async () => {
  await leftovers.check()
  runs = []
  agentList = []
  list = list.slice(1)
  await leftovers.check()
  clock += GRACE_MS
  await leftovers.check()
  expect(killed).toEqual([[3, 2]])
})

test("Stop does not hit a process whose pid was reused", async () => {
  await leftovers.check()
  list = list.map((p) => (p.pid === 2 ? { ...p, startMs: p.startMs + 60_000 } : p))
  expect(await leftovers.stop({ pid: 2, startMs: T0 + 600_000 })).toBe(false)
  expect(killed).toEqual([])
  expect(leftovers.running().map((item) => item.pid)).toEqual([3])
})

test("Keep marks it and it is not announced after 30 idle minutes", async () => {
  await leftovers.check()
  expect(await leftovers.keep({ pid: 2, startMs: T0 + 600_000 })).toBe(true)
  status = "idle"
  await leftovers.check()
  clock += 2 * IDLE_LIMIT_MS
  await leftovers.check()
  expect(leftovers.running()[0]).toMatchObject({ kept: true, notice: null })
})

test("on start, alive records with the same pid and start are orphans; nothing is stopped", async () => {
  await leftovers.check()
  list = [list[1], list[2], proc(7, 0, 1, "other")]
  const next = build()
  await next.open()
  expect(next.orphans().map((item) => item.pid)).toEqual([2, 3])
  expect(next.running()).toEqual([])
  expect(killed).toEqual([])
  runs = []
  await next.check()
  clock += 10 * IDLE_LIMIT_MS
  await next.check()
  expect(killed).toEqual([])
})

test("an orphan whose id was reused is not alive on start", async () => {
  await leftovers.check()
  list = [{ ...list[1], startMs: list[1].startMs + 5000 }]
  const next = build()
  await next.open()
  expect(next.orphans()).toEqual([])
})

test("stopping orphans stops only the ones named and still the same process", async () => {
  await leftovers.check()
  const next = build()
  await next.open()
  list = list.filter((p) => p.pid !== 3)
  expect(await next.stopOrphans([{ pid: 3, startMs: T0 + 601_000 }, { pid: 2, startMs: T0 + 600_000 }, { pid: 9, startMs: 1 }])).toBe(1)
  expect(killed).toEqual([[2]])
  await next.leaveOrphans([{ pid: 3, startMs: T0 + 601_000 }])
  expect(next.orphans()).toEqual([])
})

test("stop all: only tracked, still-the-same processes; untracked and reused ids are skipped", async () => {
  await leftovers.check()
  list = [...list, proc(50, 1, 700, "node.exe", "node other.js")]
  const stranger = { pid: 50, startMs: T0 + 700_000 }
  const reused = { pid: 3, startMs: T0 + 601_000 + 5000 }
  expect(await leftovers.stopTracked([stranger, reused])).toBe(0)
  expect(killed).toEqual([])
  expect(await leftovers.stopTracked([{ pid: 2, startMs: T0 + 600_000 }])).toBe(1)
  expect(killed).toEqual([[3, 2]])
})

test("stop all route: refuses a bad body and skips untracked processes", async () => {
  await leftovers.check()
  const app = await routes(agent("Ann"))
  expect((await app.inject({ method: "POST", url: "/api/leftovers/stop-all", payload: { processes: "x" } })).statusCode).toBe(400)
  list = [...list, proc(50, 1, 700, "node.exe", "node other.js")]
  const out = await app.inject({ method: "POST", url: "/api/leftovers/stop-all", payload: { processes: [{ pid: 50, startMs: T0 + 700_000 }, { pid: 2, startMs: T0 + 600_000 }] } })
  expect(out.json()).toEqual({ stopped: 1 })
  expect(killed).toEqual([[3, 2]])
})

test("a damaged file is ignored", async () => {
  await writeFile(path.join(dir, LEFTOVERS_FILE), "{nope")
  const next = build()
  await next.open()
  expect(next.orphans()).toEqual([])
})

async function routes(snapshot: EngineSnapshot | null) {
  const app = Fastify()
  registerLeftoverRoutes(app, {
    leftovers,
    withFreshSnapshot: async (reply, change) => (snapshot === null ? reply.code(502).send({ error: "engine_failed" }) : change(snapshot)),
  })
  return app
}
const agent = (name: string): EngineSnapshot => ({ spaces: [], agents: [{ paneId: "p1", tabId: "t", workspaceId: "w", name, agentType: "claude", status: "idle", sessionId: null, cwd: "/work" }] })

test("routes: Keep needs the same agent on the fresh snapshot; Stop rechecks the process", async () => {
  await leftovers.check()
  const body = { pid: 2, startMs: T0 + 600_000 }
  const other = await routes(agent("Bo"))
  expect((await other.inject({ method: "POST", url: "/api/leftovers/keep", payload: body })).statusCode).toBe(409)
  const same = await routes(agent("Ann"))
  expect((await same.inject({ method: "POST", url: "/api/leftovers/keep", payload: body })).json()).toEqual({ ok: true })
  expect((await same.inject({ method: "POST", url: "/api/leftovers/stop", payload: body })).json()).toEqual({ ok: true })
  expect(killed).toEqual([[3, 2]])
  expect((await same.inject({ method: "POST", url: "/api/leftovers/stop", payload: { pid: 1, startMs: T0 } })).statusCode).toBe(404)
  expect(killed).toEqual([[3, 2]])
  expect((await same.inject({ method: "POST", url: "/api/leftovers/stop", payload: { pid: "x" } })).statusCode).toBe(400)
  expect((await same.inject({ method: "GET", url: "/api/leftovers" })).json()).toEqual({ running: [], orphans: [] })
})

test("an engine that exited counts as idle, not ended: stopped only after 30 idle minutes, and Keep still holds", async () => {
  await leftovers.check()
  runs = []
  list = list.slice(1)
  await leftovers.check()
  expect(leftovers.running()[0]).toMatchObject({ notice: null, keepable: true })
  clock += IDLE_LIMIT_MS
  await leftovers.check()
  expect(leftovers.running()[0].notice).toBe("Stopping dev in 60 s")
  expect(await leftovers.keep({ pid: 2, startMs: T0 + 600_000 })).toBe(true)
  clock += GRACE_MS
  await leftovers.check()
  expect(killed).toEqual([])
})

test("nothing is decided while the agent list is not known", async () => {
  await leftovers.check()
  agentList = null
  clock += 10 * IDLE_LIMIT_MS
  await leftovers.check()
  await leftovers.check()
  expect(leftovers.running()[0].notice).toBeNull()
  expect(killed).toEqual([])
})
