import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { registerAccountRoutes } from "../../src/server/usage/accountRoutes.js"
import { openAccountsStore } from "../../src/server/usage/accountsStore.js"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { deviceRule } from "../../src/server/phone/deviceGate.js"
import type { TerminalResult } from "../../src/server/shell/terminalWindow.js"
import type { AccountProcesses, LoginRun, LoginState } from "../../src/server/usage/accountLogin.js"

const SNAPSHOT: EngineSnapshot = { spaces: [{ id: "w1", label: "Garden" }], agents: [{ paneId: "m1", tabId: "t1", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: null, cwd: "C:/x" }] }

let dir: string
let app: FastifyInstance
let on: boolean

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-account-routes-"))
  on = true
  app = Fastify()
  registerAccountRoutes(app, { store: openAccountsStore({ dir, enabled: () => on }), kinds: () => ["claude"], withFreshSnapshot: (_reply, change) => change(SNAPSHOT) })
  await app.ready()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, headers?: Record<string, string>) => app.inject({ method, url, payload, headers })

test("off: the list is empty and every change is refused", async () => {
  on = false
  expect((await call("GET", "/api/accounts")).json()).toEqual({ enabled: false, kinds: [] })
  expect((await call("POST", "/api/accounts/claude", { label: "Work" })).statusCode).toBe(409)
})

test("add, list, remove, then delete login data only with a confirm", async () => {
  const added = await call("POST", "/api/accounts/claude", { label: "Work" })
  expect(added.statusCode).toBe(201)
  const id = added.json().id as string
  expect((await call("GET", "/api/accounts")).json().kinds[0]).toMatchObject({ kind: "claude", accounts: [{ id, label: "Work" }], kept: [] })
  expect((await call("POST", `/api/accounts/claude/${id}/delete-login-data`, { confirm: true })).statusCode).toBe(404)
  expect((await call("DELETE", `/api/accounts/claude/${id}`)).statusCode).toBe(204)
  expect((await call("GET", "/api/accounts")).json().kinds[0]).toMatchObject({ accounts: [], kept: [{ id }] })
  expect((await call("POST", `/api/accounts/claude/${id}/delete-login-data`, {})).json()).toEqual({ error: "confirm_needed" })
  expect((await call("POST", `/api/accounts/claude/${id}/delete-login-data`, { confirm: true })).statusCode).toBe(204)
  expect((await call("GET", "/api/accounts")).json().kinds[0]).toMatchObject({ accounts: [], kept: [] })
})

test("removing an account that agents use names them and needs a confirm", async () => {
  const id = (await call("POST", "/api/accounts/claude", { label: "Work" })).json().id as string
  await call("PUT", "/api/agents/m1/account", { accountId: id })
  const refused = await call("DELETE", `/api/accounts/claude/${id}`)
  expect(refused.statusCode).toBe(409)
  expect(refused.json()).toEqual({ error: "in_use", agents: ["fixer"] })
  expect((await call("GET", "/api/accounts")).json().kinds[0].accounts[0]).toMatchObject({ owner: "claude - Work", users: ["fixer"] })
  expect((await call("DELETE", `/api/accounts/claude/${id}`, { confirm: true })).statusCode).toBe(204)
})

