import { openLeadEngineStore } from "../../src/server/settings/leadEngineStore.js"
import { leadFacts } from "../../src/server/settings/leadFacts.js"
import { existsSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import { NUDGE_TEXT } from "../../src/server/agentTools/stallWatch.js"
import { runGit } from "../../src/server/core/git.js"
import { createMemoryLeadDesk, type LeadDesk } from "../../src/server/lead/leadDesk.js"
import { createLeadDone } from "../../src/server/lead/leadDone.js"
import { createPermissionHost, type PrivateFiles } from "../../src/server/permissions/permissionHost.js"
import { createCommandRunner } from "../../src/server/lead/commandRunner.js"
import type { SearchRunner } from "../../src/server/lead/searchRunner.js"
import { PERMISSION_MCP_ROUTE } from "../../src/server/permissions/permissionMcp.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes, type SpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { memorySpaceDecisions } from "../../src/server/spaces/spaceDecisions.js"
import { messageSource, openStore, type Store } from "../../src/server/messages/store.js"
import { createSubagentTracker, type SubagentTracker } from "../../src/server/engine/subagents.js"
import { fakeEngine, type FakeEngine, fakeEvents, type FakeEvents, pushReply, sampleSnapshot } from "./fakes.js"
import { sessionHeaders, TEST_HOST } from "./session.js"
import { REPLY_INSTRUCTION } from "../../src/shared/types.js"
import { leadLimitsOf } from "../../src/server/lead/leadLimits.js"
import { makeTempDir } from "./tempDir.js"

// Lead desk, through the app: a fake engine only; no real agent starts.

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const NO_FILES: PrivateFiles = { write: () => undefined, remove: () => undefined, clear: () => undefined }

let dir: string
let root: string
let store: Store
let engine: FakeEngine
let poller: Poller
let memories: Map<string, string>
let desk: LeadDesk
let requests: PermissionRequests
let host: ReturnType<typeof createPermissionHost>
let app: FastifyInstance
let tokens: number
let subagents: SubagentTracker
let homes: SpaceHomes
let decisions: ReturnType<typeof memorySpaceDecisions>
let events: FakeEvents

beforeEach(async () => {
  dir = await makeTempDir("got6-lead-desk-")
  root = path.join(dir, "Got6")
  store = await openStore(dir)
  engine = fakeEngine(sampleSnapshot())
  poller = createPoller(engine, store)
  await poller.tick()
  memories = new Map()
  desk = createMemoryLeadDesk()
  requests = createPermissionRequests()
  tokens = 0
  subagents = createSubagentTracker()
  host = createPermissionHost({ requests, dir, url: () => `http://${TEST_HOST}${PERMISSION_MCP_ROUTE}`, files: NO_FILES, newToken: () => `run-token-${++tokens}` })
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  homes = await openSpaceHomes(dir)
  decisions = memorySpaceDecisions(root)
  events = fakeEvents()
  app = buildApp({ engine, store, poller, spaceHomes: homes, profile, sessionKey: KEY, hookToken: "t", webRoot: null, leadDesk: desk, leadMemory: async (id) => (id === null ? "" : (memories.get(id) ?? "")), leadDone: createLeadDone({ append: async () => undefined }), managed: { root, git: runGit }, permissions: { endpoint: host, requests }, subagents, decisions, replies: { events }, schedule: { initial: null, save: () => undefined } })
})
afterEach(async () => {
  requests.cancelAll()
  await app.close()
})

const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) => app.inject({ method, url, headers: COOKIE, ...(payload === undefined ? {} : { payload: payload as object }) })
const state = async () => (await call("GET", "/api/state")).json()
const mcp = (token: string, payload: unknown) => app.inject({ method: "POST", url: PERMISSION_MCP_ROUTE, headers: { host: TEST_HOST, "content-type": "application/json", authorization: `Bearer ${token}` }, payload: JSON.stringify(payload) })
const toolNames = async (token: string): Promise<string[]> => (await mcp(token, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json().result.tools.map((tool: { name: string }) => tool.name)
const callTool = async (token: string, name: string, args: unknown) => (await mcp(token, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } })).json().result

// Opens the desk for the first time, which starts the lead; the fake engine then lists it as the engine would.
async function startLead(): Promise<string> {
  const started = await call("POST", "/api/lead-desk/start")
  expect(started.statusCode).toBe(201)
  const { workspaceId, paneId } = started.json()
  engine.snap?.agents.push({ paneId, tabId: "w1:t9", workspaceId, name: "Got6", agentType: "claude", status: "idle", sessionId: "s-lead", cwd: path.join(root, "spaces", "lead-desk") })
  await poller.tick()
  return paneId
}

// beta shows an Allow / Deny: lead messages are held for it.
async function blockBeta(): Promise<void> {
  const beta = engine.snap?.agents.find((agent) => agent.paneId === "w1:p2")
  if (beta) beta.status = "blocked"
  await poller.tick()
}

function leadToken(paneId: string): string {
  const channel = host.open(paneId, CLAUDE_HEADLESS.permissions, () => undefined)
  if (!channel?.token) throw new Error("no channel")
  return channel.token
}

test("always there, but nothing is made or started until the owner first opens the desk", async () => {
  const empty = { workspaceId: null, paneId: null, paused: false, decisions: [], held: [], sets: [] }
  expect((await state()).leadDesk).toEqual(empty)
  expect((await call("GET", "/api/lead-desk")).json()).toEqual({ view: empty })
  expect((await call("PUT", "/api/lead-desk/enabled", { on: false })).statusCode).toBe(404)
  expect(await toolNames(leadToken("w1:p1"))).toEqual(["approve", "ask_owner", "attach_repo", "record_decision", "show_artifact", "report_steps"])
  expect(engine.workspaceCreates).toEqual([])
  expect(engine.starts).toEqual([])
  expect(desk.data().personId).toBeNull()
})

test("a run with no prompt tool (Codex) is listed the agent tools only, and can neither see nor call the lead's", async () => {
  const paneId = await startLead()
  const tokenOf = (pane: string): string => host.open(pane, null, () => undefined)?.token ?? ""
  const agentToken = tokenOf("w1:p1")
  expect(await toolNames(agentToken)).toEqual(["ask_owner", "attach_repo", "record_decision", "show_artifact", "report_steps"])
  for (const tool of ["status", "decide", "start_agent", "approve", "send_task"]) {
    const out = (await mcp(agentToken, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: tool, arguments: {} } })).json()
    expect(out.error?.message).toBe("Unknown tool")
  }
  // The lead's own token still gets its tools; only the desk's pane does.
  expect(await toolNames(tokenOf(paneId))).toContain("decide")
})

test("start makes the desk folder and starts the lead, once", async () => {
  const paneId = await startLead()
  const folder = path.join(root, "spaces", "lead-desk")
  expect(existsSync(path.join(folder, "SPACE.md"))).toBe(true)
  expect(engine.workspaceCreates).toEqual([["Lead desk", folder]])
  expect(engine.starts).toEqual([["Got6", "claude", paneId]])
  expect(desk.data().personId).toMatch(/^[a-f0-9]{12}$/)
  expect(leadLimitsOf(() => desk.data().paneId)(paneId)).toEqual({ mode: "ask", readOnly: true })
  const view = await state()
  expect(view.leadDesk).toEqual({ workspaceId: "w7", paneId, paused: false, decisions: [], held: [], sets: [] })
  expect(view.spaces.find((space: { id: string }) => space.id === "w7").leadDesk).toBe(true)
  expect(view.agents.find((agent: { paneId: string }) => agent.paneId === paneId)).toMatchObject({ deskLead: true, avatar: "star" })
  expect((await call("POST", "/api/lead-desk/start")).statusCode).toBe(409)
  expect(engine.starts).toHaveLength(1)
})

test("only the lead's run lists status, read_reply and decide; decide adds a card and a note in the target space", async () => {
  const paneId = await startLead()
  const other = leadToken("w1:p1")
  const token = leadToken(paneId)
  expect(await toolNames(other)).toEqual(["approve", "ask_owner", "attach_repo", "record_decision", "show_artifact", "report_steps"])
  expect(await toolNames(token)).toEqual(["approve", "status", "read_reply", "read_conversation", "decide", "withdraw", "annotate", "send_task", "ask_review", "cancel_queued", "start_agent", "end_agent", "create_space", "rename", "set_space_about", "group", "agent_setting", "acknowledge", "attach_repo", "detach_repo", "space_link", "delete_space", "schedule_job", "follow_up_job", "scheduled_jobs", "set_plan", "write_note", "react", "record_decision", "show_artifact"])
  await store.add({ kind: "reply", ...messageSource(sampleSnapshot().agents[0]!), text: "Tests pass.\nDetails.", transcriptPath: "" })
  const status = await callTool(token, "status", {})
  expect(status.content[0].text).toContain("- alpha [w1:p1] (claude, idle) · connectors: not reported yet · last reply")
  expect(status.content[0].text).not.toContain("Lead desk")
  expect((await callTool(token, "read_reply", { agent: "alpha" })).content[0].text).toContain("Tests pass.\nDetails.")
  expect((await callTool(token, "read_reply", { agent: "Got6" })).isError).toBe(true)
  const decided = await callTool(token, "decide", { title: "Merge alpha's PR?", options: ["Merge", "Wait"], pick: "Merge", why: "Green.", assumed: ["No migration."], priority: "blocking", agent: "alpha", pr: "#12" })
  expect(decided.isError).toBeUndefined()
  const after = await state()
  expect(after.leadDesk.decisions).toHaveLength(1)
  expect(after.leadDesk.decisions[0]).toMatchObject({ title: "Merge alpha's PR?", priority: "blocking", about: { workspaceId: "w1", agent: "alpha", pr: "#12" } })
  expect(after.notes.some((note: { workspaceId: string; text: string }) => note.workspaceId === "w1" && note.text === 'Got6 put "Merge alpha\'s PR?" on Decisions.')).toBe(true)
  expect((await callTool(token, "decide", { title: "x" })).isError).toBe(true)
})

test("answering records the choice and tells the lead once, its role text first", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  await callTool(token, "decide", { title: "Start a 4th agent?", options: ["Start", "Not now"], pick: "Not now", why: "Build is green.", priority: "today", space: "alpha" })
  const id = desk.data().decisions[0]?.id
  expect((await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 9, text: "x" })).statusCode).toBe(400)
  expect((await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 1 })).statusCode).toBe(400)
  expect((await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 1, text: "Start" })).statusCode).toBe(409)
  expect(engine.prompts).toHaveLength(0)
  const answered = await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 1, text: "Not now" })
  expect(answered.statusCode).toBe(200)
  expect(answered.json().told).toBe(true)
  expect(engine.prompts).toHaveLength(1)
  const [target, text] = engine.prompts[0]!
  expect(target).toBe(paneId)
  expect(text).toContain("You are Got6")
  expect(text).toContain("send_task")
  expect(text).toContain(`Card ${id} · your pick · "Not now"\nQ: Start a 4th agent? · alpha`)
  expect(text).not.toContain("send_task.\n")
  expect((await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: "Start" })).statusCode).toBe(409)
  expect(engine.prompts).toHaveLength(1)
  expect(desk.data().decisions[0]?.answer?.option).toBe(1)
})

test("an answer about an agent goes to it once as the owner's words, even in Auto mode and marked mine; the lead hears it was sent", async () => {
  const paneId = await startLead()
  await callTool(leadToken(paneId), "decide", { title: "Send the draft?", options: ["Send", "Hold"], pick: "Send", why: "w", priority: "today", agent: "alpha" })
  expect(desk.data().decisions[0]?.about.sessionId).toBe("s-1")
  expect((await call("PUT", "/api/agents/w1:p1/mine", { on: true, expectName: "alpha" })).statusCode).toBe(204)
  const id = desk.data().decisions[0]?.id
  const answered = await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 1, text: "Hold" })
  expect(answered.statusCode).toBe(200)
  expect(answered.json()).toMatchObject({ told: true, decision: { delivery: { state: "sent" } } })
  expect(engine.prompts.map(([pane]) => pane)).toEqual(["w1:p1", paneId])
  expect(engine.prompts[0]?.[1]).toContain('Decision "Send the draft?": Hold')
  expect(engine.prompts[1]?.[1]).toContain(`Card ${id} · not your pick · "Hold"\nQ: Send the draft? · alpha · alpha\nSent to alpha.`)
  // No message as the owner anywhere; the Done feed keeps a quiet line.
  expect((await call("GET", "/api/lead-desk/done")).json().entries).toEqual(expect.arrayContaining([expect.objectContaining({ tool: "answer", summary: "Decided: Hold · Send the draft?", result: "answered" })]))
  const after = await state()
  const prompt = after.messages.find((message: { kind: string; paneId: string }) => message.kind === "prompt" && message.paneId === "w1:p1")
  expect(prompt.lead).toBeUndefined()
  // The agent's copy is the owner's own message; the lead's is Got6's note.
  expect(prompt.source).toBeUndefined()
  expect(after.messages.find((message: { paneId: string }) => message.paneId === paneId)).toMatchObject({ source: "got6", noteKind: "answer" })
  expect(after.notes.some((note: { workspaceId: string; text: string }) => note.workspaceId === "w1" && note.text.startsWith('"Send the draft?"'))).toBe(false)
  await poller.tick()
  expect(engine.prompts).toHaveLength(2)
})

