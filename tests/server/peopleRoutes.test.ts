import { mkdir, mkdtemp, rm } from "node:fs/promises"
import type { WorktreeCleaner } from "../../src/server/worktrees/worktreeCleanup.js"
import { createMemoryWorktreeRecords } from "../../src/server/worktrees/worktreeRecords.js"
import os from "node:os"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { memoryPeopleFiles, openPeople, type People } from "../../src/server/lead/people.js"
import { HANDOFF_REQUEST } from "../../src/server/lead/personJob.js"
import { memoryNotebooks } from "../../src/server/handover/notebooks.js"
import { createPoller, type Poller } from "../../src/server/engine/poller.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { messageSource, openStore, type Store } from "../../src/server/messages/store.js"
import { sessionHeaders } from "./session.js"
import { fakeEngine, sampleSnapshot, type FakeEngine } from "./fakes.js"

const KEY = "session-key-123"
const COOKIE = sessionHeaders(KEY)
const RAE = { name: "Rae", role: "reviewer", avatar: null, spaces: [{ workspaceId: "w1", label: "alpha", access: "read" }], mode: "ask" }

let dir: string
let store: Store
let engine: FakeEngine
let poller: Poller
let people: People
let app: FastifyInstance
let peopleFiles: ReturnType<typeof memoryPeopleFiles>
let notebooks: ReturnType<typeof memoryNotebooks>

