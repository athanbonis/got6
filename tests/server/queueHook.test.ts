import { spawn, spawnSync } from "node:child_process"
import { rm, writeFile } from "node:fs/promises"
import type { AddressInfo } from "node:net"
import path from "node:path"
import Fastify from "fastify"
import { afterEach, expect, test } from "vitest"
import { claudeCompactHookArgs, claudeMergeArgs, claudeQueueHookArgs, claudeWorktreeHookArgs } from "../../src/server/engine/claude/claudeHeadless.js"
import { createCommandQueue } from "../../src/server/gates/commandQueue.js"
import { QUEUE_HOOK_SCRIPT, queueHookSettings } from "../../src/server/engine/claude/installHook.js"
import { registerQueueHookRoutes } from "../../src/server/engine/claude/queueHookRoutes.js"
import { tempDir } from "./tempDir.js"

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

function server(enabled = true, slots = 1) {
  const queue = createCommandQueue({ slots: () => slots, now: Date.now })
  const app = Fastify()
  registerQueueHookRoutes(app, { hookToken: "tok", queue, enabled: () => enabled })
  cleanups.push(() => app.close())
  return { app, queue }
}
const post = (app: ReturnType<typeof Fastify>, payload: object, token = "tok") => app.inject({ method: "POST", url: "/api/hook/queue", headers: { "x-hook-token": token }, payload })
const acquire = (paneId: string, callId: string, command: string) => ({ event: "acquire", paneId, callId, command, shell: "bash" })
const pause = () => new Promise((resolve) => setTimeout(resolve, 30))

test("the route needs the hook token and a well-formed body", async () => {
  const { app } = server()
  expect((await post(app, acquire("a", "1", "pnpm test"), "wrong")).statusCode).toBe(403)
  expect((await post(app, { event: "acquire" })).statusCode).toBe(400)
  expect((await post(app, { event: "nope", paneId: "a", callId: "1" })).statusCode).toBe(400)
})

test("a light command, or the switch off, goes through without a slot", async () => {
  const on = server(true)
  expect((await post(on.app, acquire("a", "1", "ls -la"))).statusCode).toBe(204)
  expect(on.queue.snapshot().running).toBe(0)
  const off = server(false)
  expect((await post(off.app, acquire("a", "1", "pnpm test"))).statusCode).toBe(204)
  expect(off.queue.snapshot().running).toBe(0)
})

test("a heavy command takes a slot until its release; the next waits for it", async () => {
  const { app, queue } = server(true, 1)
  expect((await post(app, acquire("a", "1", "pnpm test"))).statusCode).toBe(204)
  let second = "waiting"
  const waiting = post(app, acquire("b", "1", "pnpm build")).then((reply: { statusCode: number }) => (second = String(reply.statusCode)))
  await pause()
  expect(second).toBe("waiting")
  expect(queue.waitingFor("b")?.label).toBe("pnpm build")
  expect((await post(app, { event: "release", paneId: "a", callId: "1" })).statusCode).toBe(204)
  await waiting
  expect(second).toBe("204")
})

test("a cancelled wait is refused with a message the agent sees", async () => {
  const { app, queue } = server(true, 1)
  await post(app, acquire("a", "1", "pnpm test"))
  const waiting = post(app, acquire("b", "1", "pnpm build"))
  await pause()
  queue.cancel("b")
  const reply = await waiting
  expect(reply.statusCode).toBe(200)
  expect(JSON.parse(reply.body).deny).toContain("Got6 queue")
})