test("an answer for a busy agent waits on the card and goes once it takes messages, before the lead's queued message, paused or not", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect((await call("PUT", "/api/spaces/w1/permission-mode", { mode: "ask" })).statusCode).toBe(204)
  await callTool(token, "decide", { title: "Rebase first?", options: ["Rebase", "Merge"], pick: 0, why: "w", priority: "blocking", agent: "beta" })
  const id = desk.data().decisions[0]?.id
  const answered = await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: "Rebase" })
  expect(answered.json()).toMatchObject({ told: true, decision: { delivery: { state: "queued" } } })
  expect(engine.prompts.at(-1)?.[1]).toContain("Queued for beta; it goes when beta is free.")
  expect((await state()).notes.some((note: { workspaceId: string; text: string; leadAction?: boolean }) => note.text === '"Rebase first?": Rebase. Queued for beta; it goes when beta is free.' && note.leadAction === true)).toBe(true)
  expect((await callTool(token, "send_task", { agent: "beta", text: "Then push." })).content[0].text).toContain("queued")
  expect((await call("PUT", "/api/lead-desk/paused", { paused: true })).statusCode).toBe(204)
  const count = engine.prompts.length
  const beta = engine.snap?.agents.find((agent) => agent.paneId === "w1:p2")
  if (beta) beta.status = "idle"
  await poller.tick()
  await poller.tick()
  const toBeta = engine.prompts.slice(count).filter(([pane]) => pane === "w1:p2")
  expect(toBeta).toHaveLength(1)
  expect(toBeta[0]?.[1]).toContain('Decision "Rebase first?": Rebase')
  expect(desk.data().decisions[0]?.delivery?.state).toBe("sent")
  await call("PUT", "/api/lead-desk/paused", { paused: false })
  await poller.tick()
  await poller.tick()
  const later = engine.prompts.slice(count).filter(([pane]) => pane === "w1:p2")
  expect(later.map(([, text]) => text.includes("Got6 (lead): Then push."))).toEqual([false, true])
})

test("the agent gets the option's visible label, not the lead's reply; the lead's note quotes the reply", async () => {
  const paneId = await startLead()
  await callTool(leadToken(paneId), "decide", { question: "Merge PR #64?", options: [{ label: "I'll merge it", reply: "I'll merge it myself." }, "Ask for changes"], pick: 0, why: "Read the diff.", priority: "today", agent: "alpha" })
  const id = desk.data().decisions[0]?.id
  expect((await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: "I'll merge it" })).statusCode).toBe(200)
  expect(engine.prompts[0]).toEqual(["w1:p1", expect.stringContaining('Decision "Merge PR #64?": I\'ll merge it')])
  expect(engine.prompts[0]?.[1]).not.toContain("myself")
  expect(engine.prompts[1]?.[1]).toContain(`Card ${id} · your pick · "I'll merge it myself."`)
})

test("an answer for an agent that ended is not delivered; the owner can send it to the lead instead, once", async () => {
  const paneId = await startLead()
  await callTool(leadToken(paneId), "decide", { title: "Ship it?", options: ["Ship", "Hold"], pick: 0, why: "w", priority: "today", agent: "alpha" })
  const id = desk.data().decisions[0]?.id
  if (engine.snap) engine.snap.agents = engine.snap.agents.filter((agent) => agent.paneId !== "w1:p1")
  await poller.tick()
  const answered = await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 1, text: "Hold" })
  expect(answered.json()).toMatchObject({ decision: { delivery: { state: "dropped", why: "it ended" } } })
  expect(engine.prompts.map(([pane]) => pane)).toEqual([paneId])
  expect(engine.prompts[0]?.[1]).toContain("Not delivered to alpha: it ended.")
  const sent = await call("POST", `/api/lead-desk/decisions/${id}/to-lead`)
  expect(sent.statusCode).toBe(200)
  expect(engine.prompts.at(-1)?.[1]).toContain("It didn't reach alpha (it ended). Pass it on if it still matters.")
  expect(desk.data().decisions[0]?.delivery).toMatchObject({ state: "sent", viaLead: true })
  expect((await call("POST", `/api/lead-desk/decisions/${id}/to-lead`)).statusCode).toBe(409)
  expect(engine.prompts).toHaveLength(2)
})

test("an answer whose send may have arrived is never typed again; a refusal that passes goes back to waiting", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  await callTool(token, "decide", { title: "Q1?", options: ["A", "B"], pick: 0, why: "w", priority: "today", agent: "alpha" })
  await callTool(token, "decide", { title: "Q2?", options: ["A", "B"], pick: 0, why: "w", priority: "today", agent: "alpha" })
  const [first, second] = desk.data().decisions.map((decision) => decision.id)
  engine.promptResult = { ok: false, error: "failed", detail: "x" }
  expect((await call("POST", `/api/lead-desk/decisions/${first}/answer`, { option: 0, text: "A" })).statusCode).toBe(200)
  expect(desk.data().decisions.find((decision) => decision.id === first)?.delivery?.state).toBe("unsure")
  engine.promptResult = { ok: false, error: "agent_blocked", detail: "x" }
  const blocked = await call("POST", `/api/lead-desk/decisions/${second}/answer`, { option: 1, text: "B" })
  expect(blocked.json()).toMatchObject({ told: false, decision: { delivery: { state: "queued" } } })
  engine.promptResult = { ok: true }
  const before = engine.prompts.length
  await poller.tick()
  const toAlpha = engine.prompts.slice(before).filter(([pane]) => pane === "w1:p1").map(([, text]) => text)
  expect(toAlpha).toHaveLength(1)
  expect(toAlpha[0]).toContain('Decision "Q2?": B')
  // Unsure: never retried, but the owner may send it to the lead, which is told to check first.
  expect((await call("POST", `/api/lead-desk/decisions/${first}/retry`)).statusCode).toBe(409)
  expect((await call("POST", `/api/lead-desk/decisions/${first}/to-lead`)).statusCode).toBe(200)
  expect(engine.prompts.at(-1)).toEqual([paneId, expect.stringContaining("It may not have reached alpha. Check with alpha before passing it on.")])
  expect(engine.prompts.filter(([pane, text]) => pane === "w1:p1" && text.includes('"Q1?"'))).toHaveLength(1)
})

test("Retry puts a dropped answer back to wait; it goes once the agent is back in the same session", async () => {
  const paneId = await startLead()
  await callTool(leadToken(paneId), "decide", { title: "Ship it?", options: ["Ship", "Hold"], pick: 0, why: "w", priority: "today", agent: "alpha" })
  const id = desk.data().decisions[0]?.id
  const alpha = engine.snap?.agents.find((agent) => agent.paneId === "w1:p1")
  engine.promptResult = { ok: false, error: "not_found", detail: "x" }
  await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 1, text: "Hold" })
  expect(desk.data().decisions[0]?.delivery?.state).toBe("dropped")
  engine.promptResult = { ok: true }
  expect(alpha).toBeDefined()
  expect((await call("POST", `/api/lead-desk/decisions/${id}/retry`)).statusCode).toBe(204)
  expect(desk.data().decisions[0]?.delivery?.state).toBe("queued")
  await poller.tick()
  expect(desk.data().decisions[0]?.delivery?.state).toBe("sent")
  expect(engine.prompts.filter(([pane]) => pane === "w1:p1")).toHaveLength(2)
  expect((await call("POST", `/api/lead-desk/decisions/${id}/retry`)).statusCode).toBe(409)
})

test("a card's option can turn the space's lead switch on; Got6 labels it, applies it once and says so", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect((await callTool(token, "decide", { title: "Let the lead in?", options: [{ action: { kind: "merge", pr: "#1" } }, "No"], pick: 1, why: "w", priority: "today" })).isError).toBe(true)
  expect((await callTool(token, "decide", { title: "Let the lead in?", options: [{ action: { kind: "lead_messages", space: "nowhere", on: true } }, "No"], pick: 1, why: "w", priority: "today" })).isError).toBe(true)
  const decided = await callTool(token, "decide", { title: "Let the lead in?", options: [{ action: { kind: "lead_messages", space: "ALPHA", on: true } }, "Not now"], pick: 0, why: "w", priority: "today", space: "alpha" })
  expect(decided.isError).toBeUndefined()
  const card = desk.data().decisions[0]
  expect(card?.options).toEqual(["Let the lead message agents in alpha", "Not now"])
  expect(card?.actions).toEqual([{ kind: "lead_messages", workspaceId: "w1", space: "alpha", on: true }, null])
  // On when unset; the owner opted this space out.
  expect((await call("GET", "/api/spaces/w1/lead-messages")).json()).toEqual({ on: true })
  expect((await call("PUT", "/api/spaces/w1/lead-messages", { on: false })).statusCode).toBe(204)
  expect((await call("GET", "/api/spaces/w1/lead-messages")).json()).toEqual({ on: false })
  const answered = await call("POST", `/api/lead-desk/decisions/${card?.id}/answer`, { option: 0, text: "Let the lead message agents in alpha" })
  expect(answered.statusCode).toBe(200)
  expect(answered.json().decision.applied).toBe("done")
  expect((await call("GET", "/api/spaces/w1/lead-messages")).json()).toEqual({ on: true })
  expect(engine.prompts.at(-1)?.[1]).toContain("Done: Let the lead message agents in alpha.")
})

// A clone card as attach_repo describes it; git is faked, so nothing is cloned.
async function cloneCard(): Promise<{ token: string; id: string }> {
  await app.close()
  const git = async (_cwd: string, args: string[]) => {
    if (args[0] === "clone") await mkdir(path.join(args[args.length - 1] ?? "", ".git"), { recursive: true })
    return { code: 0, stdout: args[0] === "remote" ? "" : "ok", stderr: "" }
  }
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: homes, profile, sessionKey: KEY, hookToken: "t", webRoot: null, leadDesk: desk, leadDone: createLeadDone({ append: async () => undefined }), managed: { root, git }, permissions: { endpoint: host, requests }, subagents, decisions, replies: { events }, schedule: { initial: null, save: () => undefined } })
  const token = leadToken(await startLead())
  const decided = await callTool(token, "decide", { question: "Clone acme/api?", options: [{ label: "Clone it", action: { kind: "clone", repo: "acme/api" } }, { label: "No" }], pick: "Clone it", why: "w", priority: "today" })
  expect(decided.isError).toBeUndefined()
  return { token, id: desk.data().decisions[0]?.id ?? "" }
}

test("a clone card still works for plain folders; for a repo space attach_repo points to an attach_repo card instead", async () => {
  const { token, id } = await cloneCard()
  expect(desk.data().decisions[0]?.actions).toEqual([{ kind: "clone", repo: "acme/api" }, null])
  // alpha is a repo space here: no clone, no approval needed, the lead is told to use the attach_repo card action.
  const refused = await callTool(token, "attach_repo", { space: "alpha", repo: "acme/api" })
  expect(refused.content[0].text).toContain("repo space")
  expect(refused.content[0].text).toContain("attach_repo")
  const answered = await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: "Let the lead clone acme/api" })
  expect(answered.statusCode).toBe(200)
  expect(answered.json().decision.applied).toBe("done")
})

test("the lead's own call can't approve a clone card", async () => {
  const { token, id } = await cloneCard()
  const asLead = await app.inject({ method: "POST", url: `/api/lead-desk/decisions/${id}/answer`, headers: { ...COOKIE, "x-got6-lead": "1" }, payload: { option: 0, text: "Let the lead clone acme/api" } })
  expect(asLead.statusCode).toBe(403)
  expect(desk.data().decisions[0]?.answer).toBeNull()
  expect((await callTool(token, "attach_repo", { space: "alpha", repo: "acme/api" })).isError).toBe(true)
})

test("a mine action already set is a no-op and says so; a save failure reopens the card and types nothing", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  await callTool(token, "decide", { title: "Keep alpha yours?", options: [{ action: { kind: "mine", agent: "w1:p1" } }, "No"], pick: 0, why: "w", priority: "today" })
  await callTool(token, "decide", { title: "Lead in?", options: [{ action: { kind: "lead_messages", space: "alpha", on: true } }, "No"], pick: 0, why: "w", priority: "today" })
  const [mine, lead] = desk.data().decisions
  expect(mine?.options[0]).toBe("Mark alpha as mine")
  expect((await call("PUT", "/api/agents/w1:p1/mine", { on: true, expectName: "alpha" })).statusCode).toBe(204)
  const answered = await call("POST", `/api/lead-desk/decisions/${mine?.id}/answer`, { option: 0, text: "Mark alpha as mine" })
  expect(answered.json().decision.applied).toBe("already")
  expect(engine.prompts.at(-1)?.[1]).toContain("Already so: Mark alpha as mine. Nothing changed.")
  const count = engine.prompts.length
  homes.setLeadMessages = async () => {
    throw new Error("disk full")
  }
  const failed = await call("POST", `/api/lead-desk/decisions/${lead?.id}/answer`, { option: 0, text: "Let the lead message agents in alpha" })
  expect(failed.statusCode).toBe(500)
  expect(desk.data().decisions.find((decision) => decision.id === lead?.id)?.answer).toBeNull()
  expect(engine.prompts).toHaveLength(count)
})

