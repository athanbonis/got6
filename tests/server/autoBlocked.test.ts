import Fastify from "fastify"
import { expect, test } from "vitest"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import { DENIED_HOOK_ROUTE, parseDeniedBody, registerDeniedHookRoutes } from "../../src/server/engine/claude/deniedHookRoutes.js"
import { rememberAutoAnswer, withAutoAnswers } from "../../src/server/engine/claude/refusals.js"
import { deniedNote } from "../../src/server/engine/deniedNote.js"
import type { Engine } from "../../src/server/engine/engine.js"
import type { RunFresh } from "../../src/server/engine/freshGuard.js"
import type { HeadlessPermissions, PermissionAsk } from "../../src/server/engine/headless.js"
import { ALLOWED_ONCE, BACK_IN_AUTO, createPermissionHost, type PrivateFiles } from "../../src/server/permissions/permissionHost.js"
import { createPermissionRequests } from "../../src/server/permissions/permissions.js"

const PERMISSIONS: HeadlessPermissions = CLAUDE_HEADLESS.permissions ?? (() => { throw new Error("no permissions") })()
const FILES: PrivateFiles = { write: () => undefined, remove: () => undefined, clear: () => undefined }

test("the hook's body becomes the exact call, marked as blocked by Claude Code with its reason", () => {
  expect(parseDeniedBody({ paneId: "p1", toolName: "Bash", toolInput: { command: "rm -rf build" }, toolUseId: "t1", reason: "Deletes files." })).toEqual({ paneId: "p1", toolUseId: "t1", ask: { toolName: "Bash", description: "rm -rf build", blocked: { by: "Claude Code", reason: "Deletes files." } } })
  expect(parseDeniedBody({ paneId: "", toolName: "Bash", toolInput: {}, toolUseId: "t1" })).toBeNull()
  expect(parseDeniedBody({ paneId: "p1", toolInput: {}, toolUseId: "t1" })).toBeNull()
})

test("a grant lets exactly that call through once, without a card; a blocked call is always asked", async () => {
  const requests = createPermissionRequests()
  let autoAsked = 0
  const host = createPermissionHost({ requests, dir: "/data", url: () => "http://127.0.0.1:1/x", files: FILES, newToken: () => "tok", autoAllow: async () => (autoAsked++, "allowed by a rule") })
  const channel = host.open("p1", PERMISSIONS, () => undefined)
  if (!channel?.ask || !channel.grantOnce) throw new Error("no channel")
  const blocked: PermissionAsk = { toolName: "Bash", description: "rm -rf build", blocked: { by: "Claude Code", reason: "Deletes files." } }
  const answer = channel.ask(blocked)
  expect(autoAsked).toBe(0)
  expect(requests.pending()).toMatchObject([{ paneId: "p1", description: "rm -rf build", blocked: { by: "Claude Code", reason: "Deletes files." } }])
  requests.answer(requests.pending()[0]!.id, "allow")
  expect(await answer).toMatchObject({ allow: true })

  let used = 0
  channel.grantOnce(blocked, () => used++)
  const call = host.find("tok")
  if (!call) throw new Error("no call")
  expect(JSON.parse(await call({ tool_name: "Bash", input: { command: "rm -rf build" } }))).toEqual({ behavior: "allow" })
  expect(used).toBe(1)
  expect(requests.pending()).toEqual([])
  // Used up: the same call again goes the usual way (here the rule; never the grant).
  await call({ tool_name: "Bash", input: { command: "rm -rf build" } })
  expect(autoAsked).toBe(1)
  expect(used).toBe(1)
  expect(ALLOWED_ONCE).toMatch(/once/)
})

test("another call ends the window: no card, the run is told, the grant is gone", async () => {
  const requests = createPermissionRequests()
  const answers: { allow: boolean; reason: string }[] = []
  const host = createPermissionHost({ requests, dir: "/data", url: () => "http://127.0.0.1:1/x", files: FILES, newToken: () => "tok", answered: (_pane, _ask, outcome) => answers.push(outcome) })
  const channel = host.open("p1", PERMISSIONS, () => undefined)
  if (!channel?.grantOnce) throw new Error("no channel")
  let used = 0
  channel.grantOnce({ toolName: "Bash", description: "rm -rf build" }, () => used++)
  const call = host.find("tok")
  if (!call) throw new Error("no call")
  const other = JSON.parse(await call({ tool_name: "Bash", input: { command: "rm -rf dist" } }))
  expect(other).toMatchObject({ behavior: "deny", message: BACK_IN_AUTO })
  expect(BACK_IN_AUTO).toMatch(/again/)
  expect(used).toBe(1)
  expect(requests.pending()).toEqual([])
  expect(answers).toEqual([{ allow: false, reason: BACK_IN_AUTO, by: "got6" }])
  // The grant is gone: the allowed call now goes the usual way, a card.
  void call({ tool_name: "Bash", input: { command: "rm -rf build" } })
  await new Promise((resolve) => setImmediate(resolve))
  expect(requests.pending()).toHaveLength(1)
  expect(used).toBe(1)
  requests.cancelAll()
})

