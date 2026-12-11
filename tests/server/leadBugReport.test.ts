import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { createBugReports, createRateLimit } from "../../src/server/core/bugReport.js"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import type { GhResult, GhRunner } from "../../src/server/core/gh.js"
import { runGit } from "../../src/server/core/git.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { createMemoryLeadDesk, type LeadDesk } from "../../src/server/lead/leadDesk.js"
import { createLeadDone } from "../../src/server/lead/leadDone.js"
import { memoryPeopleFiles, openPeople } from "../../src/server/lead/people.js"
import { createPermissionHost, type PrivateFiles } from "../../src/server/permissions/permissionHost.js"
import { PERMISSION_MCP_ROUTE } from "../../src/server/permissions/permissionMcp.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { memorySpaceDecisions } from "../../src/server/spaces/spaceDecisions.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"
import { fakeEngine, sampleSnapshot, type FakeEngine } from "./fakes.js"
import { sessionHeaders, TEST_HOST } from "./session.js"
import { makeTempDir } from "./tempDir.js"

// The lead's bug-report path, through the app: a fake gh and a fake engine only.

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const ISSUE = "https://github.com/athanbonis/got6/issues/12"
const NO_FILES: PrivateFiles = { write: () => undefined, remove: () => undefined, clear: () => undefined }
const ok = (stdout: string): GhResult => ({ code: 0, stdout, stderr: "", missing: false })

let engine: FakeEngine
let poller: Poller
let desk: LeadDesk
let requests: PermissionRequests
let host: ReturnType<typeof createPermissionHost>
let app: FastifyInstance
let calls: string[][]
let replies: GhResult[]
let root: string

beforeEach(async () => {
  const dir = await makeTempDir("got6-lead-bug-")
  root = path.join(dir, "Got6")
  calls = []
  replies = []
  const run: GhRunner = async (args) => {
    calls.push(args)
    return replies.shift() ?? ok("")
  }
  const bugReports = createBugReports({
    run,
    version: () => "v1",
    channel: () => "stable",
    osText: () => "test-os",
    repo: () => "athanbonis/got6",
    readLog: async () => "",
    limit: createRateLimit(5, 1000, () => 0),
    temp: async () => ({ path: "/tmp/fake/body.md", remove: async () => undefined }),
  })
  const store = await openStore(dir)
  engine = fakeEngine(sampleSnapshot())
  poller = createPoller(engine, store)
  await poller.tick()
  desk = createMemoryLeadDesk()
  requests = createPermissionRequests()
  let tokens = 0
  host = createPermissionHost({ requests, dir, url: () => `http://${TEST_HOST}${PERMISSION_MCP_ROUTE}`, files: NO_FILES, newToken: () => `run-token-${++tokens}` })
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({
    engine,
    store,
    poller,
    spaceHomes: await openSpaceHomes(dir),
    profile,
    sessionKey: KEY,
    hookToken: "t",
    webRoot: null,
    people: await openPeople(memoryPeopleFiles()),
    leadDesk: desk,
    leadDone: createLeadDone({ append: async () => undefined }),
    managed: { root, git: runGit },
    permissions: { endpoint: host, requests },
    subagents: createSubagentTracker(),
    decisions: memorySpaceDecisions(root),
    replies: { events: createMemoryEngineEvents() },
    bugReports,
  })
})
afterEach(async () => {
  requests.cancelAll()
  await app.close()
})

const call = (method: "GET" | "POST", url: string, payload?: unknown, extra: Record<string, string> = {}) => app.inject({ method, url, headers: { ...COOKIE, ...extra }, ...(payload === undefined ? {} : { payload: payload as object }) })
const mcp = (token: string, payload: unknown) => app.inject({ method: "POST", url: PERMISSION_MCP_ROUTE, headers: { host: TEST_HOST, "content-type": "application/json", authorization: `Bearer ${token}` }, payload: JSON.stringify(payload) })
const callTool = async (token: string, name: string, args: unknown) => (await mcp(token, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } })).json().result