test("dismiss closes a card without an answer and tells the lead once", async () => {
  const paneId = await startLead()
  await callTool(leadToken(paneId), "decide", { title: "Send the draft?", options: ["Send", "Hold"], pick: "Send", why: "w", priority: "today", agent: "alpha" })
  const id = desk.data().decisions[0]?.id
  const dismissed = await call("POST", `/api/lead-desk/decisions/${id}/dismiss`)
  expect(dismissed.statusCode).toBe(200)
  expect(dismissed.json()).toMatchObject({ told: true, decision: { answer: null, closed: { how: "dismissed" } } })
  expect(engine.prompts).toHaveLength(1)
  expect(engine.prompts[0]?.[1]).toContain("Dismissed: Send the draft?")
  expect((await call("POST", `/api/lead-desk/decisions/${id}/dismiss`)).statusCode).toBe(409)
  expect((await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: "Send" })).statusCode).toBe(409)
  expect((await call("POST", "/api/lead-desk/decisions/nope/dismiss")).statusCode).toBe(404)
  expect(engine.prompts).toHaveLength(1)
  expect((await state()).leadDesk.decisions[0]).toMatchObject({ closed: { how: "dismissed" } })
})

test("dismiss with the lead stopped leaves a desk note; a refused send leaves the card open", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  await callTool(token, "decide", { title: "Q1?", options: ["A", "B"], pick: 0, why: "w", priority: "whenever" })
  await callTool(token, "decide", { title: "Q2?", options: ["A", "B"], pick: 0, why: "w", priority: "whenever" })
  const [first, second] = desk.data().decisions.map((decision) => decision.id)
  engine.promptResult = { ok: false, error: "agent_blocked", detail: "x" }
  expect((await call("POST", `/api/lead-desk/decisions/${first}/dismiss`)).statusCode).toBe(409)
  expect(desk.data().decisions[0]?.closed).toBeUndefined()
  if (engine.snap) engine.snap.agents = engine.snap.agents.filter((agent) => agent.paneId !== paneId)
  await poller.tick()
  const dismissed = await call("POST", `/api/lead-desk/decisions/${second}/dismiss`)
  expect(dismissed.statusCode).toBe(200)
  expect(dismissed.json().told).toBe(false)
  expect((await state()).notes.some((note: { workspaceId: string; text: string }) => note.workspaceId === "w7" && note.text === "Dismissed: Q2?\nThe lead isn't running, so it wasn't told.")).toBe(true)
})

test("withdraw closes the lead's own open card with a note in the target space; status lists open cards and open questions", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  const decided = await callTool(token, "decide", { title: "Send the draft?", options: ["Send", "Hold"], pick: "Send", why: "w", priority: "today", agent: "alpha" })
  const id = desk.data().decisions[0]?.id ?? ""
  expect(decided.content[0].text).toContain(`Card ${id} added.`)
  const ask = await store.add({ kind: "reply", ...messageSource(sampleSnapshot().agents[0]!), text: "Draft ready. Send it?", transcriptPath: "" })
  const status = (await callTool(token, "status", {})).content[0].text
  expect(status).toContain(`- ${id} (today): Send the draft? · alpha · alpha`)
  expect(status).toContain("alpha in alpha: a question in its last reply")
  await store.addReaction(ask.id, "✅")
  expect((await callTool(token, "status", {})).content[0].text).toContain("Needs the owner: nobody")
  expect(await toolNames(token)).toContain("withdraw")
  expect((await callTool(token, "withdraw", { cardId: id, reason: "Owner sent it from Slack." })).isError).toBeUndefined()
  expect(desk.data().decisions[0]?.closed).toMatchObject({ how: "withdrawn", reason: "Owner sent it from Slack." })
  expect((await state()).notes.some((note: { workspaceId: string; text: string }) => note.workspaceId === "w1" && note.text === 'Got6 withdrew "Send the draft?": Owner sent it from Slack.')).toBe(true)
  expect((await callTool(token, "withdraw", { cardId: id, reason: "again" })).isError).toBe(true)
  expect(engine.prompts).toHaveLength(0)
})

test("dismissing or withdrawing an agent's card tells that agent once; a busy one gets it when free", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  const alpha = leadToken("w1:p1")
  const beta = leadToken("w1:p2")
  await callTool(alpha, "ask_owner", { title: "Which database?", options: ["Postgres", "SQLite"], priority: "today" })
  await callTool(alpha, "ask_owner", { title: "Add tests?", options: ["Yes", "No"], priority: "today" })
  await callTool(beta, "ask_owner", { title: "Rebase?", options: ["Yes", "No"], priority: "today" })
  const [db, tests, rebase] = desk.data().decisions.map((decision) => decision.id)
  const count = engine.prompts.length
  const dismissed = await call("POST", `/api/lead-desk/decisions/${db}/dismiss`)
  expect(dismissed.json()).toMatchObject({ told: true, decision: { closed: { how: "dismissed" }, delivery: { state: "sent" } } })
  const sent = engine.prompts.slice(count)
  expect(sent.map(([pane]) => pane)).toEqual(["w1:p1", paneId])
  expect(sent[0]?.[1]).toContain('Decision "Which database?": dismissed by the owner — use your judgement.')
  expect(sent[1]?.[1]).toContain("Dismissed: Which database?\nSent to alpha.")
  expect((await callTool(token, "withdraw", { cardId: tests, reason: "Covered by CI." })).content[0].text).toBe(`Card ${tests} withdrawn. Sent to alpha.`)
  expect(engine.prompts.at(-1)).toEqual(["w1:p1", expect.stringContaining('Decision "Add tests?": withdrawn by the lead — use your judgement.')])
  expect((await call("POST", `/api/lead-desk/decisions/${rebase}/dismiss`)).json().decision.delivery.state).toBe("queued")
  const before = engine.prompts.length
  await poller.tick()
  expect(engine.prompts.slice(before).filter(([pane]) => pane === "w1:p2")).toHaveLength(0)
  const busy = engine.snap?.agents.find((agent) => agent.paneId === "w1:p2")
  if (busy) busy.status = "idle"
  await poller.tick()
  await poller.tick()
  const toBeta = engine.prompts.slice(before).filter(([pane]) => pane === "w1:p2")
  expect(toBeta.map(([, text]) => text.includes('Decision "Rebase?": dismissed by the owner'))).toEqual([true])
  expect(desk.data().decisions.find((decision) => decision.id === rebase)?.delivery?.state).toBe("sent")
})

test("the Done feed lists what the lead changed, newest first, with targets and undo hints", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect((await call("GET", "/api/lead-desk/done")).json()).toEqual({ entries: [] })
  expect((await call("PUT", "/api/spaces/w1/permission-mode", { mode: "ask" })).statusCode).toBe(204)
  await callTool(token, "send_task", { agent: "alpha", text: "Write the tests." })
  await blockBeta()
  await callTool(token, "send_task", { agent: "beta", text: "Then push." })
  await callTool(token, "cancel_queued", { agent: "beta" })
  await callTool(token, "decide", { title: "Ship?", options: ["Ship", "Hold"], pick: 0, why: "w", priority: "today", agent: "alpha" })
  const id = desk.data().decisions[0]?.id
  await callTool(token, "status", {})
  const entries = (await call("GET", "/api/lead-desk/done")).json().entries
  expect(entries.map((entry: { tool: string; result: string }) => `${entry.tool}:${entry.result}`)).toEqual(["decide:added", "cancel_queued:cancelled", "send_task:queued", "send_task:sent"])
  expect(entries[0]).toMatchObject({ undo: `withdraw ${id}`, targets: [{ kind: "card", id }, { kind: "agent", id: "w1:p1", name: "alpha", workspaceId: "w1" }] })
  expect(entries[2]).toMatchObject({ undo: "cancel_queued beta index 1" })
  expect(entries[3].summary).toBe('Sent to alpha in alpha: "Write the tests."')
})

test("send_task reaches a working Claude agent mid-turn, once, stored as queued; a blocked one holds it", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect((await call("PUT", "/api/spaces/w1/permission-mode", { mode: "ask" })).statusCode).toBe(204)
  expect((await callTool(token, "send_task", { agent: "beta", text: "Also update the docs." })).content[0].text).toContain("Sent to beta")
  expect(engine.prompts.filter(([pane]) => pane === "w1:p2")).toHaveLength(1)
  const stored = (await state()).messages.filter((message: { kind: string; paneId: string }) => message.kind === "prompt" && message.paneId === "w1:p2")
  expect(stored).toMatchObject([{ queued: true, lead: "Got6" }])
  const beta = engine.snap?.agents.find((agent) => agent.paneId === "w1:p2")
  if (beta) beta.status = "blocked"
  await poller.tick()
  expect((await callTool(token, "send_task", { agent: "beta", text: "Then push." })).content[0].text).toContain("held as #1")
  await poller.tick()
  expect(engine.prompts.filter(([pane]) => pane === "w1:p2")).toHaveLength(1)
  if (beta) beta.status = "working"
  await poller.tick()
  await poller.tick()
  expect(engine.prompts.filter(([pane]) => pane === "w1:p2").map(([, text]) => text.includes("Then push."))).toEqual([false, true])
})

test("the runaway guard pauses the lead at 60 sends and puts up a Blocking card that resumes it", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect((await call("PUT", "/api/spaces/w1/permission-mode", { mode: "ask" })).statusCode).toBe(204)
  engine.snap?.agents.push({ paneId: "w1:p4", tabId: "w1:t4", workspaceId: "w1", name: "delta", agentType: "claude", status: "idle", sessionId: "s-4", cwd: "C:/work/delta" })
  await poller.tick()
  for (const agent of ["alpha", "beta", "delta"]) for (let index = 0; index < 20; index++) expect((await callTool(token, "send_task", { agent, text: `t${index}` })).isError).toBeUndefined()
  const count = engine.prompts.length
  const runaway = await callTool(token, "send_task", { agent: "alpha", text: "x" })
  expect(runaway.content[0].text).toContain("Runaway guard: 60 sends in 10 minutes.")
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(desk.data().paused).toBe(true)
  const card = desk.data().decisions.find((decision) => decision.priority === "blocking")
  expect(card).toMatchObject({ options: ["Resume the lead", "Keep it paused"], actions: [{ kind: "resume_lead" }, null] })
  expect((await callTool(token, "send_task", { agent: "alpha", text: "x" })).content[0].text).toContain("paused")
  expect((await call("POST", `/api/lead-desk/decisions/${card?.id}/answer`, { option: 0, text: "Resume the lead" })).statusCode).toBe(200)
  expect(desk.data().paused).toBe(false)
  expect((await callTool(token, "send_task", { agent: "alpha", text: "back" })).content[0].text).toContain("Sent to alpha")
  expect(engine.prompts.length).toBeGreaterThan(count)
})

test("a refused send leaves the card open to answer again", async () => {
  const paneId = await startLead()
  await callTool(leadToken(paneId), "decide", { title: "Q?", options: ["A", "B"], pick: 0, why: "w", priority: "whenever" })
  const id = desk.data().decisions[0]?.id
  engine.promptResult = { ok: false, error: "agent_blocked", detail: "x" }
  expect((await call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: "A" })).statusCode).toBe(409)
  expect(desk.data().decisions[0]?.answer).toBeNull()
})

test("paused, the lead's tools refuse and its run stops", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect((await call("PUT", "/api/lead-desk/paused", { paused: true })).statusCode).toBe(204)
  expect(engine.stops).toEqual([paneId])
  expect((await callTool(token, "status", {})).isError).toBe(true)
  expect((await state()).leadDesk.paused).toBe(true)
  await call("PUT", "/api/lead-desk/paused", { paused: false })
  expect((await callTool(token, "status", {})).isError).toBeUndefined()
  expect(engine.stops).toEqual([paneId])
})

test("an old saved lead id is kept and its memory reaches the role text", async () => {
  await desk.setDesk({ personId: "abc123abc123" })
  memories.set("abc123abc123", "Prefers small PRs.")
  listLead()
  expect((await call("POST", "/api/lead-desk/job", { text: "Do it.", workspaceId: "w1" })).statusCode).toBe(200)
  expect(desk.data().personId).toBe("abc123abc123")
  expect(engine.prompts[0]?.[1]).toContain("Prefers small PRs.")
})

test("no saved memory means no memory part and no error", async () => {
  await desk.setDesk({ personId: "abc123abc123" })
  listLead()
  expect((await call("POST", "/api/lead-desk/job", { text: "Do it.", workspaceId: "w1" })).statusCode).toBe(200)
  expect(engine.prompts[0]?.[1]).not.toContain("Prefers")
})

test("pause waits its turn under the shared guard", async () => {
  const paneId = await startLead()
  await callTool(leadToken(paneId), "decide", { title: "Q?", options: ["A", "B"], pick: 0, why: "w", priority: "whenever" })
  const id = desk.data().decisions[0]?.id
  let open = (): void => undefined
  engine.promptGate = new Promise<void>((resolve) => {
    open = resolve
  })
  // The answer holds the guard while its send waits.
  const answering = call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: "A" })
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect((await call("PUT", "/api/lead-desk/paused", { paused: true })).statusCode).toBe(409)
  expect(engine.stops).toEqual([])
  open()
  expect((await answering).statusCode).toBe(200)
  expect((await call("PUT", "/api/lead-desk/paused", { paused: true })).statusCode).toBe(204)
})

