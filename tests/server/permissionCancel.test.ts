import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import { createPermissionHost, type PrivateFiles } from "../../src/server/permissions/permissionHost.js"
import { PERMISSION_MCP_ROUTE, type McpTool } from "../../src/server/permissions/permissionMcp.js"
import { registerPermissionRoutes } from "../../src/server/permissions/permissionRoutes.js"
import { createPermissionRequests, DENIED_CANCELLED, DENIED_TIMEOUT, type PermissionRequests } from "../../src/server/permissions/permissions.js"

const NO_FILES: PrivateFiles = { write: () => undefined, remove: () => undefined, clear: () => undefined }
const ASK = { toolName: "Run command", description: "node -e 0" }

test("a card whose signal aborts goes away, answers no, and a late Allow finds nothing", async () => {
  const requests = createPermissionRequests()
  const changes: number[] = []
  requests.onChange((_pane, waiting) => void changes.push(waiting))
  const stop = new AbortController()
  const outcome = requests.ask("p1", ASK, { signal: stop.signal })
  const [card] = requests.pending()
  expect(card).toBeDefined()
  stop.abort()
  expect(await outcome).toEqual({ allow: false, reason: DENIED_CANCELLED, by: "got6" })
  expect(requests.pending()).toEqual([])
  expect(requests.answer(card?.id ?? "", "allow")).toBe(false)
  expect(changes).toEqual([1, 0])
})

test("a signal that is already aborted shows no card at all", async () => {
  const requests = createPermissionRequests()
  const stop = new AbortController()
  stop.abort()
  expect(await requests.ask("p1", ASK, { signal: stop.signal })).toEqual({ allow: false, reason: DENIED_CANCELLED, by: "got6" })
  expect(requests.pending()).toEqual([])
})

test("an answer before the abort wins, and the abort after it does nothing", async () => {
  const requests = createPermissionRequests()
  const stop = new AbortController()
  const outcome = requests.ask("p1", ASK, { signal: stop.signal })
  expect(requests.answer(requests.pending()[0]?.id ?? "", "allow")).toBe(true)
  stop.abort()
  expect(await outcome).toMatchObject({ allow: true })
})

test("a card can have its own wait, and no answer in that time is a no", async () => {
  vi.useFakeTimers()
  try {
    const requests = createPermissionRequests({ timeoutMs: 600_000 })
    const outcome = requests.ask("p1", ASK, { timeoutMs: 1000 })
    await vi.advanceTimersByTimeAsync(999)
    expect(requests.pending()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(2)
    expect(await outcome).toEqual({ allow: false, reason: DENIED_TIMEOUT, by: "timeout" })
    expect(requests.pending()).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})

// The MCP route with a tool that asks the owner and records whether it was cancelled.
describe("the MCP route", () => {
  let dir: string
  let app: FastifyInstance
  let requests: PermissionRequests
  let url: string
  let aborted: boolean
  let finished: string | null

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "got6-permission-cancel-"))
    aborted = false
    finished = null
    requests = createPermissionRequests()
    const endpoint = createPermissionHost({ requests, dir, url: () => "http://127.0.0.1/mcp", files: NO_FILES, newToken: () => "run-token-1" })
    endpoint.open("p1", CLAUDE_HEADLESS.permissions ?? missing(), () => undefined)
    const tool: McpTool = {
      name: "ask_tool",
      description: "asks",
      inputSchema: { type: "object" },
      call: async (_args, context) => {
        const outcome = await requests.ask("p1", ASK, { ...(context === undefined ? {} : { signal: context.signal }) })
        aborted = context?.signal.aborted ?? false
        finished = outcome.allow ? "allow" : (outcome.reason ?? "deny")
        return { text: finished, isError: !outcome.allow }
      },
    }
    app = Fastify()
    registerPermissionRoutes(app, { endpoint, requests }, () => [tool])
    await app.listen({ host: "127.0.0.1", port: 0 })
    const address = app.server.address()
    url = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}${PERMISSION_MCP_ROUTE}`
  })
  afterEach(async () => {
    requests.cancelAll()
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })

  const post = (payload: unknown, signal?: AbortSignal): Promise<Response> =>
    fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer run-token-1" }, body: JSON.stringify(payload), ...(signal === undefined ? {} : { signal }) })
  const CALL = { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "ask_tool", arguments: {} } }

  test("an agent that drops the connection takes the card away, and a late Allow finds nothing", async () => {
    const drop = new AbortController()
    const pending = post(CALL, drop.signal).catch(() => null)
    await vi.waitFor(() => expect(requests.pending()).toHaveLength(1))
    const id = requests.pending()[0]?.id ?? ""
    drop.abort()
    await pending
    await vi.waitFor(() => expect(requests.pending()).toEqual([]))
    expect(requests.answer(id, "allow")).toBe(false)
    await vi.waitFor(() => expect(aborted).toBe(true))
  })

  test("a cancel notification for the call takes the card away", async () => {
    const pending = post(CALL)
    await vi.waitFor(() => expect(requests.pending()).toHaveLength(1))
    expect((await post({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 5 } })).status).toBe(202)
    await vi.waitFor(() => expect(requests.pending()).toEqual([]))
    await pending
    expect(aborted).toBe(true)
    expect(finished).toBe(DENIED_CANCELLED)
  })

  test("a cancel for another request id, or another token, leaves the card", async () => {
    const pending = post(CALL)
    await vi.waitFor(() => expect(requests.pending()).toHaveLength(1))
    await post({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 6 } })
    await post({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: "5" } })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(requests.pending()).toHaveLength(1)
    expect(requests.answer(requests.pending()[0]?.id ?? "", "allow")).toBe(true)
    expect((await (await pending).json() as { result: { content: { text: string }[] } }).result.content[0]?.text).toBe("allow")
    expect(aborted).toBe(false)
  })

  test("a call that is answered is not aborted after it ends", async () => {
    const pending = post(CALL)
    await vi.waitFor(() => expect(requests.pending()).toHaveLength(1))
    requests.answer(requests.pending()[0]?.id ?? "", "deny")
    expect((await pending).status).toBe(200)
    expect(aborted).toBe(false)
  })
})

function missing(): never {
  throw new Error("claude has no permission tool")
}
