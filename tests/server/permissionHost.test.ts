import path from "node:path"
import { expect, test } from "vitest"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import type { HeadlessPermissions } from "../../src/server/engine/headless.js"
import { createPermissionHost, UNREADABLE_REQUEST, type PrivateFiles } from "../../src/server/permissions/permissionHost.js"
import { createPermissionRequests, DENIED_STOPPED } from "../../src/server/permissions/permissions.js"

const PERMISSIONS: HeadlessPermissions = CLAUDE_HEADLESS.permissions ?? (() => { throw new Error("no permissions") })()

function setup(url: string | null = "http://127.0.0.1:4600/api/engine/permission-mcp") {
  const written = new Map<string, string>()
  const cleared: string[] = []
  const files: PrivateFiles = {
    write: (file, text) => void written.set(file, text),
    remove: (file) => void written.delete(file),
    clear: (dir) => void cleared.push(dir),
  }
  const requests = createPermissionRequests()
  let token = 0
  const host = createPermissionHost({ requests, dir: "/data", url: () => url, files, newToken: () => `token-${++token}`, timeoutMs: 1000 })
  return { host, requests, written, cleared }
}

test("leftover config files from an earlier start are cleared", () => {
  expect(setup().cleared).toEqual([path.join("/data", "engine-runs")])
})

test("each run gets its own token in a private config file; the token finds only that run", async () => {
  const { host, requests, written } = setup()
  const changes: number[] = []
  const channel = host.open("p1", PERMISSIONS, (waiting) => changes.push(waiting))
  const other = host.open("p2", PERMISSIONS, () => undefined)
  if (!channel || !other) throw new Error("no channel")
  expect(path.dirname(channel.configFile)).toBe(path.join("/data", "engine-runs"))
  const config = JSON.parse(written.get(channel.configFile) ?? "")
  expect(config.mcpServers.got6).toMatchObject({ headers: { Authorization: "Bearer ${GOT6_MCP_TOKEN}" }, timeout: 61000 })
  // The token is never on disk: not in either run's file, only handed out on the channel (for the run's environment).
  for (const text of written.values()) expect(text).not.toMatch(/token-\d/)
  expect(channel.token).toBe("token-1")
  expect(host.find("token-x")).toBeNull()
  expect(host.find("")).toBeNull()
  const call = host.find("token-1")
  if (!call) throw new Error("no call")
  const answer = call({ tool_name: "Bash", input: { command: "ls" } })
  expect(requests.pending()).toMatchObject([{ paneId: "p1", toolName: "Bash", description: "ls" }])
  expect(changes).toEqual([1])
  requests.answer(requests.pending()[0].id, "allow")
  expect(JSON.parse(await answer)).toEqual({ behavior: "allow" })
  expect(changes).toEqual([1, 0])
})

test("an unreadable request is denied without asking", async () => {
  const { host, requests } = setup()
  host.open("p1", PERMISSIONS, () => undefined)
  const call = host.find("token-1")
  expect(JSON.parse((await call?.({ nope: 1 })) ?? "")).toEqual({ behavior: "deny", message: UNREADABLE_REQUEST })
  expect(requests.pending()).toEqual([])
})

test("closing a channel denies what waits, removes the file and refuses the token", async () => {
  const { host, written } = setup()
  const channel = host.open("p1", PERMISSIONS, () => undefined)
  const answer = host.find("token-1")?.({ tool_name: "Bash", input: {} })
  channel?.close()
  channel?.close()
  expect(JSON.parse((await answer) ?? "")).toEqual({ behavior: "deny", message: DENIED_STOPPED })
  expect(written.size).toBe(0)
  expect(host.find("token-1")).toBeNull()
})

test("no channel before Got6 listens, or when the file cannot be written", () => {
  expect(setup(null).host.open("p1", PERMISSIONS, () => undefined)).toBeNull()
  const requests = createPermissionRequests()
  const failing: PrivateFiles = { write: () => { throw new Error("disk full") }, remove: () => undefined, clear: () => undefined }
  const host = createPermissionHost({ requests, dir: "/data", url: () => "http://127.0.0.1:1/x", files: failing })
  expect(host.open("p1", PERMISSIONS, () => undefined)).toBeNull()
})

test("each answer is told to the log, a failing log changes nothing; open tokens are listed so logs can hide them", async () => {
  const requests = createPermissionRequests()
  const answered: unknown[] = []
  let fail = false
  const host = createPermissionHost({
    requests,
    dir: "/data",
    url: () => "http://127.0.0.1:1/x",
    files: { write: () => undefined, remove: () => undefined, clear: () => undefined },
    newToken: () => "token-1",
    answered: (paneId, ask, outcome) => {
      if (fail) throw new Error("log failed")
      answered.push({ paneId, ask, outcome })
    },
  })
  const channel = host.open("p1", PERMISSIONS, () => undefined)
  expect(host.tokens()).toEqual(["token-1"])
  const call = host.find("token-1")
  if (!call) throw new Error("no call")
  const first = call({ tool_name: "Bash", input: { command: "ls" } })
  requests.answer(requests.pending()[0].id, "deny")
  await first
  expect(answered).toEqual([{ paneId: "p1", ask: { toolName: "Bash", description: "ls" }, outcome: { allow: false, reason: "The user denied this in Got6.", by: "owner" } }])
  fail = true
  const second = call({ tool_name: "Bash", input: { command: "pwd" } })
  requests.answer(requests.pending()[0].id, "allow")
  expect(JSON.parse(await second)).toEqual({ behavior: "allow" })
  channel?.close()
  expect(host.tokens()).toEqual([])
})