test("send_task reaches an idle agent once, marked as from the lead in its chat, with a line in the desk", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  // The space runs in Auto mode (the default) and opted out: refused until the owner lets the lead message agents there.
  expect((await call("GET", "/api/spaces/w1/lead-messages")).json()).toEqual({ on: true })
  expect((await call("PUT", "/api/spaces/w1/lead-messages", { on: false })).statusCode).toBe(204)
  const auto = await callTool(token, "send_task", { agent: "w1:p1", text: "Run the tests." })
  expect(auto.content[0].text).toBe("That agent runs in Auto mode in a space that opted out of lead messages; put it on Decisions instead.")
  expect(engine.prompts).toHaveLength(0)
  expect((await call("GET", "/api/spaces/w1/lead-messages")).json()).toEqual({ on: false })
  expect((await call("PUT", "/api/spaces/w1/lead-messages", { on: "yes" })).statusCode).toBe(400)
  expect((await call("PUT", "/api/spaces/w1/lead-messages", { on: true })).statusCode).toBe(204)
  expect((await callTool(token, "status", {})).content[0].text).toContain("## alpha (lead may message auto-mode agents: yes)")
  const sent = await callTool(token, "send_task", { agent: "w1:p1", text: "Run the tests." })
  expect(sent.isError).toBeUndefined()
  expect(engine.prompts).toHaveLength(1)
  expect(engine.prompts[0]?.[0]).toBe("w1:p1")
  expect(engine.prompts[0]?.[1]).toContain("Got6 (lead): Run the tests.")
  const after = await state()
  const prompt = after.messages.find((message: { kind: string; paneId: string }) => message.kind === "prompt" && message.paneId === "w1:p1")
  expect(prompt).toMatchObject({ text: "Got6 (lead): Run the tests.", lead: "Got6" })
  expect(after.notes.some((note: { workspaceId: string; text: string }) => note.workspaceId === "w7" && note.text === 'Sent to alpha in alpha: "Run the tests."')).toBe(true)
  // The desk's lead and unknown agents get nothing.
  expect((await callTool(token, "send_task", { agent: paneId, text: "x" })).isError).toBe(true)
  expect((await callTool(token, "send_task", { agent: "nobody", text: "x" })).isError).toBe(true)
  expect(engine.prompts).toHaveLength(1)
})

test("send_task to a busy agent queues it, shown in its chat, sent once when it goes idle", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect((await call("PUT", "/api/spaces/w1/permission-mode", { mode: "ask" })).statusCode).toBe(204)
  // beta waits on an Allow / Deny.
  await blockBeta()
  const queued = await callTool(token, "send_task", { agent: "beta", text: "Then rebase." })
  expect(queued.isError).toBeUndefined()
  expect(queued.content[0].text).toContain("held as #1")
  expect((await state()).agents.find((agent: { paneId: string }) => agent.paneId === "w1:p2").leadQueued).toMatchObject({ text: "Then rebase." })
  expect((await callTool(token, "status", {})).content[0].text).toContain('Queued messages: 1\n- beta #1 in alpha')
  await poller.tick()
  expect(engine.prompts).toHaveLength(0)
  const beta = engine.snap?.agents.find((agent) => agent.paneId === "w1:p2")
  if (beta) beta.status = "idle"
  await poller.tick()
  await poller.tick()
  expect(engine.prompts).toHaveLength(1)
  expect(engine.prompts[0]?.[0]).toBe("w1:p2")
  expect(engine.prompts[0]?.[1]).toContain("Got6 (lead): Then rebase.")
  expect((await state()).agents.find((agent: { paneId: string }) => agent.paneId === "w1:p2").leadQueued).toBeUndefined()
})

test("a queued message goes once the agent's turn ends, even while a background helper runs", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect((await call("PUT", "/api/spaces/w1/permission-mode", { mode: "ask" })).statusCode).toBe(204)
  await blockBeta()
  expect((await callTool(token, "send_task", { agent: "beta", text: "Then rebase." })).content[0].text).toContain("held as #1")
  const beta = engine.snap?.agents.find((agent) => agent.paneId === "w1:p2")
  if (!beta) throw new Error("no beta")
  subagents.started(beta.paneId, beta.sessionId, "helper-1", "general-purpose", Date.now())
  beta.status = "idle"
  await poller.tick()
  expect(engine.prompts).toHaveLength(1)
  expect(engine.prompts[0]?.[1]).toContain("Got6 (lead): Then rebase.")
  // An idle agent with a helper running takes a task directly too.
  expect((await callTool(token, "send_task", { agent: "beta", text: "And push." })).content[0].text).toContain("Sent to beta")
})

test("cancel_queued drops the queued message before it is sent", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect((await call("PUT", "/api/spaces/w1/permission-mode", { mode: "ask" })).statusCode).toBe(204)
  await blockBeta()
  await callTool(token, "send_task", { agent: "beta", text: "x" })
  expect((await callTool(token, "cancel_queued", { agent: "beta", index: 0 })).isError).toBe(true)
  expect((await callTool(token, "cancel_queued", { agent: "beta" })).content[0].text).toBe("Cancelled all 1 held for beta. Nothing of it was sent.")
  expect((await callTool(token, "cancel_queued", { agent: "beta" })).isError).toBe(true)
  const beta = engine.snap?.agents.find((agent) => agent.paneId === "w1:p2")
  if (beta) beta.status = "idle"
  await poller.tick()
  expect(engine.prompts).toHaveLength(0)
})

test("an agent marked mine is read only to the lead; the switch checks the name and waits for the guard", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect((await call("PUT", "/api/spaces/w1/permission-mode", { mode: "ask" })).statusCode).toBe(204)
  expect((await call("PUT", "/api/agents/w1:p1/mine", { on: true, expectName: "someone" })).statusCode).toBe(409)
  expect((await call("PUT", "/api/agents/w1:p1/mine", { on: "yes", expectName: "alpha" })).statusCode).toBe(400)
  expect((await call("PUT", "/api/agents/w1:p1/mine", { on: true, expectName: "alpha" })).statusCode).toBe(204)
  expect((await state()).agents.find((agent: { paneId: string }) => agent.paneId === "w1:p1").mine).toBe(true)
  expect((await callTool(token, "status", {})).content[0].text).toContain("mine (read only)")
  const refused = await callTool(token, "send_task", { agent: "alpha", text: "Run the tests." })
  expect(refused.isError).toBe(true)
  expect(refused.content[0].text).toBe("alpha is marked mine by the owner; put it on Decisions.")
  expect((await callTool(token, "ask_review", { agent: "alpha", about: "#3" })).isError).toBe(true)
  expect(engine.prompts).toHaveLength(0)
  expect((await call("PUT", "/api/agents/w1:p1/mine", { on: false, expectName: "alpha" })).statusCode).toBe(204)
  expect((await state()).agents.find((agent: { paneId: string }) => agent.paneId === "w1:p1").mine).toBeUndefined()
  expect((await callTool(token, "ask_review", { agent: "alpha", about: "#3", note: "Auth." })).isError).toBeUndefined()
  expect(engine.prompts[0]?.[1]).toContain("Got6 (lead): Please review PR #3.")
})

test("a reply from an agent the lead tasked wakes the lead with one short line, once", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect((await call("PUT", "/api/spaces/w1/permission-mode", { mode: "ask" })).statusCode).toBe(204)
  expect((await callTool(token, "send_task", { agent: "alpha", text: "Run the tests." })).isError).toBeUndefined()
  await store.add({ kind: "reply", ...messageSource(sampleSnapshot().agents[1]!), text: "Not tasked.", transcriptPath: "" })
  await poller.tick()
  expect(engine.prompts).toHaveLength(1)
  await store.add({ kind: "reply", ...messageSource(sampleSnapshot().agents[0]!), text: "Tests pass.\n\nDigest:\nstatus: done\nPR: none\ntests: ok\nchanged: none\nopen question: none", transcriptPath: "" })
  await poller.tick()
  await poller.tick()
  expect(engine.prompts).toHaveLength(2)
  expect(engine.prompts[1]?.[0]).toBe(paneId)
  expect(engine.prompts[1]?.[1]).toContain("alpha replied:\nstatus: done\nPR: none")
  expect(engine.prompts[1]?.[1]).toContain("read_reply only if you need a full reply.")
})

test("an agent idle with open steps that asks nothing gets one nudge; a second stall wakes the lead, never a second nudge", async () => {
  const paneId = await startLead()
  await store.setManaged("w1:p1")
  // Waits until the reply is stored, then lets the poller decide on it; timing alone is flaky under load.
  const replyAndTick = async (text: string) => {
    await pushReply(events, "w1:p1", text, "s-1")
    await vi.waitFor(() => expect(store.all().some((message) => message.kind === "reply" && message.text === text)).toBe(true))
    await poller.tick()
    await poller.tick()
  }
  events.push({ kind: "todos", paneId: "w1:p1", sessionId: "s-1", open: 3 })
  await replyAndTick("Step one done.")
  const nudges = () => engine.prompts.filter(([pane, text]) => pane === "w1:p1" && text.includes(NUDGE_TEXT))
  const wakes = () => engine.prompts.filter(([pane, text]) => pane === paneId && text.includes("alpha stopped twice with 3 open steps"))
  expect(nudges()).toHaveLength(1)
  expect(wakes()).toHaveLength(0)
  await replyAndTick("Looked at step two.")
  expect(nudges()).toHaveLength(1)
  expect(wakes()).toHaveLength(1)
  await replyAndTick("Still here.")
  expect(nudges()).toHaveLength(1)
  expect(wakes()).toHaveLength(1)
  const done = (await call("GET", "/api/lead-desk/done")).json().entries.map((entry: { summary: string }) => entry.summary)
  expect(done).toEqual(expect.arrayContaining(["Nudged alpha to continue (3 open steps)", "alpha stalled again; woke the lead"]))
})

test("paused, send_task refuses and sends nothing", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect((await call("PUT", "/api/lead-desk/paused", { paused: true })).statusCode).toBe(204)
  expect((await callTool(token, "send_task", { agent: "alpha", text: "x" })).isError).toBe(true)
  expect(engine.prompts).toHaveLength(0)
})

// The w1 agents work in a real folder, so the start route finds the space's home.
async function realHome(): Promise<void> {
  const home = await makeTempDir("got6-lead-home-")
  for (const agent of engine.snap?.agents ?? []) if (agent.workspaceId === "w1") agent.cwd = home
  await poller.tick()
}

// Each start lists its agent, idle, as the engine would.
function listStarts(): void {
  let next = 10
  engine.startAgent = async (name, kind, paneId) => {
    engine.starts.push([name, kind, paneId])
    engine.snap?.agents.push({ paneId, tabId: `w1:t${paneId}`, workspaceId: "w1", name, agentType: kind, status: "idle", sessionId: `s-${paneId}`, cwd: engine.snap.agents[0]?.cwd ?? "" })
    next++
    engine.createResult = { ok: true, tabId: `w1:t${next}`, paneId: `w1:p${next}` }
    return { ok: true }
  }
  engine.createResult = { ok: true, tabId: "w1:t10", paneId: "w1:p10" }
}

test("start_agent starts an agent through the start route, sends its task once and is listed in status", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  await realHome()
  listStarts()
  expect((await call("PUT", "/api/spaces/w1/permission-mode", { mode: "ask" })).statusCode).toBe(204)
  const started = await callTool(token, "start_agent", { space: "alpha", task: "Fix the login bug." })
  expect(started.isError).toBeUndefined()
  expect(started.content[0].text).toContain("Started fix-the-login-bug [w1:p10] in alpha (claude). 1 of 6 agents you started.")
  expect(engine.starts.at(-1)).toEqual(["fix-the-login-bug", "claude", "w1:p10"])
  expect(engine.prompts).toHaveLength(1)
  expect(engine.prompts[0]?.[0]).toBe("w1:p10")
  expect(engine.prompts[0]?.[1]).toContain("Got6 (lead): Fix the login bug.")
  expect(desk.data().started).toMatchObject([{ paneId: "w1:p10", workspaceId: "w1", name: "fix-the-login-bug" }])
  const status = (await callTool(token, "status", {})).content[0].text
  expect(status).toContain("Agents you started: 1 of 6 (fix-the-login-bug)")
  expect(status).toContain("- fix-the-login-bug [w1:p10] (claude, idle) · started by you")
  expect((await callTool(token, "start_agent", { space: "nowhere" })).isError).toBe(true)
  expect((await callTool(token, "start_agent", { space: "Lead desk" })).isError).toBe(true)
})

test("start_agent stops at 6 live agents the lead started; ending one frees a place", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  await realHome()
  listStarts()
  const names = ["one", "two", "three", "five", "six", "seven"]
  for (const name of names) expect((await callTool(token, "start_agent", { space: "alpha", name })).isError).toBeUndefined()
  const refused = await callTool(token, "start_agent", { space: "alpha", name: "four" })
  expect(refused.isError).toBe(true)
  expect(refused.content[0].text).toContain(`You already have 6 agents you started (${names.join(", ")}).`)
  expect(engine.starts.map((start) => start[0])).toEqual(["Got6", ...names])
  const ended = await callTool(token, "end_agent", { agent: "two" })
  expect(ended.isError).toBeUndefined()
  expect(ended.content[0].text).toContain("Ended two in alpha.")
  expect(engine.closes).toEqual(["w1:tw1:p11"])
  if (engine.snap) engine.snap.agents = engine.snap.agents.filter((agent) => agent.name !== "two")
  await poller.tick()
  expect(desk.data().started.map((entry) => entry.name)).toEqual(["one", "three", "five", "six", "seven"])
  expect((await callTool(token, "start_agent", { space: "alpha", name: "four" })).isError).toBeUndefined()
})

