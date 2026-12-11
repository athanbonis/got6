import { rm } from "node:fs/promises"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import type { SendPrompt } from "../../src/server/engine/sendPath.js"
import type { ShellProcess, SpawnShell } from "../../src/server/shell/shellCommand.js"
import { registerShellRoutes } from "../../src/server/shell/shellRoutes.js"
import { openShellRuns, type ShellRuns } from "../../src/server/shell/shellRuns.js"
import type { Message } from "../../src/shared/types.js"
import { makeTempDir } from "./tempDir.js"

type Agent = EngineSnapshot["agents"][number]
const ADA: Agent = { paneId: "p1", tabId: "t1", workspaceId: "w1", name: "ada", agentType: "claude", status: "idle", sessionId: null, cwd: "/ada" }
const BOB: Agent = { ...ADA, paneId: "p2", tabId: "t2", workspaceId: "w2", name: "bob", cwd: "/bob" }

let dir: string
let app: FastifyInstance
let runs: ShellRuns
let snapshot: EngineSnapshot
let exits: ((code: number | null, error: string | null) => void)[]
let outputs: ((chunk: string) => void)[]
let started: { command: string; cwd: string }[]
let sent: { paneId: string; text: string }[]
let busy: boolean
let accept: boolean

const spawn: SpawnShell = (_launch, command, cwd) => {
  started.push({ command, cwd })
  const process: ShellProcess = {
    onOutput: (listener) => void outputs.push(listener),
    onExit: (listener) => void exits.push(listener),
    kill: () => exits.at(-1)?.(null, null),
    killNow: () => undefined,
  }
  return process
}

const sendPrompt: SendPrompt = async (agent, text, _replyTo, onAccepted) => {
  if (!accept) return { ok: false, status: 409, error: "agent_blocked" }
  onAccepted?.()
  sent.push({ paneId: agent.paneId, text })
  const message: Message = { kind: "prompt", id: `m${sent.length}`, workspaceId: agent.workspaceId, paneId: agent.paneId, agentName: agent.name, agentType: agent.agentType, at: "2026-11-28T10:00:00.000Z", text, queued: false }
  return { ok: true, message }
}

beforeEach(async () => {
  dir = await makeTempDir("got6-shellroutes-")
  exits = []
  outputs = []
  started = []
  sent = []
  busy = false
  accept = true
  snapshot = { spaces: [{ id: "w1", label: "alpha" }, { id: "w2", label: "beta" }], agents: [ADA, BOB] }
  runs = await openShellRuns({ dir, spawn, launch: () => ({ file: "sh", args: (command) => [command] }), env: () => ({}), redact: (text) => text })
  app = Fastify()
  registerShellRoutes(app, {
    poller: { current: () => snapshot, tick: async () => snapshot },
    withFreshSnapshot: async (reply, change) => (busy ? reply.code(409).send({ error: "busy" }) : change(snapshot)),
    runs,
    folderOf: async (space, agent) => (agent === null ? (space.id === "w1" ? "/home-w1" : null) : `${agent.cwd}-wt`),
    sendPrompt,
  })
  await app.ready()
})
afterEach(async () => {
  await app.close()
  await runs.idle()
  await rm(dir, { recursive: true, force: true })
})

const start = (payload: unknown, space = "w1") => app.inject({ method: "POST", url: `/api/spaces/${space}/shell-runs`, payload: payload as object })

test("runs in the space's folder, or the mentioned agent's own folder", async () => {
  const plain = await start({ command: "  ls  " })
  expect(plain.statusCode).toBe(201)
  expect(plain.json()).toMatchObject({ command: "ls", folder: "/home-w1", paneId: null, running: true })
  const forAgent = await start({ command: "git status", paneId: "p1" })
  expect(forAgent.json()).toMatchObject({ folder: "/ada-wt", paneId: "p1", agentName: "ada" })
  expect(started).toEqual([
    { command: "ls", cwd: "/home-w1" },
    { command: "git status", cwd: "/ada-wt" },
  ])
  const listed = await app.inject({ method: "GET", url: "/api/spaces/w1/shell-runs" })
  expect(listed.json().runs).toHaveLength(2)
})