test("dropped grants are gone", async () => {
  const requests = createPermissionRequests()
  const host = createPermissionHost({ requests, dir: "/data", url: () => "http://127.0.0.1:1/x", files: FILES, newToken: () => "tok" })
  const channel = host.open("p1", PERMISSIONS, () => undefined)
  if (!channel?.grantOnce || !channel.dropGrants) throw new Error("no channel")
  channel.grantOnce({ toolName: "Bash", description: "rm -rf build" }, () => undefined)
  channel.dropGrants()
  const call = host.find("tok")
  if (!call) throw new Error("no call")
  void call({ tool_name: "Bash", input: { command: "rm -rf build" } })
  await new Promise((resolve) => setImmediate(resolve))
  expect(requests.pending()).toHaveLength(1)
  requests.cancelAll()
})

test("the chat line: an allowed call is left out; a refused one says who blocked it and the answer", () => {
  rememberAutoAnswer("auto-1", "allowed")
  rememberAutoAnswer("auto-2", "owner")
  rememberAutoAnswer("auto-3", "timeout")
  const turnEnd = { kind: "turnEnd" as const, replyId: null, sessionId: null, ok: true, text: null, costUsd: null, contextWindows: {}, denied: [{ toolUseId: "auto-1", toolName: "Bash" }, { toolUseId: "auto-2", toolName: "Bash", by: "agent" as const }, { toolUseId: "other", toolName: "Bash", by: "agent" as const }] }
  const [event] = withAutoAnswers([turnEnd])
  expect(event).toMatchObject({ denied: [{ toolUseId: "auto-2", by: "owner", auto: true }, { toolUseId: "other", by: "agent" }] })
  expect(withAutoAnswers([{ kind: "refused", toolUseId: "auto-1", by: "agent", nothingRan: true }])).toEqual([])
  const who = { lead: false, product: "Claude Code" }
  expect(deniedNote([{ toolName: "Bash", by: "owner", auto: true, action: "deleting build" }], who)).toBe("Claude Code's Auto check blocked this agent from deleting build, and you said no.")
  expect(deniedNote([{ toolName: "Bash", by: "timeout", auto: true }], who)).toBe("Claude Code's Auto check blocked one of this agent's tool calls, and nobody answered in time.")
})

function routeApp(engine: Pick<Engine, "askBlocked" | "allowOnce">, runFresh: RunFresh) {
  const app = Fastify()
  registerDeniedHookRoutes(app, { hookToken: "hook", engine, runFresh, wait: async () => undefined })
  return app
}
const BODY = { paneId: "p1", toolName: "Bash", toolInput: { command: "rm -rf build" }, toolUseId: "t9", reason: "Deletes files." }
const fresh = (paneIds: string[]): RunFresh => async (change) => ({ ok: true, value: await change({ spaces: [], agents: paneIds.map((paneId) => ({ paneId }) as never) }) })

test("the route: a wrong token is refused; Allow retries only once the same run took it, under the guard", async () => {
  let allowed = 0
  const engine: Pick<Engine, "askBlocked" | "allowOnce"> = { askBlocked: async () => ({ allow: true, run: 3 }), allowOnce: (_pane, run) => (allowed++, run === 3) }
  const app = routeApp(engine, fresh(["p1"]))
  expect((await app.inject({ method: "POST", url: DENIED_HOOK_ROUTE, payload: BODY })).statusCode).toBe(403)
  const post = () => app.inject({ method: "POST", url: DENIED_HOOK_ROUTE, headers: { "x-hook-token": "hook" }, payload: BODY })
  expect((await post()).json()).toEqual({ retry: true })
  expect(allowed).toBe(1)
  // The agent is gone from the fresh snapshot: nothing is changed.
  const gone = routeApp(engine, fresh([]))
  expect((await gone.inject({ method: "POST", url: DENIED_HOOK_ROUTE, headers: { "x-hook-token": "hook" }, payload: BODY })).json()).toEqual({ retry: false })
  expect(allowed).toBe(1)
})

test("the route: Deny, no card, or a guard that stays busy means no retry", async () => {
  const deny = routeApp({ askBlocked: async () => ({ allow: false, by: "owner", run: 1 }), allowOnce: () => true }, fresh(["p1"]))
  expect((await deny.inject({ method: "POST", url: DENIED_HOOK_ROUTE, headers: { "x-hook-token": "hook" }, payload: BODY })).json()).toEqual({ retry: false })
  const none = routeApp({ askBlocked: async () => null, allowOnce: () => true }, fresh(["p1"]))
  expect((await none.inject({ method: "POST", url: DENIED_HOOK_ROUTE, headers: { "x-hook-token": "hook" }, payload: BODY })).json()).toEqual({ retry: false })
  let tries = 0
  const busy = routeApp({ askBlocked: async () => ({ allow: true, run: 1 }), allowOnce: () => true }, async () => (tries++, { ok: false, error: "busy" }))
  expect((await busy.inject({ method: "POST", url: DENIED_HOOK_ROUTE, headers: { "x-hook-token": "hook" }, payload: BODY })).json()).toEqual({ retry: false })
  expect(tries).toBe(8)
})