test("end_agent ends an idle agent the lead didn't start; refuses ones marked mine, busy ones and itself", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  await realHome()
  listStarts()
  expect((await callTool(token, "start_agent", { space: "alpha", name: "helper" })).isError).toBeUndefined()
  expect((await call("PUT", "/api/agents/w1:p10/mine", { on: true, expectName: "helper" })).statusCode).toBe(204)
  expect((await callTool(token, "end_agent", { agent: "helper" })).content[0].text).toBe("helper is marked mine by the owner; put it on Decisions.")
  expect((await call("PUT", "/api/agents/w1:p10/mine", { on: false, expectName: "helper" })).statusCode).toBe(204)
  const helper = engine.snap?.agents.find((agent) => agent.paneId === "w1:p10")
  if (helper) helper.status = "working"
  await poller.tick()
  expect((await callTool(token, "end_agent", { agent: "helper" })).content[0].text).toContain("helper is working")
  expect(engine.closes).toEqual([])
  expect((await callTool(token, "end_agent", { agent: paneId })).isError).toBe(true)
  const notYours = await callTool(token, "end_agent", { agent: "alpha" })
  expect(notYours.content[0].text).toContain("Ended alpha in alpha.")
  expect(engine.closes).toHaveLength(1)
})

test("end_agent waits its turn under the shared guard and ends nothing while it is held", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  await realHome()
  listStarts()
  expect((await callTool(token, "start_agent", { space: "alpha", name: "helper" })).isError).toBeUndefined()
  await callTool(token, "decide", { title: "Q?", options: ["A", "B"], pick: 0, why: "w", priority: "whenever" })
  const id = desk.data().decisions[0]?.id
  let open = (): void => undefined
  engine.promptGate = new Promise<void>((resolve) => {
    open = resolve
  })
  const answering = call("POST", `/api/lead-desk/decisions/${id}/answer`, { option: 0, text: "A" })
  await new Promise((resolve) => setTimeout(resolve, 30))
  expect((await callTool(token, "end_agent", { agent: "helper" })).content[0].text).toBe("Got6 is busy. Try again in a moment.")
  expect(engine.closes).toEqual([])
  open()
  await answering
  expect((await callTool(token, "end_agent", { agent: "helper" })).isError).toBeUndefined()
  expect(engine.closes).toHaveLength(1)
})

test("paused, start_agent and end_agent refuse and change nothing", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  await realHome()
  listStarts()
  expect((await call("PUT", "/api/lead-desk/paused", { paused: true })).statusCode).toBe(204)
  expect((await callTool(token, "start_agent", { space: "alpha", name: "x" })).isError).toBe(true)
  expect((await callTool(token, "end_agent", { agent: "alpha" })).isError).toBe(true)
  expect(engine.starts).toHaveLength(1)
  expect(engine.closes).toEqual([])
})

// The engine lists the lead as soon as it starts, idle.
function listLead(): void {
  engine.startAgent = async (name, kind, paneId) => {
    engine.starts.push([name, kind, paneId])
    engine.snap?.agents.push({ paneId, tabId: "w7:t1", workspaceId: "w7", name, agentType: kind, status: "idle", sessionId: "s-lead", cwd: path.join(root, "spaces", "lead-desk") })
    return { ok: true }
  }
}

test("a job with no lead yet makes the desk, starts the lead and sends the job once, after its role text", async () => {
  listLead()
  const sent = await call("POST", "/api/lead-desk/job", { text: "Fix the login bug.", workspaceId: "w1" })
  expect(sent.statusCode).toBe(200)
  expect(sent.json()).toEqual({ held: false, paused: false })
  expect(engine.starts).toEqual([["Got6", "claude", "w1:p9"]])
  expect(engine.prompts).toHaveLength(1)
  const [target, text] = engine.prompts[0] ?? []
  expect(target).toBe("w1:p9")
  expect(text).toContain("You are Got6")
  expect(text).toContain("New job for alpha: Fix the login bug.")
  // Stored as Got6's note; the owner's view shows only their own words.
  expect(store.all().at(-1)).toMatchObject({ kind: "prompt", source: "got6", noteKind: "held_job", ownerText: "Fix the login bug." })
  expect(desk.data().held).toEqual([])
  expect((await call("POST", "/api/lead-desk/job", { text: "  " })).statusCode).toBe(400)
  expect(engine.prompts).toHaveLength(1)
})

test("a Codex lead is told it has no shell and reads with read_file", async () => {
  await app.close()
  // Its own poller: the closed app still listens on the shared one and would send the job first.
  poller = createPoller(engine, store)
  await poller.tick()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  const facts = { ...leadFacts({ loginWorks: async () => null, providerReady: () => false }), kinds: ["codex"], installed: () => true }
  const leadEngine = { store: openLeadEngineStore(root, () => facts), facts: () => facts }
  app = buildApp({ engine, store, poller, spaceHomes: homes, profile, sessionKey: KEY, hookToken: "t", webRoot: null, leadDesk: desk, leadDone: createLeadDone({ append: async () => undefined }), managed: { root, git: runGit }, permissions: { endpoint: host, requests }, subagents, decisions, replies: { events }, leadEngine })
  listLead()
  expect((await call("POST", "/api/lead-desk/job", { text: "Look at the readme." })).statusCode).toBe(200)
  expect(engine.starts).toEqual([["Got6", "codex", "w1:p9"]])
  expect(engine.prompts[0]?.[1]).toContain("You have no shell. For gh or git use run_command")
  expect(engine.prompts[0]?.[1]).not.toContain("got6 status --json")
})

test("only a held (Codex) lead is listed web_search, and only when Got6 can run one; its agents never are", async () => {
  await app.close()
  poller = createPoller(engine, store)
  await poller.tick()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  const searches: SearchRunner = { can: (kind) => kind === "codex", run: async () => ({ ok: false, note: "unused" }), killAll: () => undefined }
  const listed: Record<string, string[]> = {}
  for (const [kind, searchRunner] of [["codex", searches], ["codex", undefined], ["claude", searches]] as const) {
    const facts = { ...leadFacts({ loginWorks: async () => null, providerReady: () => false }), kinds: [kind], installed: () => true }
    const leadEngine = { store: openLeadEngineStore(root, () => facts), facts: () => facts }
    if (engine.snap) engine.snap.agents = engine.snap.agents.filter((agent) => agent.name !== "Got6")
    engine.starts.length = 0
    desk = createMemoryLeadDesk()
    app = buildApp({ engine, store, poller, spaceHomes: homes, profile, sessionKey: KEY, hookToken: "t", webRoot: null, leadDesk: desk, leadDone: createLeadDone({ append: async () => undefined }), managed: { root, git: runGit }, permissions: { endpoint: host, requests }, subagents, decisions, replies: { events }, leadEngine, ...(searchRunner === undefined ? {} : { searchRunner }) })
    listLead()
    expect((await call("POST", "/api/lead-desk/job", { text: "Look." })).statusCode).toBe(200)
    const token = host.open(engine.starts[0]?.[2] ?? "", null, () => undefined)?.token ?? ""
    listed[`${kind}${searchRunner === undefined ? " without runner" : ""}`] = await toolNames(token)
    expect(await toolNames(host.open("w1:p1", null, () => undefined)?.token ?? "")).not.toContain("web_search")
    await app.close()
  }
  expect(listed["codex"]).toContain("web_search")
  expect(listed["codex without runner"]).not.toContain("web_search")
  expect(listed["claude"]).not.toContain("web_search")
})

test("only a held (Codex) lead is listed the file tools, and run_command when Got6 has a command runner; its agents never are", async () => {
  await app.close()
  poller = createPoller(engine, store)
  await poller.tick()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  const listed: Record<string, string[]> = {}
  for (const [kind, runner] of [["codex", createCommandRunner()], ["codex", undefined], ["claude", createCommandRunner()]] as const) {
    const facts = { ...leadFacts({ loginWorks: async () => null, providerReady: () => false }), kinds: [kind], installed: () => true }
    const leadEngine = { store: openLeadEngineStore(root, () => facts), facts: () => facts }
    if (engine.snap) engine.snap.agents = engine.snap.agents.filter((agent) => agent.name !== "Got6")
    engine.starts.length = 0
    desk = createMemoryLeadDesk()
    app = buildApp({ engine, store, poller, spaceHomes: homes, profile, sessionKey: KEY, hookToken: "t", webRoot: null, leadDesk: desk, leadDone: createLeadDone({ append: async () => undefined }), managed: { root, git: runGit }, permissions: { endpoint: host, requests }, subagents, decisions, replies: { events }, leadEngine, ...(runner === undefined ? {} : { commandRunner: runner }) })
    listLead()
    expect((await call("POST", "/api/lead-desk/job", { text: "Look." })).statusCode).toBe(200)
    const paneId = engine.starts[0]?.[2] ?? ""
    const token = host.open(paneId, null, () => undefined)?.token ?? ""
    listed[`${kind}${runner === undefined ? " without runner" : ""}`] = await toolNames(token)
    expect(await toolNames(host.open("w1:p1", null, () => undefined)?.token ?? "")).not.toEqual(expect.arrayContaining([expect.stringMatching(/^(run_command|read_file|list_files|search_files)$/)]))
    await app.close()
  }
  expect(listed["codex"]).toContain("run_command")
  for (const tool of ["read_file", "list_files", "search_files"]) {
    expect(listed["codex"]).toContain(tool)
    expect(listed["codex without runner"]).toContain(tool)
    expect(listed["claude"]).not.toContain(tool)
  }
  expect(listed["codex without runner"]).not.toContain("run_command")
  expect(listed["claude"]).not.toContain("run_command")
})

test("paused, a job is held and shown; resuming sends it once", async () => {
  const paneId = await startLead()
  expect((await call("PUT", "/api/lead-desk/paused", { paused: true })).statusCode).toBe(204)
  const sent = await call("POST", "/api/lead-desk/job", { text: "Write the release notes." })
  expect(sent.json()).toEqual({ held: true, paused: true })
  expect(engine.prompts).toHaveLength(0)
  expect((await state()).leadDesk.held).toMatchObject([{ text: "Write the release notes.", workspaceId: null, space: null }])
  await poller.tick()
  expect(engine.prompts).toHaveLength(0)
  expect((await call("PUT", "/api/lead-desk/paused", { paused: false })).statusCode).toBe(204)
  expect(engine.prompts).toHaveLength(1)
  expect(engine.prompts[0]?.[0]).toBe(paneId)
  expect(engine.prompts[0]?.[1]).toContain("New job: Write the release notes.")
  expect((await call("PUT", "/api/lead-desk/paused", { paused: false })).statusCode).toBe(204)
  await poller.tick()
  expect(engine.prompts).toHaveLength(1)
  expect(desk.data().held).toEqual([])
})

test("a busy lead gets held jobs one at a time once idle; a refused send keeps the job", async () => {
  const paneId = await startLead()
  const lead = engine.snap?.agents.find((agent) => agent.paneId === paneId)
  if (lead) lead.status = "working"
  await poller.tick()
  await call("POST", "/api/lead-desk/job", { text: "First." })
  await call("POST", "/api/lead-desk/job", { text: "Second." })
  expect(engine.prompts).toHaveLength(0)
  expect(engine.starts).toHaveLength(1)
  if (lead) lead.status = "idle"
  engine.promptResult = { ok: false, error: "agent_blocked", detail: "x" }
  await poller.tick()
  expect(desk.data().held.map((job) => job.text)).toEqual(["First.", "Second."])
  engine.promptResult = { ok: true }
  await poller.tick()
  expect(engine.prompts.filter((prompt) => prompt[1].includes("New job: First."))).toHaveLength(2)
  expect(desk.data().held.map((job) => job.text)).toEqual(["Second."])
})

test("the owner removes a held job by id; one being sent right now is refused, one already sent is gone", async () => {
  const paneId = await startLead()
  expect((await call("PUT", "/api/lead-desk/paused", { paused: true })).statusCode).toBe(204)
  await call("POST", "/api/lead-desk/job", { text: "Drop me." })
  await call("POST", "/api/lead-desk/job", { text: "Keep me." })
  const [drop, keep] = desk.data().held
  expect((await call("DELETE", `/api/lead-desk/held/${drop?.id}`)).statusCode).toBe(204)
  expect((await state()).leadDesk.held.map((job: { text: string }) => job.text)).toEqual(["Keep me."])
  expect((await call("DELETE", `/api/lead-desk/held/${drop?.id}`)).json()).toEqual({ error: "held_gone" })
  let open = (): void => undefined
  engine.promptGate = new Promise<void>((resolve) => {
    open = resolve
  })
  const resuming = call("PUT", "/api/lead-desk/paused", { paused: false })
  await new Promise((resolve) => setTimeout(resolve, 30))
  const refused = await call("DELETE", `/api/lead-desk/held/${keep?.id}`)
  expect(refused.statusCode).toBe(409)
  expect(refused.json()).toEqual({ error: "held_delivering" })
  open()
  expect((await resuming).statusCode).toBe(204)
  expect(engine.prompts).toHaveLength(1)
  expect(engine.prompts[0]?.[0]).toBe(paneId)
  expect(engine.prompts[0]?.[1]).toContain("New job: Keep me.")
  expect((await call("DELETE", `/api/lead-desk/held/${keep?.id}`)).statusCode).toBe(404)
})

