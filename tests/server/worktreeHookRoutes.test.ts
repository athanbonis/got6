import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { DeferredWorktrees } from "../../src/server/worktrees/deferredWorktree.js"
import { parseGuardAction, registerWorktreeHookRoutes } from "../../src/server/engine/claude/worktreeHookRoutes.js"

let app: FastifyInstance
let calls: unknown[][]
let answer: string | null

beforeEach(async () => {
  calls = []
  answer = "Not yet."
  const deferred: DeferredWorktrees = {
    guard: async (...args) => {
      calls.push(["guard", ...args])
      return answer
    },
    enter: async (...args) => {
      calls.push(["enter", ...args])
      return answer
    },
  }
  app = Fastify()
  registerWorktreeHookRoutes(app, { hookToken: "tok", deferred })
  await app.ready()
})
afterEach(async () => {
  await app.close()
})

const post = (url: string, payload: unknown, token = "tok") => app.inject({ method: "POST", url, headers: { "x-hook-token": token }, payload: payload as object })

test("guard: needs the hook token and a known action; answers deny or nothing", async () => {
  const body = { paneId: "w1:p1", cwd: "C:/r", action: { kind: "edit", path: "a.ts" } }
  expect((await post("/api/hook/guard", body, "nope")).statusCode).toBe(403)
  expect((await post("/api/hook/guard", { ...body, action: { kind: "delete" } })).statusCode).toBe(400)
  expect((await post("/api/hook/guard", body)).json()).toEqual({ deny: "Not yet." })
  answer = null
  expect((await post("/api/hook/guard", body)).statusCode).toBe(204)
  expect(calls).toEqual([
    ["guard", "w1:p1", "C:/r", { kind: "edit", path: "a.ts" }],
    ["guard", "w1:p1", "C:/r", { kind: "edit", path: "a.ts" }],
  ])
})

test("worktree: answers the context for the agent, or nothing", async () => {
  expect((await post("/api/hook/worktree", { paneId: "w1:p1", cwd: "C:/r/.claude/worktrees/x" })).json()).toEqual({ context: "Not yet." })
  expect((await post("/api/hook/worktree", { paneId: "w1:p1" })).statusCode).toBe(400)
  answer = null
  expect((await post("/api/hook/worktree", { paneId: "w1:p1", cwd: "C:/r" })).statusCode).toBe(204)
})

test("guard: a command or path over the limit is judged as oversized, not refused as a bad body", async () => {
  const long = "a".repeat(100_001)
  expect((await post("/api/hook/guard", { paneId: "w1:p1", cwd: "C:/r", action: { kind: "command", shell: "bash", command: long } })).json()).toEqual({ deny: "Not yet." })
  expect((await post("/api/hook/guard", { paneId: "w1:p1", cwd: "C:/r", action: { kind: "edit", path: long } })).json()).toEqual({ deny: "Not yet." })
  expect(calls.map((call) => call[3])).toEqual([
    { kind: "oversized", tool: "command" },
    { kind: "oversized", tool: "edit" },
  ])
})

test("parseGuardAction", () => {
  expect(parseGuardAction({ kind: "oversized", tool: "command" })).toEqual({ kind: "oversized", tool: "command" })
  expect(parseGuardAction({ kind: "oversized", tool: "read" })).toBeNull()
  expect(parseGuardAction({ kind: "command", shell: "powershell", command: "gci" })).toEqual({ kind: "command", shell: "powershell", command: "gci" })
  expect(parseGuardAction({ kind: "command", shell: "cmd", command: "dir" })).toBeNull()
  expect(parseGuardAction({ kind: "edit", path: "" })).toBeNull()
  expect(parseGuardAction("edit")).toBeNull()
})
