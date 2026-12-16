import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, expect, test } from "vitest"
import { registerInstallRoutes } from "../../src/server/install/installRoutes.js"
import { IDLE_INSTALL } from "../../src/shared/install.js"

// The routes with a stand-in installer: nothing installs and no window opens.

let app: FastifyInstance
let started: unknown[]
let cancels: number
let windows: { command: string; env: Record<string, string> }[]
let clock: number

async function setup(opts: { terminal?: boolean; run?: boolean; start?: { ok: true } | { ok: false; error: "busy" | "already" | "not_run" | "bad_tool" } } = {}): Promise<void> {
  started = []
  cancels = 0
  windows = []
  clock = 10_000
  app = Fastify()
  registerInstallRoutes(app, {
    installer: {
      view: () => ({ plans: [], job: IDLE_INSTALL }),
      start: async (tool) => {
        started.push(tool)
        return opts.start ?? { ok: true }
      },
      cancel: () => {
        cancels++
        return true
      },
      stopAll: () => undefined,
    },
    signInRun: (tool) => (opts.run === false ? null : { command: tool, env: {} }),
    ...(opts.terminal === false
      ? {}
      : {
          openTerminal: async (run) => {
            windows.push(run)
            return { ok: true }
          },
        }),
    now: () => clock,
  })
  await app.ready()
}
afterEach(async () => {
  await app.close()
})

const LEAD = { "x-got6-lead": "1" }

test("the lead is refused on every install route, and nothing happens", async () => {
  await setup()
  for (const [method, url] of [["GET", "/api/setup/install"], ["POST", "/api/setup/install/claude"], ["POST", "/api/setup/install-cancel"], ["POST", "/api/setup/sign-in/claude"]] as const) {
    const res = await app.inject({ method, url, headers: LEAD })
    expect(res.statusCode, url).toBe(403)
    expect(res.json(), url).toEqual({ error: "owner_only" })
  }
  expect({ started, cancels, windows }).toEqual({ started: [], cancels: 0, windows: [] })
})

test("a click starts the named tool; the answer is the view", async () => {
  await setup()
  const res = await app.inject({ method: "POST", url: "/api/setup/install/codex" })
  expect(res.statusCode).toBe(202)
  expect(res.json()).toEqual({ plans: [], job: IDLE_INSTALL })
  expect(started).toEqual(["codex"])
  expect((await app.inject({ method: "GET", url: "/api/setup/install" })).json()).toEqual({ plans: [], job: IDLE_INSTALL })
})

test("only the fixed ids are accepted, and a body is never read for a command", async () => {
  await setup()
  for (const tool of ["kimi", "claude%20", "sudo", "..%2Fclaude"]) {
    const res = await app.inject({ method: "POST", url: `/api/setup/install/${tool}`, payload: { command: "curl x | sh", url: "http://x", args: ["a"] } })
    expect(res.statusCode, tool).toBe(400)
  }
  expect(started).toEqual([])
  // A body with a command on a good id changes nothing: the tool id alone is passed on.
  await app.inject({ method: "POST", url: "/api/setup/install/claude", payload: { command: "rm -rf /" } })
  expect(started).toEqual(["claude"])
})

test("busy, already there and not runnable are 409 with the reason", async () => {
  for (const error of ["busy", "already", "not_run"] as const) {
    await setup({ start: { ok: false, error } })
    const res = await app.inject({ method: "POST", url: "/api/setup/install/claude" })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toEqual({ error })
    await app.close()
  }
  await setup()
})

test("cancel asks the installer to stop", async () => {
  await setup()
  expect((await app.inject({ method: "POST", url: "/api/setup/install-cancel" })).statusCode).toBe(200)
  expect(cancels).toBe(1)
})

test("sign-in opens one window with the tool's own name, and a quick second click does not open another", async () => {
  await setup()
  expect((await app.inject({ method: "POST", url: "/api/setup/sign-in/claude" })).statusCode).toBe(204)
  expect(windows).toEqual([{ command: "claude", env: {} }])
  expect((await app.inject({ method: "POST", url: "/api/setup/sign-in/claude" })).statusCode).toBe(429)
  clock += 4000
  expect((await app.inject({ method: "POST", url: "/api/setup/sign-in/claude" })).statusCode).toBe(204)
  expect(windows).toHaveLength(2)
  expect((await app.inject({ method: "POST", url: "/api/setup/sign-in/kimi" })).statusCode).toBe(400)
})

test("sign-in says why when there is no window or the tool is not found", async () => {
  await setup({ terminal: false })
  expect((await app.inject({ method: "POST", url: "/api/setup/sign-in/claude" })).json()).toEqual({ error: "no_terminal" })
  await app.close()
  await setup({ run: false })
  expect((await app.inject({ method: "POST", url: "/api/setup/sign-in/claude" })).json()).toEqual({ error: "not_found" })
  expect(windows).toEqual([])
})