test("an agent asks the owner with ask_owner; the lead hears of it and may annotate", async () => {
  const paneId = await startLead()
  const alpha = leadToken("w1:p1")
  expect(await toolNames(alpha)).toEqual(["approve", "ask_owner", "attach_repo", "record_decision", "show_artifact", "report_steps"])
  expect((await callTool(alpha, "ask_owner", { title: "x", options: ["one"], priority: "today" })).isError).toBe(true)
  const asked = await callTool(alpha, "ask_owner", { title: "Which database?", options: ["Postgres", "SQLite"], why: "Both fit.", priority: "blocking" })
  expect(asked.isError).toBeUndefined()
  const card = desk.data().decisions[0]
  expect(card).toMatchObject({ title: "Which database?", options: ["Postgres", "SQLite"], pick: null, why: "Both fit.", raisedBy: { paneId: "w1:p1", name: "alpha" }, about: { paneId: "w1:p1", agent: "alpha", sessionId: "s-1" } })
  expect((await state()).notes.some((note: { workspaceId: string; text: string }) => note.workspaceId === "w1" && note.text === 'alpha put "Which database?" on Decisions.')).toBe(true)
  await poller.tick()
  expect(engine.prompts.at(-1)?.[0]).toBe(paneId)
  expect(engine.prompts.at(-1)?.[1]).toContain(`alpha asked the owner: "Which database?" (card ${card?.id}).`)
  const token = leadToken(paneId)
  expect((await callTool(token, "status", {})).content[0].text).toContain(`- ${card?.id} (blocking) (asked by alpha): Which database?`)
  expect((await callTool(token, "annotate", { cardId: card?.id, pick: "MySQL", why: "w" })).isError).toBe(true)
  expect((await callTool(token, "annotate", { cardId: card?.id, pick: "Postgres", why: "We run it already." })).isError).toBeUndefined()
  expect(desk.data().decisions[0]).toMatchObject({ pick: 0, leadWhy: "We run it already." })
})

test("ask_owner with no options goes to the lead as one Got6 note, never on the owner's list", async () => {
  const paneId = await startLead()
  const alpha = leadToken("w1:p1")
  const asked = await callTool(alpha, "ask_owner", { title: "Which database?", priority: "blocking" })
  expect(asked.content[0].text).toContain("Sent to the lead; it will answer or ask the owner.")
  expect(desk.data().decisions[0]).toMatchObject({ title: "Which database?", options: [], closed: { how: "to_lead" }, raisedBy: { paneId: "w1:p1", name: "alpha" } })
  expect((await call("GET", "/api/lead-desk")).json().view.decisions).toEqual([])
  expect((await callTool(alpha, "ask_owner", { title: "Which database?", priority: "blocking" })).content[0].text).toContain("Already sent to the lead")
  expect(desk.data().decisions).toHaveLength(1)
  expect((await state()).notes.some((note: { workspaceId: string; text: string }) => note.workspaceId === "w1" && note.text === 'alpha asked the lead: "Which database?"')).toBe(true)
  await poller.tick()
  await poller.tick()
  const toLead = engine.prompts.filter(([pane]) => pane === paneId)
  expect(toLead).toHaveLength(1)
  expect(toLead[0]?.[1]).toContain("alpha in alpha asks: Which database?\nAnswer it yourself with send_task, or ask the owner with decide and real options.")
  expect(store.all().at(-1)).toMatchObject({ kind: "prompt", paneId, source: "got6", noteKind: "question" })
  expect(desk.data().decisions[0]?.leadTold).toBeDefined()
  expect((await call("POST", `/api/lead-desk/decisions/${desk.data().decisions[0]?.id}/answer`, { text: "Postgres" })).statusCode).not.toBe(200)
})

test("ask_owner: at most 3 open cards per agent and 5 asks per 10 minutes; cards land while the lead is paused, annotate refuses", async () => {
  const paneId = await startLead()
  expect((await call("PUT", "/api/lead-desk/paused", { paused: true })).statusCode).toBe(204)
  const alpha = leadToken("w1:p1")
  for (const title of ["A?", "B?", "C?"]) expect((await callTool(alpha, "ask_owner", { title, options: ["Yes", "No"], priority: "today" })).isError).toBeUndefined()
  expect((await callTool(alpha, "ask_owner", { title: "D?", options: ["Yes", "No"], priority: "today" })).content[0].text).toContain("3 open cards already")
  expect((await callTool(alpha, "ask_owner", { title: "A?", options: ["Yes", "No"], priority: "blocking" })).content[0].text).toContain("already open")
  expect((await callTool(alpha, "ask_owner", { title: "A?", options: ["Yes", "No"], priority: "blocking" })).isError).toBeUndefined()
  expect((await callTool(alpha, "ask_owner", { title: "A?", options: ["Yes", "No"], priority: "blocking" })).content[0].text).toContain("At most 5 asks per 10 minutes")
  expect(desk.data().decisions).toHaveLength(3)
  const id = desk.data().decisions[0]?.id
  expect((await callTool(leadToken(paneId), "annotate", { cardId: id, pick: "Yes", why: "w" })).isError).toBe(true)
  expect(engine.prompts).toHaveLength(0)
})

test("an agent without Got6's tools: a question in its reply goes to the lead once, and settles when answered in the space", async () => {
  const paneId = await startLead()
  const gamma = engine.snap?.agents.find((agent) => agent.paneId === "w1:p3")
  if (!gamma) throw new Error("no gamma")
  gamma.agentType = "antigravity"
  gamma.sessionId = "s-3"
  await poller.tick()
  const source = { ...messageSource(sampleSnapshot().agents[2]!), agentType: "antigravity" }
  await store.add({ kind: "reply", ...source, text: "Done.\nShould I add tests too?", transcriptPath: "" })
  await poller.tick()
  await poller.tick()
  const cards = desk.data().decisions
  expect(cards).toHaveLength(1)
  expect(cards[0]).toMatchObject({ title: "Should I add tests too?", options: [], closed: { how: "to_lead" }, raisedBy: { paneId: "w1:p3", name: "gamma" } })
  expect((await call("GET", "/api/lead-desk")).json().view.decisions).toEqual([])
  const toLead = engine.prompts.filter(([pane]) => pane === paneId)
  expect(toLead.map(([, text]) => text.includes("gamma in alpha asks: Should I add tests too? (context: Done.)"))).toEqual([true])
  await poller.tick()
  expect(desk.data().decisions).toHaveLength(1)
  expect(engine.prompts.filter(([pane]) => pane === paneId)).toHaveLength(1)

  await store.add({ kind: "reply", ...source, text: "Tests added. Push now?", transcriptPath: "" })
  await poller.tick()
  const push = desk.data().decisions.find((decision) => decision.title === "Tests added. Push now?")
  expect(push).toBeDefined()
  expect((await call("POST", "/api/messages", { paneId: "w1:p3", text: "Yes, push." })).statusCode).toBeLessThan(300)
  await poller.tick()
  expect(desk.data().decisions.find((decision) => decision.id === push?.id)?.closed).toMatchObject({ how: "settled", reason: "answered in the space" })
})