async function setup(): Promise<void> {
  engine = fakeEngine(sampleSnapshot())
  poller = createPoller(engine, store)
  await poller.tick()
  peopleFiles = memoryPeopleFiles()
  people = await openPeople(peopleFiles)
  notebooks = memoryNotebooks()
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: await openSpaceHomes(dir), profile, sessionKey: KEY, hookToken: "t", webRoot: null, people, notebooks })
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-people-routes-"))
  store = await openStore(dir)
  await setup()
})
afterEach(async () => {
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) => app.inject({ method, url, headers: COOKIE, ...(payload === undefined ? {} : { payload: payload as object }) })

async function addRae(): Promise<string> {
  const created = await call("POST", "/api/people", RAE)
  expect(created.statusCode).toBe(201)
  return created.json().person.id
}

const start = (personId: string, workspaceId = "w1") => call("POST", `/api/spaces/${workspaceId}/agents`, { name: "rae", kind: "claude", cwd: dir, personId })

test("always on: no switch, an empty list at first, and a start naming an unknown person is refused", async () => {
  expect((await call("GET", "/api/people")).json()).toEqual({ people: [] })
  expect((await call("GET", "/api/people/x/memory")).statusCode).toBe(404)
  const refused = await start("x")
  expect(refused.json()).toEqual({ error: "person_not_found" })
  expect(engine.creates).toEqual([])
  const state = (await call("GET", "/api/state")).json()
  expect(state.people).toBeUndefined()
})

test("a start without a person is unchanged", async () => {
  expect((await call("POST", "/api/spaces/w1/agents", { name: "plain", kind: "claude", cwd: dir })).statusCode).toBe(201)
  expect(people.jobs()).toEqual([])
})

test("people are added, edited and removed; memory is read and written", async () => {
  const id = await addRae()
  expect((await call("GET", "/api/people")).json().people).toEqual([{ id, ...RAE }])
  expect((await call("POST", "/api/people", { ...RAE, name: "rae" })).json()).toEqual({ error: "name_taken" })
  expect((await call("POST", "/api/people", { ...RAE, mode: "yolo" })).json()).toEqual({ error: "bad_person" })
  expect((await call("PUT", `/api/people/${id}`, { ...RAE, role: "frontend" })).json().person.role).toBe("frontend")
  expect((await call("GET", `/api/people/${id}/memory`)).json()).toEqual({ text: "" })
  expect((await call("PUT", `/api/people/${id}/memory`, { text: "## Lessons\nRun tests." })).statusCode).toBe(204)
  expect((await call("GET", `/api/people/${id}/memory`)).json()).toEqual({ text: "## Lessons\nRun tests." })
  expect((await call("DELETE", `/api/people/${id}`)).statusCode).toBe(204)
  expect((await call("GET", "/api/people")).json().people).toEqual([])
})

test("an invite into a space the person may not use is refused with a reason, before anything is made", async () => {
  const id = await addRae()
  engine.snap?.spaces.push({ id: "w2", label: "beta" })
  await poller.tick()
  const refused = await start(id, "w2")
  expect(refused.statusCode).toBe(403)
  expect(refused.json()).toMatchObject({ error: "not_allowed", reason: expect.stringContaining("Rae is not allowed") })
  expect(engine.creates).toEqual([])
})


test("an invite starts a job with the person's limits; its first message carries role, memory, space and task", async () => {
  const id = await addRae()
  await people.setMemory(id, "## Lessons\nRun the tests first.")
  const started = await start(id)
  expect(started.statusCode).toBe(201)
  expect(people.job("w1:p9")).toMatchObject({ personId: id, workspaceId: "w1", access: "read", mode: "ask" })
  engine.snap?.agents.push({ paneId: "w1:p9", tabId: "w1:t9", workspaceId: "w1", name: "rae", agentType: "claude", status: "idle", sessionId: null, cwd: dir })
  await poller.tick()
  expect((await call("POST", "/api/messages", { paneId: "w1:p9", text: "Review the auth PR" })).statusCode).toBe(200)
  const typed = engine.prompts.at(-1)?.[1] ?? ""
  expect(typed.startsWith("Review the auth PR")).toBe(true)
  expect(typed).toContain("You are Rae")
  expect(typed).toContain("Your role: reviewer.")
  expect(typed).toContain("read-only")
  expect(typed).toContain("Run the tests first.")
  const agent = (await call("GET", "/api/state")).json().agents.find((candidate: { paneId: string }) => candidate.paneId === "w1:p9")
  expect(agent.person).toEqual({ id, name: "Rae", readOnly: true, handoff: null })
})

test("the handoff is asked once and its reply is appended to memory as written, with a note", async () => {
  const id = await addRae()
  await people.addJob({ paneId: "w1:p1", personId: id, workspaceId: "w1", access: "edit", mode: "auto", at: Date.now() })
  await store.add({ kind: "prompt", ...messageSource({ workspaceId: "w1", paneId: "w1:p1", agentType: "claude", name: "alpha" }), text: "Fix the login bug", queued: false })
  expect((await call("POST", "/api/agents/w1:p1/handoff")).statusCode).toBe(204)
  expect(engine.prompts.at(-1)?.[1]).toContain(HANDOFF_REQUEST)
  expect((await call("POST", "/api/agents/w1:p1/handoff")).json()).toEqual({ error: "already_asked" })
  await new Promise((resolve) => setTimeout(resolve, 5))
  await store.add({ kind: "reply", ...messageSource({ workspaceId: "w1", paneId: "w1:p1", agentType: "claude", name: "alpha" }), text: "Done: fixed login.\nOpen: tests.", transcriptPath: "" })
  await poller.tick()
  await poller.tick()
  const memory = await people.memory(id)
  expect(memory).toMatch(/^## \d{4}-\d{2}-\d{2} · alpha · Fix the login bug\nDone: fixed login.\nOpen: tests.\n$/)
  expect(store.notes().map((note) => note.text)).toEqual([expect.stringContaining("Rae's handoff (2 lines) is saved")])
  expect(people.job("w1:p1")?.handedOff).toBe(true)
})

test("with a notebook, the handoff is drawn from it and the notebook is kept with the job", async () => {
  const id = await addRae()
  await people.addJob({ paneId: "w1:p1", personId: id, workspaceId: "w1", access: "edit", mode: "auto", at: Date.now() })
  notebooks.files.set("w1:p1", "## Decisions\nKeep the old parser.")
  expect((await call("POST", "/api/agents/w1:p1/handoff")).statusCode).toBe(204)
  const asked = engine.prompts.at(-1)?.[1] ?? ""
  expect(asked).toContain(HANDOFF_REQUEST)
  expect(asked).toContain("Keep the old parser.")
  await new Promise((resolve) => setTimeout(resolve, 5))
  const reply = await store.add({ kind: "reply", ...messageSource({ workspaceId: "w1", paneId: "w1:p1", agentType: "claude", name: "alpha" }), text: "Learned: keep the old parser.", transcriptPath: "" })
  await poller.tick()
  await poller.tick()
  expect([...peopleFiles.jobNotebooks.entries()]).toEqual([[`${id}/jobs/${reply.at.slice(0, 10)}.md`, "## Decisions\nKeep the old parser."]])
})

test("a busy agent is not asked for a handoff; a plain agent has none", async () => {
  const id = await addRae()
  await people.addJob({ paneId: "w1:p2", personId: id, workspaceId: "w1", access: "edit", mode: "auto", at: Date.now() })
  expect((await call("POST", "/api/agents/w1:p2/handoff")).json()).toEqual({ error: "agent_busy" })
  expect(people.job("w1:p2")?.handoffAskedAt).toBeUndefined()
  expect((await call("POST", "/api/agents/w1:p1/handoff")).statusCode).toBe(404)
})

test("jobs whose agent is gone are forgotten after a while", async () => {
  const id = await addRae()
  await people.addJob({ paneId: "w1:gone", personId: id, workspaceId: "w1", access: "edit", mode: "auto", at: Date.now() - 11 * 60_000 })
  await people.addJob({ paneId: "w1:new", personId: id, workspaceId: "w1", access: "edit", mode: "auto", at: Date.now() })
  await poller.tick()
  expect(people.jobs().map((job) => job.paneId)).toEqual(["w1:new"])
})

test("a person's job in a space that starts in the main checkout starts deferred, with the job saved first", async () => {
  await app.close()
  engine = fakeEngine(sampleSnapshot())
  poller = createPoller(engine, store)
  await poller.tick()
  people = await openPeople(memoryPeopleFiles())
  const homes = await openSpaceHomes(dir)
  await homes.setStartInMain({ id: "w1", label: "alpha" }, true)
  const records = createMemoryWorktreeRecords()
  const order: string[] = []
  const cleaner: WorktreeCleaner = {
    prepare: async (agent, repo, branch) => ({ paneId: agent.paneId, name: agent.name, repo, branch, base: "main" }),
    inspect: async () => {
      throw new Error("not used")
    },
    cleanUp: async () => "",
  }
  const start = engine.startAgent.bind(engine)
  engine.startAgent = async (...args) => {
    order.push(people.job("w1:p9") === null ? "start without job" : "start with job")
    return start(...args)
  }
  const profile = await openProfile(dir, { readGitConfig: async () => "", userName: () => "ada" })
  app = buildApp({ engine, store, poller, spaceHomes: homes, profile, sessionKey: KEY, hookToken: "t", webRoot: null, people, worktrees: records, worktreeCleaner: cleaner, worktreeHooksReady: async () => true })
  const id = await addRae()
  const repo = path.join(dir, "shop")
  await mkdir(path.join(repo, ".git"), { recursive: true })
  expect((await call("PUT", `/api/people/${id}`, { ...RAE, avatar: "cat" })).statusCode).toBe(200)
  const started = await call("POST", "/api/spaces/w1/agents", { name: "rae", kind: "claude", cwd: repo, worktree: true, personId: id })
  expect(started.statusCode).toBe(201)
  expect(engine.starts.at(-1)).toEqual(["rae", "claude", "w1:p9"])
  expect(records.find({ paneId: "w1:p9", name: "rae" })).toMatchObject({ branch: "worktree-rae", deferred: { addDirs: [] } })
  expect(people.job("w1:p9")).toMatchObject({ personId: id, mode: "ask" })
  expect(order).toEqual(["start with job"])
  engine.snap?.agents.push({ paneId: "w1:p9", tabId: "w1:t9", workspaceId: "w1", name: "rae", agentType: "claude", status: "idle", sessionId: null, cwd: repo })
  await poller.tick()
  expect(await avatarOf("w1:p9")).toBe("cat")
})

const avatarOf = async (paneId: string) => (await call("GET", "/api/state")).json().agents.find((candidate: { paneId: string }) => candidate.paneId === paneId)?.avatar

test("a job's agent wears the person's avatar, even with a model chosen; the owner can still change it", async () => {
  const id = await addRae()
  expect((await call("PUT", `/api/people/${id}`, { ...RAE, avatar: "owl" })).statusCode).toBe(200)
  const started = await call("POST", "/api/spaces/w1/agents", { name: "rae", kind: "claude", cwd: dir, personId: id, model: "opus" })
  expect(started.statusCode).toBe(201)
  engine.snap?.agents.push({ paneId: "w1:p9", tabId: "w1:t9", workspaceId: "w1", name: "rae", agentType: "claude", status: "idle", sessionId: null, cwd: dir })
  await poller.tick()
  expect(await avatarOf("w1:p9")).toBe("owl")
  expect((await call("PUT", "/api/agents/w1:p9/avatar", { expectName: "rae", avatar: "fox" })).statusCode).toBe(204)
  expect(await avatarOf("w1:p9")).toBe("fox")
})

test("a job for a person on the default face keeps the default", async () => {
  const id = await addRae()
  expect((await start(id)).statusCode).toBe(201)
  engine.snap?.agents.push({ paneId: "w1:p9", tabId: "w1:t9", workspaceId: "w1", name: "rae", agentType: "claude", status: "idle", sessionId: null, cwd: dir })
  await poller.tick()
  expect(await avatarOf("w1:p9")).toBeNull()
})