test("bad labels, unknown kinds and the lead's calls are refused", async () => {
  expect((await call("POST", "/api/accounts/claude", { label: "" })).json()).toEqual({ error: "bad_label" })
  expect((await call("POST", "/api/accounts/other", { label: "A" })).statusCode).toBe(404)
  expect((await call("POST", "/api/accounts/claude", { label: "A" }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
})

test("a space's account and an agent's account are checked on the fresh snapshot; a started agent keeps its account", async () => {
  const id = (await call("POST", "/api/accounts/claude", { label: "Work" })).json().id as string
  expect((await call("PUT", "/api/spaces/w1/account", { kind: "claude", accountId: id })).statusCode).toBe(204)
  expect((await call("GET", "/api/spaces/w1/account")).json()).toEqual({ choices: { claude: id } })
  expect((await call("PUT", "/api/spaces/w9/account", { kind: "claude", accountId: id })).statusCode).toBe(404)
  expect((await call("PUT", "/api/spaces/w1/account", { kind: "claude", accountId: "abcdef" })).statusCode).toBe(404)
  expect((await call("PUT", "/api/agents/m1/account", { accountId: id })).statusCode).toBe(204)
  expect((await call("PUT", "/api/agents/m9/account", { accountId: id })).statusCode).toBe(404)
})

test("the default is set by the owner only, to a live account or back to the usual login", async () => {
  const id = (await call("POST", "/api/accounts/claude", { label: "Work" })).json().id as string
  expect((await call("PUT", "/api/accounts/claude/default", { accountId: id }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
  expect((await call("PUT", "/api/accounts/claude/default", { accountId: "abcdef" })).statusCode).toBe(404)
  expect((await call("PUT", "/api/accounts/claude/default", { accountId: "../x" })).statusCode).toBe(400)
  expect((await call("PUT", "/api/accounts/claude/default", { accountId: id })).statusCode).toBe(204)
  expect((await call("GET", "/api/accounts")).json().kinds[0].defaultId).toBe(id)
  expect((await call("PUT", "/api/accounts/claude/default", { accountId: null })).statusCode).toBe(204)
  expect((await call("GET", "/api/accounts")).json().kinds[0].defaultId).toBeNull()
})

test("the lead may set a space's account, and nothing else about accounts", async () => {
  const id = (await call("POST", "/api/accounts/claude", { label: "Work" })).json().id as string
  expect((await call("PUT", "/api/spaces/w1/account", { kind: "claude", accountId: id }, { [LEAD_HEADER]: "1" })).statusCode).toBe(204)
  expect((await call("PUT", "/api/agents/m1/account", { accountId: id }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
  expect((await call("PUT", "/api/accounts/claude/fallback", { on: false }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
})

describe("sign in and existing folders", () => {
  let signApp: FastifyInstance
  let opened: { command: string; env: Record<string, string> }[]
  let result: TerminalResult
  let now: number
  let own: string
  beforeEach(async () => {
    opened = []
    result = { ok: true }
    now = 1_000_000
    own = await mkdtemp(path.join(os.tmpdir(), "got6-own-route-"))
    signApp = Fastify()
    registerAccountRoutes(signApp, {
      store: openAccountsStore({ dir, enabled: () => on }),
      kinds: () => ["claude"],
      withFreshSnapshot: (_reply, change) => change(SNAPSHOT),
      signIn: (_kind, folder) => ({ command: "claude", env: { CLAUDE_CONFIG_DIR: folder } }),
      shell: "powershell",
      openSignIn: async (run) => (opened.push(run), result),
      now: () => now,
    })
    await signApp.ready()
  })
  afterEach(async () => {
    await signApp.close()
    await rm(own, { recursive: true, force: true })
  })
  const send = (method: "GET" | "POST" | "DELETE", url: string, payload?: object, headers?: Record<string, string>) => signApp.inject({ method, url, payload, headers })

  test("the list carries this computer's sign-in line; Sign in opens a window with the folder from the records only", async () => {
    const id = (await send("POST", "/api/accounts/claude", { label: "Work" })).json().id as string
    const folder = path.join(dir, "accounts", "claude", id)
    expect((await send("GET", "/api/accounts")).json().kinds[0].accounts[0].signIn).toEqual({ command: "claude", env: { CLAUDE_CONFIG_DIR: folder }, folder, line: `$env:CLAUDE_CONFIG_DIR="${folder}"; claude`, shell: "powershell", window: true, browser: false })
    expect((await send("POST", `/api/accounts/claude/${id}/sign-in`, { folder: "C:/evil", env: { X: "y" }, command: "calc" })).statusCode).toBe(204)
    expect(opened).toEqual([{ command: "claude", env: { CLAUDE_CONFIG_DIR: folder } }])
    // A double click opens one window.
    expect((await send("POST", `/api/accounts/claude/${id}/sign-in`)).json()).toEqual({ error: "busy" })
    now += 5000
    result = { ok: false, error: "no_terminal" }
    const failed = await send("POST", `/api/accounts/claude/${id}/sign-in`)
    expect([failed.statusCode, failed.json()]).toEqual([409, { error: "no_terminal" }])
  })

  test("Sign in is refused for the lead, unknown or removed accounts, and while the setting is off", async () => {
    const id = (await send("POST", "/api/accounts/claude", { label: "Work" })).json().id as string
    expect((await send("POST", `/api/accounts/claude/${id}/sign-in`, {}, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
    expect((await send("POST", "/api/accounts/claude/abcdef/sign-in")).statusCode).toBe(404)
    expect((await send("POST", "/api/accounts/claude/..%2F..%2Fx/sign-in")).statusCode).toBe(404)
    await send("DELETE", `/api/accounts/claude/${id}`)
    expect((await send("POST", `/api/accounts/claude/${id}/sign-in`)).statusCode).toBe(404)
    on = false
    expect((await send("POST", `/api/accounts/claude/${id}/sign-in`)).statusCode).toBe(409)
    expect(opened).toEqual([])
    // Not reachable from a paired phone: the phone listener's allow-list does not name it.
    expect(deviceRule("POST", "/api/accounts/:kind/:id/sign-in")).toBeNull()
    expect(deviceRule("POST", "/api/accounts/:kind/folder")).toBeNull()
  })

  test("an existing folder is added by path and checked; the lead cannot add one", async () => {
    expect((await send("POST", "/api/accounts/claude/folder", { label: "Side", folder: "relative" })).json()).toEqual({ error: "bad_folder" })
    expect((await send("POST", "/api/accounts/claude/folder", { label: "Side", folder: path.join(own, "nope") })).json()).toEqual({ error: "no_folder" })
    expect((await send("POST", "/api/accounts/claude/folder", { label: "Side", folder: own }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
    const added = await send("POST", "/api/accounts/claude/folder", { label: "Side", folder: own })
    expect(added.statusCode).toBe(201)
    const id = added.json().id as string
    const listed = (await send("GET", "/api/accounts")).json().kinds[0].accounts[0]
    expect(listed).toMatchObject({ id, label: "Side", folder: path.resolve(own), signIn: { folder: path.resolve(own) } })
    await send("POST", `/api/accounts/claude/${id}/sign-in`)
    expect(opened).toEqual([{ command: "claude", env: { CLAUDE_CONFIG_DIR: path.resolve(own) } }])
  })
})

describe("browser sign-in, who is signed in, found folders", () => {
  let toolApp: FastifyInstance
  let logins: { key: string; run: LoginRun }[]
  let states: Map<string, LoginState>
  let cancelled: string[]
  let statusReads: (string | null)[]
  let finishLogin: (() => void) | undefined
  let own: string
  let foundCalls: number
  beforeEach(async () => {
    logins = []
    states = new Map()
    cancelled = []
    statusReads = []
    foundCalls = 0
    own = await mkdtemp(path.join(os.tmpdir(), "got6-found-route-"))
    const processes: AccountProcesses = {
      startLogin: async (key, run, onDone) => {
        if (states.get(key)?.state === "waiting") return { ok: false, error: "busy" }
        logins.push({ key, run })
        states.set(key, { state: "waiting" })
        finishLogin = () => {
          states.set(key, { state: "done" })
          onDone?.()
        }
        return { ok: true, state: "waiting", url: "https://claude.ai/oauth/authorize?state=x" }
      },
      loginState: (key) => states.get(key) ?? { state: "none" },
      cancelLogin: (key) => {
        cancelled.push(key)
        states.delete(key)
      },
      runOnce: async () => null,
      stopAll: () => undefined,
    }
    toolApp = Fastify()
    registerAccountRoutes(toolApp, {
      store: openAccountsStore({ dir, enabled: () => on }),
      kinds: () => ["claude"],
      withFreshSnapshot: (_reply, change) => change(SNAPSHOT),
      signIn: (_kind, folder) => ({ command: "claude", env: { CLAUDE_CONFIG_DIR: folder } }),
      openSignIn: async () => ({ ok: true }),
      tools: {
        processes,
        login: (_kind, folder) => ({ command: "claude", args: ["auth", "login"], env: { CLAUDE_CONFIG_DIR: folder }, hosts: ["claude.ai"] }),
        // The parser's output with extra fields it should never pass: the route keeps only the four.
        status: async (_kind, folder) => (statusReads.push(folder), { loggedIn: true, email: "me@example.com", plan: "pro", expiresAt: 1, orgName: "Org", orgId: "o1" } as never),
        found: async (_kind, taken) => (foundCalls++, taken.includes(own) ? [] : [{ name: ".claude-smt", folder: own, label: "smt" }]),
      },
    })
    await toolApp.ready()
  })
  afterEach(async () => {
    await toolApp.close()
    await rm(own, { recursive: true, force: true })
  })
  const send = (method: "GET" | "POST" | "DELETE", url: string, payload?: object, headers?: Record<string, string>) => toolApp.inject({ method, url, payload, headers })

  test("Sign in runs the login with the folder from the records only and hands back the link; one at a time", async () => {
    const id = (await send("POST", "/api/accounts/claude", { label: "Work" })).json().id as string
    const folder = path.join(dir, "accounts", "claude", id)
    expect((await send("GET", "/api/accounts")).json().kinds[0].accounts[0].signIn).toMatchObject({ browser: true, window: true })
    const started = await send("POST", `/api/accounts/claude/${id}/browser-sign-in`, { folder: "C:/evil", env: { X: "y" }, command: "calc" })
    expect(started.json()).toEqual({ state: "waiting", url: "https://claude.ai/oauth/authorize?state=x" })
    expect(logins).toEqual([{ key: `claude/${id}`, run: { command: "claude", args: ["auth", "login"], env: { CLAUDE_CONFIG_DIR: folder }, hosts: ["claude.ai"] } }])
    expect((await send("POST", `/api/accounts/claude/${id}/browser-sign-in`)).statusCode).toBe(429)
    expect((await send("GET", `/api/accounts/claude/${id}/browser-sign-in`)).json()).toEqual({ state: "waiting" })
    // The state never carries the link.
    expect(JSON.stringify((await send("GET", `/api/accounts/claude/${id}/browser-sign-in`)).json())).not.toContain("https")
    // Who is signed in: read once, then from memory; a finished sign-in reads that account again.
    expect((await send("GET", "/api/accounts/status")).json()).toEqual({ kinds: { claude: { default: { loggedIn: true, email: "me@example.com", plan: "pro", expiresAt: 1 }, accounts: { [id]: { loggedIn: true, email: "me@example.com", plan: "pro", expiresAt: 1 } } } } })
    await send("GET", "/api/accounts/status")
    expect(statusReads).toEqual([null, folder])
    finishLogin?.()
    await send("GET", "/api/accounts/status")
    expect(statusReads).toEqual([null, folder, folder])
  })

  test("browser sign-in and status are refused for the lead, unknown or removed accounts, while off, and never reach a phone", async () => {
    const id = (await send("POST", "/api/accounts/claude", { label: "Work" })).json().id as string
    expect((await send("POST", `/api/accounts/claude/${id}/browser-sign-in`, {}, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
    expect((await send("GET", `/api/accounts/claude/${id}/browser-sign-in`, undefined, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
    expect((await send("GET", "/api/accounts/status", undefined, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
    expect((await send("GET", "/api/accounts/claude/found", undefined, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
    expect((await send("POST", "/api/accounts/claude/found-status", { name: ".claude-smt" }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
    expect((await send("POST", "/api/accounts/claude/abcdef/browser-sign-in")).statusCode).toBe(404)
    expect((await send("POST", "/api/accounts/claude/..%2F..%2Fx/browser-sign-in")).statusCode).toBe(404)
    expect((await send("POST", "/api/accounts/other/abcdef/browser-sign-in")).statusCode).toBe(404)
    on = false
    expect((await send("POST", `/api/accounts/claude/${id}/browser-sign-in`)).statusCode).toBe(409)
    expect((await send("GET", "/api/accounts/status")).json()).toEqual({ kinds: {} })
    expect(logins).toEqual([])
    expect(statusReads).toEqual([])
    // Not reachable from a paired phone: the phone listener's allow-list names none of them.
    for (const [method, route] of [["POST", "/api/accounts/:kind/:id/browser-sign-in"], ["GET", "/api/accounts/:kind/:id/browser-sign-in"], ["GET", "/api/accounts/status"], ["GET", "/api/accounts/:kind/found"], ["POST", "/api/accounts/:kind/found-status"]] as const) {
      expect(deviceRule(method, route), route).toBeNull()
    }
  })

  test("removing an account stops its running sign-in", async () => {
    const id = (await send("POST", "/api/accounts/claude", { label: "Work" })).json().id as string
    await send("POST", `/api/accounts/claude/${id}/browser-sign-in`)
    expect((await send("DELETE", `/api/accounts/claude/${id}`)).statusCode).toBe(204)
    expect(cancelled).toEqual([`claude/${id}`])
    expect((await send("POST", `/api/accounts/claude/${id}/browser-sign-in`)).statusCode).toBe(404)
  })

  test("found folders: listed, their status by name only (never a path from the request), gone once added", async () => {
    expect((await send("GET", "/api/accounts/claude/found")).json()).toEqual({ found: [{ name: ".claude-smt", folder: own, label: "smt" }] })
    expect((await send("POST", "/api/accounts/claude/found-status", { name: own })).statusCode).toBe(404)
    expect((await send("POST", "/api/accounts/claude/found-status", { name: "../.claude-smt" })).statusCode).toBe(404)
    expect(statusReads).toEqual([])
    expect((await send("POST", "/api/accounts/claude/found-status", { name: ".claude-smt" })).json()).toEqual({ status: { loggedIn: true, email: "me@example.com", plan: "pro", expiresAt: 1 } })
    expect(statusReads).toEqual([own])
    expect((await send("POST", "/api/accounts/claude/folder", { label: "smt", folder: own })).statusCode).toBe(201)
    expect((await send("GET", "/api/accounts/claude/found")).json()).toEqual({ found: [] })
    expect(foundCalls).toBeGreaterThan(0)
  })
})