test("answered cards and record_decision calls go to the space's decisions file; dismissed cards do not", async () => {
  const paneId = await startLead()
  const lead = leadToken(paneId)
  await callTool(lead, "decide", { title: "Merge alpha's PR?", options: ["Merge", "Wait"], pick: "Merge", why: "Green.", priority: "today", space: "alpha" })
  await callTool(lead, "decide", { title: "Rename it?", options: ["Yes", "No"], pick: 0, why: "w", priority: "today", space: "alpha" })
  const [merge, rename] = desk.data().decisions
  expect((await call("POST", `/api/lead-desk/decisions/${merge?.id}/answer`, { option: 0, text: "Merge" })).statusCode).toBe(200)
  expect((await call("POST", `/api/lead-desk/decisions/${rename?.id}/dismiss`)).statusCode).toBe(200)
  expect((await callTool(leadToken("w1:p1"), "record_decision", { question: "Which DB?", answer: "Postgres" })).isError).toBeUndefined()
  expect((await callTool(leadToken("w1:p1"), "record_decision", { space: "Lead desk", question: "x", answer: "y" })).isError).toBe(true)
  const text = decisions.files.get(path.join("decisions", "w1.md")) ?? ""
  const lines = text.split("\n").filter((line) => line.startsWith("- "))
  expect(lines).toHaveLength(2)
  expect(lines[0]).toMatch(/^- \d{4}-\d{2}-\d{2} \d{2}:\d{2} · Merge alpha's PR\? → Merge · Green\. · owner · card /)
  expect(lines[1]).toMatch(/ · Which DB\? → Postgres · - · alpha · #\/space\/w1$/)
})

test("a message to the lead that starts with a card's Other… prefix closes that card as sent to the lead, once", async () => {
  const paneId = await startLead()
  await callTool(leadToken(paneId), "decide", { question: "Run the 2.11 test on the sandbox?", options: [{ label: "Yes, now", reply: "Run it now." }, "No"], pick: 0, why: "w", priority: "today", agent: "alpha" })
  await callTool(leadToken(paneId), "decide", { title: "Push the fix?", options: ["Push", "Hold"], pick: 0, why: "w", priority: "today" })
  const [sandbox, push] = desk.data().decisions
  // Only the prefix: nothing typed yet, the card stays.
  expect((await call("POST", "/api/messages", { paneId, text: "About Run the 2.11 test on the sandbox?: " })).statusCode).toBe(200)
  expect(desk.data().decisions.every((decision) => decision.closed === undefined)).toBe(true)
  expect((await call("POST", "/api/messages", { paneId, text: "About Run the 2.11 test on the sandbox?: Hmm, aren't there only 3 parts?" })).statusCode).toBe(200)
  const closed = desk.data().decisions.find((decision) => decision.id === sandbox?.id)
  expect(closed).toMatchObject({ answer: null, closed: { how: "to_lead" } })
  expect(closed?.leadTold).toBeDefined()
  // Off the owner's list; the other card stays; the agent the card is about is told nothing.
  expect((await call("GET", "/api/lead-desk")).json().view.decisions.map((decision: { id: string }) => decision.id)).toEqual([push?.id])
  expect(engine.prompts.every(([pane]) => pane === paneId)).toBe(true)
  // A plain message closes nothing.
  expect((await call("POST", "/api/messages", { paneId, text: "Where are we?" })).statusCode).toBe(200)
  expect(desk.data().decisions.find((decision) => decision.id === push?.id)?.closed).toBeUndefined()
})

test("a job for the lead written after Other… closes that card too", async () => {
  await desk.addDecision({ title: "Push the fix?", options: ["Push", "Hold"], pick: 0, why: "w", assumed: [], priority: "today", about: { workspaceId: null, space: null, paneId: null, agent: null, sessionId: null, pr: null } })
  listLead()
  expect((await call("POST", "/api/lead-desk/job", { text: "About Push the fix?: wait for CI first" })).statusCode).toBe(200)
  expect(desk.data().decisions[0]?.closed?.how).toBe("to_lead")
})

test("the owner's messages to the lead lose a trailing reply template and Got6 adds none; other agents keep both", async () => {
  const paneId = await startLead()
  const typed = `Fix the flaky tests.\n\n${REPLY_INSTRUCTION}`
  const sent = await call("POST", "/api/messages", { paneId, text: typed })
  expect(sent.statusCode).toBe(200)
  expect(sent.json().text).toBe("Fix the flaky tests.")
  const toLead = engine.prompts.find(([pane]) => pane === paneId)?.[1] ?? ""
  expect(toLead).toContain("Fix the flaky tests.")
  expect(toLead).not.toContain("Reply the way you would")
  expect((await call("POST", "/api/messages", { paneId: "w1:p1", text: typed })).json().text).toBe(typed)
  expect(engine.prompts.find(([pane]) => pane === "w1:p1")?.[1]).toBe(`${typed}\n\n${REPLY_INSTRUCTION}`)
})

const soon = (minutes: number): string => {
  const d = new Date(Date.now() + minutes * 60_000)
  const pad = (n: number): string => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

test("scheduler: the owner adds, pauses and deletes a job; bad input is refused", async () => {
  const bad = await call("POST", "/api/schedule/jobs", { name: "x", message: "m", schedule: { type: "recurring", cron: "*/5 * * * *" } })
  expect(bad.statusCode).toBe(400)
  expect((await call("POST", "/api/schedule/jobs", { name: "", message: "m", schedule: { type: "once", at: soon(30) } })).statusCode).toBe(400)
  const made = await call("POST", "/api/schedule/jobs", { name: "Brief", message: "Give me the brief.", schedule: { type: "once", at: soon(30) } })
  expect(made.statusCode).toBe(201)
  const id = made.json().job.id
  expect((await call("GET", "/api/schedule")).json().jobs).toHaveLength(1)
  expect((await call("PUT", `/api/schedule/jobs/${id}/paused`, { paused: true })).statusCode).toBe(204)
  expect((await call("PUT", `/api/schedule/jobs/${id}/paused`, { paused: "yes" })).statusCode).toBe(400)
  expect((await call("PUT", "/api/schedule/jobs/nope/paused", { paused: true })).statusCode).toBe(404)
  expect((await call("DELETE", `/api/schedule/jobs/${id}`)).statusCode).toBe(204)
  expect((await call("DELETE", `/api/schedule/jobs/${id}`)).statusCode).toBe(404)
  expect((await call("POST", "/api/schedule/missed", { id: "all", answer: "run" })).statusCode).toBe(404)
  expect((await call("POST", "/api/schedule/missed", { id: "all", answer: "maybe" })).statusCode).toBe(400)
})

test("scheduler: run now with no lead starts it and sends the message once", async () => {
  listLead()
  const made = await call("POST", "/api/schedule/jobs", { name: "Brief", message: "Give me the brief.", schedule: { type: "once", at: soon(30) } })
  const id = made.json().job.id
  expect((await call("POST", `/api/schedule/jobs/${id}/run`)).statusCode).toBe(200)
  expect(engine.starts).toHaveLength(1)
  expect(engine.prompts).toHaveLength(1)
  expect(engine.prompts[0]?.[1]).toContain("[Scheduled: Brief] Give me the brief.")
  // Stored as Got6's, with the chat's short line, never as the owner's words.
  const sent = store.all().find((message) => message.kind === "prompt" && message.text.includes("[Scheduled: Brief]"))
  expect(sent).toMatchObject({ source: "got6", noteKind: "notice", line: "Scheduled: Brief" })
  expect(sent).not.toHaveProperty("ownerText")
  // The one-time job is done; pressing again sends nothing.
  expect((await call("POST", `/api/schedule/jobs/${id}/run`)).statusCode).toBe(404)
  await poller.tick()
  expect(engine.prompts).toHaveLength(1)
})

test("scheduler: a paused lead keeps the message held, sent once on resume", async () => {
  await startLead()
  await call("PUT", "/api/lead-desk/paused", { paused: true })
  const made = await call("POST", "/api/schedule/jobs", { name: "Brief", message: "Give me the brief.", schedule: { type: "recurring", cron: "0 9 * * *" } })
  const id = made.json().job.id
  expect((await call("POST", `/api/schedule/jobs/${id}/run`)).statusCode).toBe(200)
  expect(engine.prompts).toHaveLength(0)
  expect(desk.data().held).toHaveLength(1)
  await call("PUT", "/api/lead-desk/paused", { paused: false })
  expect(engine.prompts).toHaveLength(1)
  expect(desk.data().held).toEqual([])
})

test("scheduler: the lead schedules a job with a tool, at most 5 active, and the owner sees a note", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect(await toolNames(token)).toContain("schedule_job")
  const input = (n: number) => ({ name: `Job ${n}`, message: "Check CI.", at: soon(30 + n) })
  const first = await callTool(token, "schedule_job", input(0))
  expect(first.isError).toBeUndefined()
  expect(first.content[0].text).toContain('Scheduled "Job 0"')
  expect((await call("GET", "/api/schedule")).json().jobs).toMatchObject([{ name: "Job 0", by: "lead" }])
  const jobId = (await call("GET", "/api/schedule")).json().jobs[0].id
  const note = store.notes().find((candidate) => candidate.text.includes('scheduled a message to itself: "Job 0"'))
  expect(note?.job).toEqual({ id: jobId })
  expect(note?.text).not.toContain("Activity")
  for (let n = 1; n < 5; n++) expect((await callTool(token, "schedule_job", input(n))).isError).toBeUndefined()
  expect((await callTool(token, "schedule_job", input(5))).isError).toBe(true)
  // Exactly one of at or cron; a too-frequent cron is refused.
  expect((await callTool(token, "schedule_job", { name: "x", message: "m" })).isError).toBe(true)
  expect((await callTool(token, "schedule_job", { name: "x", message: "m", cron: "* * * * *" })).isError).toBe(true)
  await call("PUT", "/api/lead-desk/paused", { paused: true })
  expect((await callTool(token, "schedule_job", input(6))).isError).toBe(true)
})

test("set_plan: the lead sets a space's plan; it shows in the state with the agent's whole queue", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect(await toolNames(token)).toContain("set_plan")
  const set = await callTool(token, "set_plan", { space: "alpha", items: [{ text: "#179 bars", pr: "o/r#179", done: true }, { text: "CI", agent: "alpha" }, { text: "merge" }] })
  expect(set.isError).toBeUndefined()
  expect(set.content[0].text).toContain("#179 bars → CI → merge")
  const plan = (await state()).spaces.find((space: { id: string }) => space.id === "w1").plan
  expect(plan.items.map((item: { text: string; state: string }) => [item.text, item.state])).toEqual([["#179 bars", "done"], ["CI", "open"], ["merge", "open"]])
  expect(plan.items[1].agent).toBe("w1:p1")
  expect((await callTool(token, "set_plan", { space: "nowhere", items: [] })).isError).toBe(true)
  expect((await callTool(token, "set_plan", { space: "alpha", items: [{ text: "x", agent: "ghost" }] })).isError).toBe(true)
  expect((await state()).spaces.find((space: { id: string }) => space.id === "w1").plan.items).toHaveLength(3)
  // The whole queue of an agent, not only the oldest.
  expect((await call("PUT", "/api/spaces/w1/permission-mode", { mode: "ask" })).statusCode).toBe(204)
  await blockBeta()
  await callTool(token, "send_task", { agent: "beta", text: "First." })
  await callTool(token, "send_task", { agent: "beta", text: "Second." })
  const beta = (await state()).agents.find((agent: { paneId: string }) => agent.paneId === "w1:p2")
  expect(beta.leadQueued).toMatchObject({ text: "First." })
  expect(beta.leadQueue.map((one: { text: string }) => one.text)).toEqual(["First.", "Second."])
  await callTool(token, "set_plan", { space: "alpha", items: [] })
  expect((await state()).spaces.find((space: { id: string }) => space.id === "w1").plan).toBeUndefined()
})

test("plan actions: the owner approves and skips steps; the lead is told one line each, once, in one nudge", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  await callTool(token, "set_plan", { space: "alpha", items: [{ text: "CI", why: "Proof." }, { text: "merge", gate: true, after: ["CI"] }, { text: "restart" }] })
  const act = (action: string, text: string) => call("POST", `/api/lead-desk/plan/w1/${action}`, { text })
  const skipped = await act("skip", "CI")
  expect(skipped.statusCode).toBe(200)
  expect(skipped.json().plan.items[0]).toMatchObject({ state: "skipped", ownerEdited: true })
  // A repeat is refused and tells nothing.
  expect((await act("skip", "CI")).statusCode).toBe(409)
  expect((await act("approve", "restart")).statusCode).toBe(409)
  expect((await act("approve", "merge")).json().plan.items.find((i: { text: string }) => i.text === "merge")).toMatchObject({ state: "done" })
  const lead = engine.snap?.agents.find((agent) => agent.paneId === paneId)
  if (lead) lead.status = "idle"
  await poller.tick()
  await poller.tick()
  const told = engine.prompts.filter(([pane, text]) => pane === paneId && text.includes("Owner "))
  expect(told).toHaveLength(1)
  const lines = (told[0]?.[1] ?? "").split("\n").filter((line) => line.startsWith("Owner "))
  expect(lines).toEqual(['Owner skipped "CI" in alpha\'s plan.', 'Owner approved "merge" in alpha\'s plan.'])
  // The state shows what the owner did, and the lead's next plan keeps it.
  await callTool(token, "set_plan", { space: "alpha", items: [{ text: "CI" }, { text: "merge", gate: true }, { text: "restart" }] })
  expect((await state()).spaces.find((space: { id: string }) => space.id === "w1").plan.items.map((i: { text: string; state: string }) => [i.text, i.state])).toEqual([["CI", "skipped"], ["merge", "done"], ["restart", "open"]])
  // Bad requests.
  for (const gone of ["jump", "unskip", "up", "down"]) expect((await act(gone, "CI")).json()).toEqual({ error: "invalid_body" })
  expect((await act("jump", "CI")).statusCode).toBe(400)
  expect((await call("POST", "/api/lead-desk/plan/w1/skip", {})).statusCode).toBe(400)
  expect((await act("skip", "nope")).statusCode).toBe(404)
  expect((await call("POST", "/api/lead-desk/plan/zzz/skip", { text: "CI" })).statusCode).toBe(404)
})

const GATE_LINE = '"merge" in alpha\'s plan now waits on the owner\'s OK (Approve or Not now in the project panel).'
const gateTold = () => engine.prompts.filter(([, text]) => text.includes(GATE_LINE))
const statusNeeds = async (token: string): Promise<string> => ((await callTool(token, "status", {})).content[0].text as string).split("\n").find((line) => line.startsWith("Needs the owner:")) ?? ""
// A finish counts only when later than the step's start, by the millisecond.
const finishAlpha = async () => {
  await new Promise((resolve) => setTimeout(resolve, 5))
  await store.add({ kind: "reply", ...messageSource(sampleSnapshot().agents[0]!), text: "Built.\n\nDigest:\nstatus: done\nPR: none\ntests: ok\nchanged: the build\nopen question: none", transcriptPath: "" })
}

test("a gate step that opens is told to the lead once and listed in status until answered", async () => {
  const token = leadToken(await startLead())
  const items = [{ text: "build", agent: "alpha" }, { text: "merge", gate: true, after: ["build"] }]
  await callTool(token, "set_plan", { space: "alpha", items })
  await poller.tick()
  expect(await statusNeeds(token)).not.toContain("merge")
  await finishAlpha()
  await poller.tick()
  await poller.tick()
  expect(gateTold()).toHaveLength(1)
  expect(await statusNeeds(token)).toContain('plan step "merge" in alpha: waits for the owner\'s OK')
  await callTool(token, "set_plan", { space: "alpha", items })
  await poller.tick()
  expect(gateTold()).toHaveLength(1)
  expect((await call("POST", "/api/lead-desk/plan/w1/approve", { text: "merge" })).statusCode).toBe(200)
  expect(await statusNeeds(token)).not.toContain("merge")
})

test("a gate step open when the lead sets the plan wakes nobody; status shows it", async () => {
  const token = leadToken(await startLead())
  await callTool(token, "set_plan", { space: "alpha", items: [{ text: "merge", gate: true }] })
  await poller.tick()
  await poller.tick()
  expect(engine.prompts).toEqual([])
  expect(await statusNeeds(token)).toContain('plan step "merge" in alpha')
  // Its own agent at work: not the owner's yet, as in the panel.
  await callTool(token, "set_plan", { space: "alpha", items: [{ text: "merge", gate: true, agent: "beta" }] })
  await blockBeta()
  expect(await statusNeeds(token)).not.toContain("merge")
})

test("a gate step that opens while the lead is paused is told after the resume", async () => {
  const token = leadToken(await startLead())
  await callTool(token, "set_plan", { space: "alpha", items: [{ text: "build", agent: "alpha" }, { text: "merge", gate: true, after: ["build"] }] })
  await call("PUT", "/api/lead-desk/paused", { paused: true })
  await finishAlpha()
  await poller.tick()
  await poller.tick()
  expect(gateTold()).toHaveLength(0)
  await call("PUT", "/api/lead-desk/paused", { paused: false })
  await poller.tick()
  await poller.tick()
  expect(gateTold()).toHaveLength(1)
})

test("scheduler: the lead sets a follow-up with a tool; it shows in the list and cancels like a job", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  expect(await toolNames(token)).toContain("follow_up_job")
  const made = await callTool(token, "follow_up_job", { after: { agent: "alpha" }, when: "success", to: "lead", message: "Check alpha's PR." })
  expect(made.isError).toBeUndefined()
  const listed = (await call("GET", "/api/schedule")).json().followUps
  expect(listed).toMatchObject([{ after: { kind: "agent", paneId: "w1:p1", name: "alpha" }, when: "success", to: { kind: "lead" }, message: "Check alpha's PR." }])
  expect(store.notes().some((note) => note.text.includes("set a follow-up: After alpha finishes (success) → message lead"))).toBe(true)
  expect((await callTool(token, "follow_up_job", { after: { agent: "nobody" }, to: "lead", message: "m" })).isError).toBe(true)
  expect((await callTool(token, "follow_up_job", { after: { agent: "alpha" }, to: "lead", message: "" })).isError).toBe(true)
  expect((await call("DELETE", `/api/schedule/jobs/${listed[0].id}`)).statusCode).toBe(204)
  expect((await call("GET", "/api/schedule")).json().followUps).toEqual([])
  expect(engine.prompts).toHaveLength(0)
})