async function leadToken(): Promise<string> {
  const started = await call("POST", "/api/lead-desk/start")
  const { workspaceId, paneId } = started.json()
  engine.snap?.agents.push({ paneId, tabId: "w1:t9", workspaceId, name: "Got6", agentType: "claude", status: "idle", sessionId: "s-lead", cwd: path.join(root, "spaces", "lead-desk") })
  await poller.tick()
  const channel = host.open(paneId, CLAUDE_HEADLESS.permissions, () => undefined)
  if (!channel?.token) throw new Error("no channel")
  return channel.token
}

// Drafts, then puts the card on Decisions; returns the draft id and the card id.
async function draftAndCard(token: string): Promise<{ draft: string; id: string }> {
  const drafted = await callTool(token, "draft_bug_report", { what: "Crash for jane@example.com", expected: "No crash" })
  expect(drafted.isError).toBeUndefined()
  const draft = /bug-[0-9a-f]{8}/.exec(drafted.content[0].text)?.[0] ?? ""
  expect(draft).not.toBe("")
  const decided = await callTool(token, "decide", { question: "File this bug report?", options: [{ label: "x", action: { kind: "file_bug", draft } }, { label: "No" }], pick: "No", why: "w", priority: "today" })
  expect(decided.isError).toBeUndefined()
  return { draft, id: desk.data().decisions[0]?.id ?? "" }
}

test("the draft tool shows the redacted report and files nothing", async () => {
  const token = await leadToken()
  const drafted = await callTool(token, "draft_bug_report", { what: "Crash for jane@example.com", expected: "" })
  expect(drafted.content[0].text).toContain("Nothing is filed")
  expect(drafted.content[0].text).not.toContain("jane")
  expect(calls).toHaveLength(0)
  expect((await callTool(token, "draft_bug_report", { what: " " })).isError).toBe(true)
})

test("a file_bug option needs a real draft; Got6 writes its label", async () => {
  const token = await leadToken()
  const missing = await callTool(token, "decide", { question: "File?", options: [{ label: "x", action: { kind: "file_bug", draft: "bug-00000000" } }, "No"], pick: "No", why: "w", priority: "today" })
  expect(missing.isError).toBe(true)
  const { draft } = await draftAndCard(token)
  expect(desk.data().decisions[0]?.options[0]).toBe(`File bug report ${draft}`)
  expect(calls).toHaveLength(0)
})

test("picking the card files the report once, with the same redaction", async () => {
  const token = await leadToken()
  const { id, draft } = await draftAndCard(token)
  const label = `File bug report ${draft}`
  replies.push(ok("Logged in"), ok(ISSUE))
  const answered = await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: label })
  expect(answered.statusCode).toBe(200)
  expect(answered.json().decision.applied).toBe("done")
  expect(calls.filter((args) => args[0] === "issue")).toHaveLength(1)
  expect(calls.flat().join(" ")).not.toContain("jane")
  // Answered once: a second pick is refused and nothing is filed again.
  expect((await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: label })).statusCode).toBe(409)
  expect(calls.filter((args) => args[0] === "issue")).toHaveLength(1)
})

test("a failed filing says failed; a draft that is gone says gone", async () => {
  const token = await leadToken()
  const { id, draft } = await draftAndCard(token)
  replies.push({ code: 1, stdout: "", stderr: "", missing: true })
  const answered = await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: `File bug report ${draft}` })
  expect(answered.json().decision.applied).toBe("failed")
})

test("a draft that is gone (pushed out by newer ones) says gone and files nothing", async () => {
  const token = await leadToken()
  const { id, draft } = await draftAndCard(token)
  for (let n = 0; n < 6; n++) await callTool(token, "draft_bug_report", { what: `other ${n}` })
  const answered = await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: `File bug report ${draft}` })
  expect(answered.json().decision.applied).toBe("gone")
  expect(calls).toHaveLength(0)
})

test("the lead's own call can't answer the card or file a report", async () => {
  const token = await leadToken()
  const { id } = await draftAndCard(token)
  expect((await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: "x" }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
  expect((await call("POST", "/api/bug-report/file", { what: "x", expected: "" }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
  expect(calls).toHaveLength(0)
})