test("the folder can be shown before running", async () => {
  expect((await app.inject({ method: "GET", url: "/api/spaces/w1/shell-folder" })).json()).toEqual({ folder: "/home-w1" })
  expect((await app.inject({ method: "GET", url: "/api/spaces/w1/shell-folder?pane=p1" })).json()).toEqual({ folder: "/ada-wt" })
  expect((await app.inject({ method: "GET", url: "/api/spaces/w1/shell-folder?pane=p2" })).statusCode).toBe(404)
  expect((await app.inject({ method: "GET", url: "/api/spaces/w2/shell-folder" })).json()).toEqual({ folder: null })
})

test("refuses a bad command, an unknown space, an agent from another space, no folder and a fourth run", async () => {
  expect((await start({ command: "" })).json()).toEqual({ error: "bad_command" })
  expect((await start({ command: 5 })).statusCode).toBe(400)
  expect((await start({ command: "ls", paneId: 7 })).statusCode).toBe(400)
  expect((await start({ command: "ls", cwd: "/etc" })).statusCode).toBe(201)
  expect(started.at(-1)?.cwd).toBe("/home-w1")
  expect((await start({ command: "ls" }, "w9")).statusCode).toBe(404)
  expect((await start({ command: "ls", paneId: "p2" })).statusCode).toBe(404)
  expect((await start({ command: "ls" }, "w2")).json()).toEqual({ error: "no_folder" })
  await start({ command: "ls" })
  await start({ command: "ls" })
  const fourth = await start({ command: "ls" })
  expect(fourth.statusCode).toBe(429)
  expect(fourth.json()).toEqual({ error: "too_many" })
  const huge = await app.inject({ method: "POST", url: "/api/spaces/w1/shell-runs", payload: { command: "x".repeat(70_000) } })
  expect(huge.statusCode).toBe(413)
})

test("stop ends a running command; output gives all kept text", async () => {
  const run = (await start({ command: "ls" })).json()
  outputs[0]("hello")
  const output = await app.inject({ method: "GET", url: `/api/shell-runs/${run.id}/output` })
  expect(output.json()).toEqual({ text: "hello" })
  expect((await app.inject({ method: "POST", url: `/api/shell-runs/${run.id}/stop` })).statusCode).toBe(204)
  expect(runs.get(run.id)?.end).toBe("stopped")
  expect((await app.inject({ method: "POST", url: `/api/shell-runs/${run.id}/stop` })).statusCode).toBe(409)
  expect((await app.inject({ method: "GET", url: "/api/shell-runs/nope/output" })).statusCode).toBe(404)
})

test("send to agent goes once, through the send path, only to an agent of the run's space after it ended", async () => {
  const run = (await start({ command: "npm test" })).json()
  const send = (paneId: unknown) => app.inject({ method: "POST", url: `/api/shell-runs/${run.id}/send`, payload: { paneId } })
  expect((await send("p1")).json()).toEqual({ error: "running" })
  outputs[0]("1 failed\n")
  exits[0](1, null)
  expect((await send("p2")).statusCode).toBe(404)
  expect((await send(3)).statusCode).toBe(400)
  busy = true
  expect((await send("p1")).statusCode).toBe(409)
  busy = false
  accept = false
  expect((await send("p1")).json()).toEqual({ error: "agent_blocked" })
  accept = true
  const ok = await send("p1")
  expect(ok.statusCode).toBe(200)
  expect(sent).toHaveLength(1)
  expect(sent[0].text).toContain("npm test")
  expect(sent[0].text).toContain("Exit code 1")
  expect(sent[0].text).toContain("1 failed")
  expect((await send("p1")).json()).toEqual({ error: "already_sent" })
  expect(sent).toHaveLength(1)
  expect(runs.get(run.id)?.sentTo).toEqual(["p1"])
})

test("two sends at once reach the agent once", async () => {
  const run = (await start({ command: "ls" })).json()
  exits[0](0, null)
  const send = () => app.inject({ method: "POST", url: `/api/shell-runs/${run.id}/send`, payload: { paneId: "p1" } })
  const codes = (await Promise.all([send(), send()])).map((reply) => reply.statusCode).sort()
  expect(codes).toEqual([200, 409])
  expect(sent).toHaveLength(1)
})