test("scheduler: the lead lists, pauses, resumes and deletes only its own jobs and follow-ups", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  const owner = (await call("POST", "/api/schedule/jobs", { name: "Owner", message: "m", schedule: { type: "recurring", cron: "0 9 * * *" } })).json().job.id
  await callTool(token, "schedule_job", { name: "Mine", message: "Check CI.", cron: "0 8 * * *" })
  await callTool(token, "follow_up_job", { after: { agent: "alpha" }, to: "lead", message: "Check alpha." })
  const { jobs, followUps } = (await call("GET", "/api/schedule")).json()
  const mine = jobs.find((job: { by: string }) => job.by === "lead").id
  const listed = (await callTool(token, "scheduled_jobs", { action: "list" })).content[0].text
  expect(listed).toContain(`${mine} job "Mine"`)
  expect(listed).toContain(`${followUps[0].id} follow-up`)
  expect(listed).not.toContain("Owner")
  expect((await callTool(token, "scheduled_jobs", { action: "pause", id: mine })).isError).toBeUndefined()
  expect((await call("GET", "/api/schedule")).json().jobs.find((job: { id: string }) => job.id === mine).paused).toBe(true)
  expect((await callTool(token, "scheduled_jobs", { action: "resume", id: mine })).isError).toBeUndefined()
  expect((await callTool(token, "scheduled_jobs", { action: "pause", id: owner })).isError).toBe(true)
  expect((await callTool(token, "scheduled_jobs", { action: "delete", id: owner })).isError).toBe(true)
  expect((await callTool(token, "scheduled_jobs", { action: "delete", id: followUps[0].id })).isError).toBeUndefined()
  expect((await callTool(token, "scheduled_jobs", { action: "delete", id: mine })).isError).toBeUndefined()
  const after = (await call("GET", "/api/schedule")).json()
  expect(after.jobs.map((job: { id: string }) => job.id)).toEqual([owner])
  expect(after.followUps).toEqual([])
  expect(engine.prompts).toHaveLength(0)
})

test("scheduler: other agents do not get schedule_job", async () => {
  await startLead()
  expect(await toolNames(leadToken("w1:p1"))).not.toContain("schedule_job")
  expect(await toolNames(leadToken("w1:p1"))).not.toContain("scheduled_jobs")
})

test("react puts the lead's emoji on the owner's latest message to it, shown in state; never the owner's 👍", async () => {
  const paneId = await startLead()
  const token = leadToken(paneId)
  const lead = engine.snap?.agents.find((agent) => agent.paneId === paneId)
  if (!lead) throw new Error("no lead")
  expect((await callTool(token, "react", { emoji: "👍" })).isError).toBe(true)
  const asked = await store.add({ kind: "prompt", ...messageSource(lead), text: "Thanks!", queued: false })
  await store.add({ kind: "prompt", ...messageSource(lead), text: "alpha replied", queued: false, source: "got6", noteKind: "wake" })
  expect((await callTool(token, "react", { emoji: "🎉" })).isError).toBe(true)
  const done = await callTool(token, "react", { emoji: "👍" })
  expect(done.isError).not.toBe(true)
  expect(done.content[0].text).toContain("(quiet)")
  expect((await callTool(token, "react", { emoji: "👍" })).content[0].text).toContain("already")
  const shown = await state()
  expect(shown.leadReactions).toEqual([expect.objectContaining({ messageId: asked.id, emoji: "👍" })])
  expect(shown.reactions).toEqual([])
  // 👀 asks for a normal reply after it, and back reaches the earlier message.
  const next = await store.add({ kind: "prompt", ...messageSource(lead), text: "Check the build", queued: false })
  const onIt = await callTool(token, "react", { emoji: "👀" })
  expect(onIt.content[0].text).toContain("reply as usual")
  expect(onIt.content[0].text).not.toContain("(quiet)")
  expect((await callTool(token, "react", { emoji: "✅", back: 1 })).isError).not.toBe(true)
  for (const back of [-1, 1.5, "1", 9]) expect((await callTool(token, "react", { emoji: "✅", back })).isError).toBe(true)
  expect((await state()).leadReactions).toEqual([expect.objectContaining({ messageId: asked.id, emoji: "👍" }), expect.objectContaining({ messageId: next.id, emoji: "👀" }), expect.objectContaining({ messageId: asked.id, emoji: "✅" })])
  await store.add({ kind: "prompt", ...messageSource(lead), text: "Say it back", queued: false, talk: true })
  expect((await callTool(token, "react", { emoji: "👀" })).isError).toBe(true)
})

test("a handed-over lead gets the status at restart in its first message, and its next status call shows only changes since", async () => {
  const paneId = await startLead()
  await store.add({ kind: "reply", ...messageSource(sampleSnapshot().agents[0]!), text: "Tests pass.\nDetails.", transcriptPath: "" })
  const asked = await app.inject({ method: "POST", url: `/api/agents/${encodeURIComponent(paneId)}/handover`, headers: { ...COOKIE, "content-type": "application/json" }, payload: JSON.stringify({ expectName: "Got6" }) })
  expect(asked.statusCode).toBe(202)
  await pushReply(events, paneId, "## Goal\nKeep the owner's work moving.\n## Current state\nAll quiet.", "s-lead")
  await poller.tick()
  const first = engine.prompts.map(([, text]) => text).find((text) => text.includes("Your notebook:")) ?? ""
  expect(first).toMatch(/Status at restart, \d{4}-\d\d-\d\d \d\d:\d\d UTC\. No need to call status now/)
  expect(first).toContain("- alpha [w1:p1] (claude, idle)")
  expect(first).toContain("last reply")
  expect(first).toContain("Scheduled jobs: none")
  expect(first.indexOf("Status at restart")).toBeGreaterThan(first.indexOf("Your notebook:"))
  // The fresh session's id shows up; its first status call is measured against the snapshot.
  const lead = engine.snap?.agents.find((agent) => agent.paneId === paneId)
  if (lead) lead.sessionId = "s-lead-2"
  await poller.tick()
  const status = (await callTool(leadToken(paneId), "status", {})).content[0].text
  expect(status).toContain("(as before)")
  expect(status).toContain("unchanged: alpha [w1:p1]")
  expect(status).toContain("Scheduled jobs: as before")
})

test("the owner's /clear starts the lead fresh when it has no session id and no process, as after a restart", async () => {
  const paneId = await startLead()
  const lead = engine.snap?.agents.find((agent) => agent.paneId === paneId)
  if (!lead) throw new Error("no lead")
  lead.sessionId = null
  lead.status = "unknown"
  await poller.tick()
  const fresh = await app.inject({ method: "POST", url: `/api/agents/${encodeURIComponent(paneId)}/fresh`, headers: { ...COOKIE, "content-type": "application/json" }, payload: JSON.stringify({ expectName: lead.name }) })
  expect(fresh.statusCode).toBe(204)
})

test("after the owner's New session, the lead's first message carries the status at restart, and its next status call shows only changes since", async () => {
  const paneId = await startLead()
  await store.add({ kind: "reply", ...messageSource(sampleSnapshot().agents[0]!), text: "Tests pass.\nDetails.", transcriptPath: "" })
  const lead = engine.snap?.agents.find((agent) => agent.paneId === paneId)
  if (!lead) throw new Error("no lead")
  lead.sessionId = "s-lead"
  await poller.tick()
  const fresh = await app.inject({ method: "POST", url: `/api/agents/${encodeURIComponent(paneId)}/fresh`, headers: { ...COOKIE, "content-type": "application/json" }, payload: JSON.stringify({ expectName: lead.name }) })
  expect(fresh.statusCode).toBe(204)
  lead.sessionId = null
  await poller.tick()
  const before = engine.prompts.length
  expect((await call("POST", "/api/messages", { paneId, text: "Where are we?" })).statusCode).toBeLessThan(300)
  const first = engine.prompts.slice(before).map(([, text]) => text).find((text) => text.includes("Where are we?")) ?? ""
  expect(first).toMatch(/Status at restart, \d{4}-\d\d-\d\d \d\d:\d\d UTC\. No need to call status now/)
  expect(first).toContain("- alpha [w1:p1] (claude, idle)")
  expect(first).toContain("Scheduled jobs: none")
  lead.sessionId = "s-lead-2"
  await poller.tick()
  const status = (await callTool(leadToken(paneId), "status", {})).content[0].text
  expect(status).toContain("unchanged: alpha [w1:p1]")
  expect(status).toContain("Scheduled jobs: as before")
  // Only the first message carries it.
  const next = engine.prompts.length
  expect((await call("POST", "/api/messages", { paneId, text: "And now?" })).statusCode).toBeLessThan(300)
  expect(engine.prompts.slice(next).map(([, text]) => text).join("\n")).not.toContain("Status at restart")
})

test("a card set: drafts keep it open, one send tells the agent and the lead once, a repeat is merged", async () => {
  const paneId = await startLead()
  const alpha = leadToken("w1:p1")
  const beta = leadToken("w1:p2")
  const made = await callTool(alpha, "ask_owner", { title: "How long should the UI stay frozen before 1.0?", options: ["3 months", "6 months"], priority: "today", set: { title: "1.0 plan", more: [{ title: "Is the desktop app required?", options: ["Yes", "No"] }, { title: "Ship a beta first?", options: ["Yes", "No"] }] } })
  expect(made.isError).not.toBe(true)
  const set = desk.data().sets[0]
  if (!set) throw new Error("no set")
  const view = (await state()).leadDesk
  expect(view.decisions).toEqual([])
  expect(view.sets[0].cards).toHaveLength(3)
  const [one, two, three] = set.cardIds

  // A repeat from another agent is refused, quoted, and that agent joins the recap.
  const repeat = await callTool(beta, "ask_owner", { title: "How long must the UI stay frozen before 1.0?", options: ["3 months", "6 months"], priority: "today" })
  expect(repeat.isError).toBe(true)
  expect(repeat.content[0].text).toContain("distinct: true")
  expect(desk.data().sets[0]?.recipients.map((one) => one.name)).toEqual(["alpha", "beta"])

  // The single-card route refuses a set card; drafts send nothing.
  expect((await call("POST", `/api/lead-desk/decisions/${one}/answer`, { option: 0, text: "3 months" })).statusCode).toBe(409)
  const before = engine.prompts.length
  expect((await call("POST", `/api/lead-desk/sets/${set.id}/draft`, { cardId: one, option: 1, text: "6 months" })).statusCode).toBe(200)
  expect((await call("POST", `/api/lead-desk/sets/${set.id}/draft`, { cardId: two, option: 0, text: "Yes" })).statusCode).toBe(200)
  expect(engine.prompts.length).toBe(before)
  expect(desk.data().decisions.find((card) => card.id === one)?.answer).toBeNull()
  // Typed text, then emptied: the clear request takes the draft off (twice is fine); an option pick is not a clear.
  expect((await call("POST", `/api/lead-desk/sets/${set.id}/draft`, { cardId: one, text: "Neither" })).statusCode).toBe(200)
  expect(desk.data().decisions.find((card) => card.id === one)?.draft).toMatchObject({ option: null, text: "Neither" })
  expect((await call("POST", `/api/lead-desk/sets/${set.id}/draft`, { cardId: one, text: "" })).statusCode).toBe(400)
  expect((await call("POST", `/api/lead-desk/sets/${set.id}/draft`, { cardId: one, clear: true })).statusCode).toBe(200)
  expect((await call("POST", `/api/lead-desk/sets/${set.id}/draft`, { cardId: one, clear: true })).statusCode).toBe(200)
  expect(desk.data().decisions.find((card) => card.id === one)?.draft).toBeUndefined()
  expect((await call("POST", `/api/lead-desk/sets/${set.id}/draft`, { cardId: one, option: 1, text: "6 months" })).statusCode).toBe(200)
  expect(desk.data().decisions.find((card) => card.id === one)?.draft).toMatchObject({ option: 1 })

  // Not all answered: refused with the count, unless early.
  const refused = await call("POST", `/api/lead-desk/sets/${set.id}/send`, {})
  expect(refused.statusCode).toBe(409)
  expect(refused.json()).toMatchObject({ error: "unanswered", unanswered: 1 })
  const sent = await call("POST", `/api/lead-desk/sets/${set.id}/send`, { early: true })
  expect(sent.statusCode).toBe(200)
  const typed = engine.prompts.slice(before)
  expect(typed.filter(([pane]) => pane === "w1:p1")).toHaveLength(1)
  expect(typed.filter(([pane]) => pane === paneId)).toHaveLength(1)
  // beta was busy: its recap waits, then goes once.
  expect(typed.filter(([pane]) => pane === "w1:p2")).toHaveLength(0)
  expect(desk.data().sets[0]?.recipients.find((one) => one.name === "beta")?.delivery?.state).toBe("queued")
  const busy = engine.snap?.agents.find((agent) => agent.paneId === "w1:p2")
  if (busy) busy.status = "idle"
  await poller.tick()
  await poller.tick()
  await poller.tick()
  expect(engine.prompts.slice(before).filter(([pane]) => pane === "w1:p2")).toHaveLength(1)
  expect(desk.data().sets[0]?.recipients.find((one) => one.name === "beta")?.delivery?.state).toBe("sent")
  expect(typed.find(([pane]) => pane === "w1:p1")?.[1]).toContain('Answers to "1.0 plan" (2 of 3 answered):')
  expect(typed.find(([pane]) => pane === "w1:p1")?.[1]).toContain(`3. Ship a beta first? → unanswered`)
  expect(desk.data().decisions.find((card) => card.id === three)?.closed).toMatchObject({ reason: "unanswered" })

  // Sent once: a second send is refused and types nothing.
  const count = engine.prompts.length
  expect((await call("POST", `/api/lead-desk/sets/${set.id}/send`, { early: true })).statusCode).toBe(409)
  expect((await call("POST", `/api/lead-desk/sets/${set.id}/draft`, { cardId: one, clear: true })).statusCode).toBe(409)
  expect(engine.prompts.length).toBe(count)
})