test("a hook that goes away while waiting leaves no wait and no slot behind", async () => {
  const { app, queue } = server(true, 1)
  await app.listen({ port: 0, host: "127.0.0.1" })
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/hook/queue`
  const send = (body: object, signal?: AbortSignal) => fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-hook-token": "tok" }, body: JSON.stringify(body), signal })
  expect((await send(acquire("a", "1", "pnpm test"))).status).toBe(204)
  const abort = new AbortController()
  const gone = send(acquire("b", "1", "pnpm build"), abort.signal).catch(() => null)
  await pause()
  expect(queue.waitingFor("b")).not.toBeNull()
  abort.abort()
  await gone
  await pause()
  expect(queue.waitingFor("b")).toBeNull()
  expect(queue.snapshot()).toEqual({ slots: 1, running: 1, waiting: 0 })
})

test("the queue hook is its own PreToolUse, PostToolUse and PostToolUseFailure entry, joined into one --settings", () => {
  const settings = JSON.parse(queueHookSettings("C:/f/queue-hook.mjs", "C:/n/node.exe"))
  expect(Object.keys(settings.hooks).sort()).toEqual(["PostToolUse", "PostToolUseFailure", "PreToolUse"])
  expect(settings.hooks.PreToolUse[0].matcher).toBe("Bash|PowerShell")
  expect(settings.hooks.PreToolUse[0].hooks[0].timeout).toBeGreaterThan(20 * 60)
  expect(settings.hooks.PostToolUse[0].hooks[0].timeout).toBeLessThanOrEqual(10)
  expect(() => queueHookSettings('C:/a"b/queue-hook.mjs')).toThrow(/cannot run/)
  const merged = claudeMergeArgs([...claudeWorktreeHookArgs(), ...claudeCompactHookArgs(), ...claudeQueueHookArgs()])
  const all = JSON.parse(merged[merged.indexOf("--settings") + 1] ?? "{}")
  expect(all.hooks.PreToolUse).toHaveLength(2)
  expect(all.hooks.PostToolUse).toHaveLength(2)
  expect(all.hooks.PostToolUseFailure).toHaveLength(1)
})

const PRE = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "pnpm test" }, tool_use_id: "toolu_1", cwd: "C:/x" }
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GOT6_")))

test("the hook allows when Got6 cannot be reached, has no pane, or sends no call id", () => {
  const gone = { GOT6_PANE_ID: "p", GOT6_HOOK_HOME: "C:/does/not/exist" }
  const cases: [object, Record<string, string>][] = [
    [PRE, gone],
    [PRE, {}],
    [{ ...PRE, tool_use_id: undefined }, gone],
    [{ ...PRE, tool_name: "Read" }, gone],
  ]
  for (const [input, env] of cases) {
    const out = spawnSync(process.execPath, [QUEUE_HOOK_SCRIPT], { input: JSON.stringify(input), env: { ...cleanEnv(), ...env }, encoding: "utf8", timeout: 15_000 })
    expect(out.status).toBe(0)
    expect(out.stdout).toBe("")
  }
})

function runHook(input: object, env: Record<string, string>): Promise<{ status: number | null; stdout: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [QUEUE_HOOK_SCRIPT], { env: { ...cleanEnv(), ...env } })
    let stdout = ""
    child.stdout.on("data", (chunk) => (stdout += String(chunk)))
    child.on("close", (status) => resolve({ status, stdout }))
    child.stdin.end(JSON.stringify(input))
  })
}

test("the hook asks Got6 and prints a deny when the queue refuses; a release prints nothing", async () => {
  const dir = await tempDir("g6-qhook-")
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  const seen: unknown[] = []
  const app = Fastify()
  app.post("/api/hook/queue", async (request, reply) => {
    seen.push(request.body)
    return (request.body as { event: string }).event === "acquire" ? { deny: "Got6 queue: test" } : reply.code(204).send()
  })
  cleanups.push(() => app.close())
  await app.listen({ port: 0, host: "127.0.0.1" })
  await writeFile(path.join(dir, "server.json"), JSON.stringify({ port: (app.server.address() as AddressInfo).port, hookToken: "tok" }))
  const env = { GOT6_PANE_ID: "p1", GOT6_HOOK_HOME: dir }
  const out = await runHook(PRE, env)
  expect(out.status).toBe(0)
  expect(JSON.parse(out.stdout).hookSpecificOutput).toMatchObject({ hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "Got6 queue: test" })
  expect(seen[0]).toMatchObject({ event: "acquire", paneId: "p1", callId: "toolu_1", command: "pnpm test", shell: "bash" })
  expect(seen[0]).toMatchObject({ runInBackground: false })
  await runHook({ ...PRE, tool_input: { command: "pnpm test", run_in_background: true } }, env)
  expect(seen[1]).toMatchObject({ event: "acquire", runInBackground: true })
  seen.splice(1, 1)
  const done = await runHook({ ...PRE, hook_event_name: "PostToolUse" }, env)
  expect(done.stdout).toBe("")
  expect(seen[1]).toMatchObject({ event: "release", paneId: "p1", callId: "toolu_1" })
})

function leadServer(on = true, queueOn = false) {
  const queue = createCommandQueue({ slots: () => 1, now: Date.now })
  const app = Fastify()
  registerQueueHookRoutes(app, { hookToken: "tok", queue, enabled: () => queueOn, lead: { isDeskLead: (paneId) => paneId === "lead", on: () => on } })
  cleanups.push(() => app.close())
  return { app, queue }
}

test("the desk lead's foreground chore is refused, with the queue switch off", async () => {
  const { app, queue } = leadServer()
  const reply = await post(app, acquire("lead", "1", "gh pr merge 5"))
  expect(reply.statusCode).toBe(200)
  expect(JSON.parse(reply.body).deny).toContain("keeps its shell free")
  expect(queue.snapshot().running).toBe(0)
})

test("the desk lead may run reads, local git and a background chore", async () => {
  const { app } = leadServer()
  expect((await post(app, acquire("lead", "1", "gh pr view 5"))).statusCode).toBe(204)
  expect((await post(app, acquire("lead", "2", "git fetch origin"))).statusCode).toBe(204)
  expect((await post(app, { ...acquire("lead", "3", "gh pr merge 5"), runInBackground: true })).statusCode).toBe(204)
})

test("other agents, and the lead with the switch off, are not checked for chores", async () => {
  expect((await post(leadServer().app, acquire("worker", "1", "gh pr merge 5"))).statusCode).toBe(204)
  expect((await post(leadServer(false).app, acquire("lead", "1", "gh pr merge 5"))).statusCode).toBe(204)
})

test("the lead's heavy command still takes a queue slot when the queue is on and it runs in the background", async () => {
  const { app, queue } = leadServer(true, true)
  expect((await post(app, { ...acquire("lead", "1", "pnpm test"), runInBackground: true })).statusCode).toBe(204)
  expect(queue.snapshot().running).toBe(1)
})
