import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { buildApp } from "../../src/server/http/app.js"
import { CLAUDE_HEADLESS } from "../../src/server/engine/claude/claudeHeadless.js"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { trackEngineHelpers } from "../../src/server/engine/engineReplies.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces } from "../../src/server/engine/engineSessions.js"
import type { HeadlessAgent } from "../../src/server/engine/headless.js"
import { spawnOwnedProcess, type OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createPermissionHost } from "../../src/server/permissions/permissionHost.js"
import { PERMISSION_MCP_ROUTE } from "../../src/server/permissions/permissionMcp.js"
import { createPermissionRequests, type PermissionRequests } from "../../src/server/permissions/permissions.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { createProcessEngine } from "../../src/server/engine/processEngine.js"
import { openProfile } from "../../src/server/settings/profile.js"
import { openSpaceHomes } from "../../src/server/spaces/spaceHomes.js"
import { openStore } from "../../src/server/messages/store.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"
import { RATE_WARNING_NOTE } from "../../src/server/engine/headless.js"
import type { Engine } from "../../src/server/engine/engine.js"
import { sessionHeaders } from "./session.js"
import type { PermissionMode } from "../../src/shared/permissionMode.js"
import { MODE_NOT_TAKEN_NOTE } from "../../src/server/engine/processEngine.js"

// The whole process engine against a fake `claude` (a node script, never the real binary), with Got6 listening on a free 127.0.0.1 port.
const FAKE_CLAUDE = fileURLToPath(new URL("../fixtures/fake-claude.mjs", import.meta.url))
const KEY = "session-key-e2e"
const FAKE_HEADLESS: HeadlessAgent = { ...CLAUDE_HEADLESS, launch: undefined, command: process.execPath, args: (resumeId, extra) => [FAKE_CLAUDE, ...CLAUDE_HEADLESS.args(resumeId, extra)] }

let dir: string
let app: FastifyInstance
let engine: Engine
let requests: PermissionRequests
let pushed: EngineEvent[]
let exits: Promise<void>[]
let subagents: ReturnType<typeof createSubagentTracker>
// Talk mode: which panes are the lead, whether Talk is on, and each run's start arguments.
let leads: Set<string>
let draftsOn: boolean
let spawned: string[][]
// Talk mode: the run counts turns instead of reading message ids (as for an agent kind without them).
let counted: boolean
// The space's permission mode, and variables added to each fake's environment.
let spaceMode: PermissionMode | undefined
let fakeEnv: Record<string, string>
// The lead's own mode (Settings), as main.ts reads it.
let leadMode: PermissionMode

beforeEach(async () => {
  leads = new Set()
  draftsOn = false
  spawned = []
  counted = false
  spaceMode = undefined
  fakeEnv = {}
  leadMode = "ask"
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-fake-claude-"))
  const store = await openStore(dir)
  const events = createMemoryEngineEvents()
  pushed = []
  events.subscribe((event) => {
    pushed.push(event)
  })
  subagents = createSubagentTracker()
  trackEngineHelpers(events, subagents)
  let url: string | null = null
  requests = createPermissionRequests()
  const host = createPermissionHost({ requests, dir, url: () => url })
  exits = []
  const spawn = (command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>): OwnedProcess => {
    const proc = spawnOwnedProcess(command, args, cwd, { ...env, ...fakeEnv })
    spawned.push([...args])
    exits.push(new Promise((resolve) => proc.onExit(() => resolve())))
    return proc
  }
  const homes = await openSpaceHomes(dir)
  engine = createProcessEngine({ allowRulesOf: (space) => homes.allowRules(space), sessions: createMemoryEngineSessions(), spaces: createMemoryEngineSpaces(), events, spawn, headlessFor: (kind) => (kind === "claude" ? (counted ? { ...FAKE_HEADLESS, answersById: false, reportsPickup: undefined } : FAKE_HEADLESS) : null), permissions: host, leadOf: (paneId) => leads.has(paneId), leadDraftsOn: () => draftsOn, leadModeOf: () => leadMode, // Unset: no mode, as with no permissionModeOf.
    permissionModeOf: () => spaceMode as PermissionMode, settleMs: 1500 })
  const poller = createPoller(engine, store)
  app = buildApp({ engine, store, poller, spaceHomes: homes, profile: await openProfile(dir), sessionKey: KEY, hookToken: "hook-token-e2e", webRoot: null, subagents, permissions: { endpoint: host, requests } })
  await app.listen({ host: "127.0.0.1", port: 0 })
  const address = app.server.address()
  if (address === null || typeof address === "string") throw new Error("no port")
  url = `http://127.0.0.1:${address.port}${PERMISSION_MCP_ROUTE}`
})

afterEach(async () => {
  const snapshot = await engine.snapshot()
  // Stops run side by side: each can take seconds.
  await Promise.all((snapshot?.spaces ?? []).map((space) => engine.closeWorkspace(space.id)))
  // Every process this test started has ended.
  await Promise.all(exits)
  requests.cancelAll()
  await app.close()
  await rm(dir, { recursive: true, force: true })
})

async function startAgent(name: string, lead = false): Promise<string> {
  const space = await engine.createWorkspace("Garden", dir)
  if (!space.ok) throw new Error("no space")
  const tab = await engine.createTab(space.workspaceId, dir, name)
  if (!tab.ok) throw new Error("no tab")
  if (lead) leads.add(tab.paneId)
  expect(await engine.startAgent(name, "claude", tab.paneId)).toEqual({ ok: true })
  return tab.paneId
}

const replies = (paneId: string): string[] => pushed.flatMap((event) => (event.kind === "reply" && event.paneId === paneId ? [event.text] : []))

test("Allow from the page lets the call run; Deny tells the agent why; the config file goes with the run", async () => {
  const paneId = await startAgent("fixer")
  expect(await engine.prompt(paneId, "ask npm test")).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  expect(requests.pending()[0]).toMatchObject({ paneId, toolName: "Bash", description: "npm test" })
  await vi.waitFor(async () => expect((await engine.snapshot())?.agents[0].status).toBe("blocked"))
  const answer = (id: string, decision: string) => app.inject({ method: "POST", url: `/api/permissions/${id}`, headers: sessionHeaders(KEY), payload: { decision } })
  expect((await answer(requests.pending()[0].id, "allow")).statusCode).toBe(200)
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["Ran it."]), { timeout: 10_000 })

  await engine.prompt(paneId, "ask rm -rf /")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  await answer(requests.pending()[0].id, "deny")
  await vi.waitFor(() => expect(replies(paneId).at(-1)).toBe("Not allowed: The user denied this in Got6."), { timeout: 10_000 })
  expect(await readdir(path.join(dir, "engine-runs"))).toHaveLength(1)
}, 30_000)

test("two agents at once: a helper shows while it works, usage and a rate-limit note arrive, and one crash leaves the other working", async () => {
  const first = await startAgent("lead")
  const second = await startAgent("tester")
  await engine.prompt(first, "helper")
  await engine.prompt(second, "hello")
  await vi.waitFor(() => expect(subagents.running(first, null, Date.now())).toEqual(["Check the beds"]), { timeout: 10_000 })
  await vi.waitFor(() => expect(replies(first)).toEqual(["The helper checked the beds."]), { timeout: 10_000 })
  expect(subagents.running(first, null, Date.now())).toEqual([])
  await vi.waitFor(() => expect(replies(second)).toEqual(["echo: hello"]), { timeout: 10_000 })
  expect(pushed).toContainEqual(expect.objectContaining({ kind: "usage", paneId: second, modelId: "claude-fake-1", costUsd: 0.01, context: expect.objectContaining({ size: 10000, inputTokens: 1000 }) }))
  expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId: second, text: RATE_WARNING_NOTE }))

  await engine.prompt(first, "crash")
  await vi.waitFor(() => expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId: first, text: expect.stringMatching(/exit code 3/) })), { timeout: 10_000 })
  await engine.prompt(second, "still there?")
  await vi.waitFor(() => expect(replies(second)).toContain("echo: still there?"), { timeout: 10_000 })
  // The crashed one resumes its own session in a new process.
  await engine.prompt(first, "back")
  await vi.waitFor(() => expect(replies(first)).toContain("echo: back"), { timeout: 10_000 })
}, 30_000)

const PARTIAL = "--include-partial-messages"

test("Talk on: the lead's run streams its reply as it writes it, and the reply is still stored once, whole", async () => {
  draftsOn = true
  const paneId = await startAgent("lead", true)
  expect(spawned.at(-1)).toContain(PARTIAL)
  const said = "Sure. I will check the login bug now, and tell you what I find."
  const sent = await engine.prompt(paneId, `say ${said}\n\nTalk mode, from Got6: answer in 1-3 short spoken sentences.`)
  expect(sent).toMatchObject({ ok: true, turn: { turn: 1 } })
  const ticket = sent.ok && sent.turn ? sent.turn : { run: 0, sent: 0, turn: 0 }
  const draftOf = (t = ticket) => engine.turnSaid?.(paneId, t).draft ?? null
  // Mid-turn: a growing start of the reply, the helper's text left out, and no reply stored yet.
  const seen: string[] = []
  await vi.waitFor(
    () => {
      const draft = draftOf()
      if (draft !== null) seen.push(draft)
      expect(draft?.length ?? 0).toBeGreaterThan(12)
    },
    { timeout: 10_000, interval: 20 },
  )
  expect(replies(paneId)).toEqual([])
  for (const draft of seen) {
    expect(said.startsWith(draft)).toBe(true)
    expect(draft).not.toContain("HELPER")
  }
  await vi.waitFor(() => expect(replies(paneId)).toEqual([said]), { timeout: 10_000 })
  // The turn ended as before: one usage report, idle, and the draft gone.
  expect(pushed.filter((event) => event.kind === "usage" && event.paneId === paneId)).toHaveLength(1)
  expect(pushed.filter((event) => event.kind === "status" && event.paneId === paneId).at(-1)).toMatchObject({ status: "idle" })
  expect(engine.turnSaid?.(paneId, ticket)).toEqual({ draft: null, reply: said, done: true })
  // A second turn: a fresh draft, again one reply.
  await engine.prompt(paneId, "say Done.")
  await vi.waitFor(() => expect(replies(paneId)).toEqual([said, "Done."]), { timeout: 10_000 })
}, 30_000)

test("Talk on, lead busy: a message sent mid-turn waits for its own turn; the earlier turn's draft and reply are never its", async () => {
  draftsOn = true
  const paneId = await startAgent("lead", true)
  const earlier = "The release notes are drafted and the tests pass on main."
  const first = await engine.prompt(paneId, `say ${earlier}`)
  await vi.waitFor(() => expect(first.ok && first.turn ? engine.turnSaid?.(paneId, first.turn).draft?.length ?? 0 : 0).toBeGreaterThan(6), { timeout: 10_000, interval: 20 })
  const talk = await engine.prompt(paneId, "say Two PRs are open.")
  expect(talk).toMatchObject({ ok: true, turn: { turn: 2 } })
  const ticket = talk.ok && talk.turn ? talk.turn : { run: 0, sent: 0, turn: 0 }
  // Until the earlier turn ends, nothing of it is this message's.
  const seen: { draft: string | null; reply: string | null; done: boolean }[] = []
  await vi.waitFor(
    () => {
      const said = engine.turnSaid?.(paneId, ticket)
      if (said) seen.push(said)
      expect(said?.done).toBe(true)
    },
    { timeout: 15_000, interval: 20 },
  )
  expect(replies(paneId)).toEqual([earlier, "Two PRs are open."])
  for (const said of seen) {
    for (const text of [said.draft, said.reply]) if (text !== null) expect("Two PRs are open.".startsWith(text)).toBe(true)
  }
  expect(seen.at(-1)).toEqual({ draft: null, reply: "Two PRs are open.", done: true })
  expect(seen.some((said) => said.draft !== null)).toBe(true)
}, 30_000)

// Follows one message's turn as Talk's poll does, until it is done; returns everything it saw.
async function follow(paneId: string, sent: Awaited<ReturnType<Engine["prompt"]>>) {
  const ticket = sent.ok && sent.turn ? sent.turn : { run: 0, sent: 0, turn: 0 }
  const seen: { draft: string | null; reply: string | null; done: boolean }[] = []
  await vi.waitFor(
    () => {
      const said = engine.turnSaid?.(paneId, ticket)
      if (said) seen.push(said)
      expect(said?.done).toBe(true)
    },
    { timeout: 15_000, interval: 20 },
  )
  return seen
}
const texts = (seen: { draft: string | null; reply: string | null }[]) => seen.flatMap((said) => [said.draft, said.reply]).filter((text) => text !== null)

test("Talk, lead folds a message into its running turn: by message id, that message gets that turn's answer and the next message its own", async () => {
  draftsOn = true
  const paneId = await startAgent("lead", true)
  await engine.prompt(paneId, "work Checking the logs.")
  await vi.waitFor(() => expect(pushed.some((event) => event.kind === "status" && event.paneId === paneId && event.status === "working")).toBe(true), { timeout: 10_000 })
  // Sent while the turn works; the fake picks it up between tool calls instead of giving it a turn of its own.
  const folded = await engine.prompt(paneId, "say Two PRs are open.")
  const seen = await follow(paneId, folded)
  expect(seen.at(-1)).toEqual({ draft: null, reply: "Two PRs are open.", done: true })
  // What the turn wrote before it picked the message up was never this message's.
  for (const text of texts(seen)) expect("Two PRs are open.".startsWith(text)).toBe(true)
  // The next message gets its own reply, not one turn off.
  const next = await engine.prompt(paneId, "say All green.")
  const after = await follow(paneId, next)
  expect(after.at(-1)).toEqual({ draft: null, reply: "All green.", done: true })
  expect(replies(paneId)).toEqual(["Two PRs are open.", "All green."])
}, 40_000)

test("Talk, lead folds a message into its running turn, counted (no ids): it says nothing for it, never a later reply, and the count heals", async () => {
  counted = true
  draftsOn = true
  const paneId = await startAgent("lead", true)
  await engine.prompt(paneId, "work Checking the logs.")
  await vi.waitFor(() => expect(pushed.some((event) => event.kind === "status" && event.paneId === paneId && event.status === "working")).toBe(true), { timeout: 10_000 })
  const folded = await engine.prompt(paneId, "say Two PRs are open.")
  expect(folded).toMatchObject({ ok: true, turn: { turn: 2 } })
  // The turn that ended answered it, but counted it looks like an earlier message's turn: Talk waits, then the run
  // settles (quiet after the turn) and Talk says nothing for it.
  const seen = await follow(paneId, folded)
  expect(seen.at(-1)).toEqual({ draft: null, reply: null, done: true })
  expect(texts(seen)).toEqual([])
  // The next message gets its own reply; the folded one still gets nothing, never that reply.
  const next = await engine.prompt(paneId, "say All green.")
  expect(next).toMatchObject({ ok: true, turn: { turn: 2 } })
  expect((await follow(paneId, next)).at(-1)).toEqual({ draft: null, reply: "All green.", done: true })
  expect(engine.turnSaid?.(paneId, folded.ok && folded.turn ? folded.turn : { run: 0, sent: 0, turn: 0 })).toEqual({ draft: null, reply: null, done: true })
}, 40_000)

test("Talk off, or not the lead: no partial messages are asked for and there is never a draft", async () => {
  draftsOn = true
  const other = await startAgent("tester")
  expect(spawned.at(-1)).not.toContain(PARTIAL)
  draftsOn = false
  const lead = await startAgent("lead", true)
  expect(spawned.at(-1)).not.toContain(PARTIAL)
  const toLead = await engine.prompt(lead, "say Hello there, all good.")
  const toOther = await engine.prompt(other, "say Fine.")
  const drafts: (string | null)[] = []
  const look = () => {
    for (const [pane, sent] of [[lead, toLead], [other, toOther]] as const) if (sent.ok && sent.turn) drafts.push(engine.turnSaid?.(pane, sent.turn).draft ?? null)
  }
  await vi.waitFor(() => (look(), expect(replies(lead)).toEqual(["Hello there, all good."])), { timeout: 10_000, interval: 20 })
  await vi.waitFor(() => (look(), expect(replies(other)).toEqual(["Fine."])), { timeout: 10_000, interval: 20 })
  expect(drafts.length).toBeGreaterThan(0)
  expect(drafts.every((draft) => draft === null)).toBe(true)
}, 30_000)

test("stopping an agent while a request waits denies it and removes its config file", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "ask ls")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  const snapshot = await engine.snapshot()
  await engine.closeTab(snapshot?.agents[0].tabId ?? "")
  expect(requests.pending()).toEqual([])
  expect(await readdir(path.join(dir, "engine-runs"))).toEqual([])
}, 30_000)

test("a message sent to a busy agent is taken in when it picks it up mid-turn, before the turn's reply", async () => {
  const paneId = await startAgent("fixer")
  const taken = (): string[] => pushed.flatMap((event) => (event.kind === "taken" ? event.ids : []))
  const first = await engine.prompt(paneId, "work on it")
  await vi.waitFor(() => expect(taken()).toHaveLength(1), { timeout: 10_000 })
  const second = await engine.prompt(paneId, "say also this")
  if (!first.ok || !second.ok || second.pickup === undefined) throw new Error("not sent")
  expect(taken()).toEqual([first.pickup])
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["also this"]), { timeout: 10_000 })
  expect(taken()).toContain(second.pickup)
  const pickedUp = pushed.findIndex((event) => event.kind === "taken" && second.pickup !== undefined && event.ids.includes(second.pickup))
  expect(pickedUp).toBeLessThan(pushed.findIndex((event) => event.kind === "reply"))
}, 30_000)

test("a lead's text before a tool call is pushed as an update, never a reply, and cleared before the reply", async () => {
  const paneId = await startAgent("lead", true)
  await engine.prompt(paneId, "update the beds")
  await vi.waitFor(() => expect(pushed).toContainEqual({ kind: "update", paneId, text: "Checking the beds." }), { timeout: 10_000 })
  expect(replies(paneId)).toEqual([])
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["the beds"]), { timeout: 10_000 })
  expect(pushed.filter((event) => event.kind === "update")).toEqual([{ kind: "update", paneId, text: "Checking the beds." }, { kind: "update", paneId, text: null }])
  expect(pushed.findIndex((event) => event.kind === "update" && event.text === null)).toBeLessThan(pushed.findIndex((event) => event.kind === "reply"))
}, 30_000)

test("a space's new mode reaches a running agent from its next turn, in the same process", async () => {
  spaceMode = "ask"
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "mode")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["mode: default"]), { timeout: 10_000 })
  spaceMode = "auto"
  engine.applyModes?.(null)
  await engine.prompt(paneId, "mode")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["mode: default", "mode: auto"]), { timeout: 10_000 })
  expect(spawned).toHaveLength(1)
}, 30_000)

test("a mode the agent won't take live: it restarts on the same chat when idle, and the message is sent once", async () => {
  spaceMode = "ask"
  fakeEnv = { FAKE_CLAUDE_KEEP_MODE: "1" }
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "mode")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["mode: default"]), { timeout: 10_000 })
  spaceMode = "auto"
  engine.applyModes?.(null)
  await vi.waitFor(() => expect(pushed).toContainEqual(expect.objectContaining({ kind: "note", paneId, text: MODE_NOT_TAKEN_NOTE })), { timeout: 10_000 })
  expect(await engine.prompt(paneId, "mode")).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["mode: default", "mode: auto"]), { timeout: 10_000 })
  expect(spawned).toHaveLength(2)
  expect(spawned[1]).toEqual(expect.arrayContaining(["--resume", "--permission-mode", "auto"]))
}, 30_000)

// Auto mode blocks a call: the PermissionDenied hook reaches Got6 (server.json in the hook's data folder, as Got6 writes it).
async function hookHome(): Promise<void> {
  const address = app.server.address()
  if (address === null || typeof address === "string") throw new Error("no port")
  await writeFile(path.join(dir, "server.json"), JSON.stringify({ port: address.port, hookToken: "hook-token-e2e" }))
  fakeEnv = { GOT6_HOOK_HOME: dir }
}

const notes = (paneId: string): string[] => pushed.flatMap((event) => (event.kind === "note" && event.paneId === paneId ? [event.text] : []))

test("an Auto block shows a card; Allow lets that one call run, with no second card, and Auto comes back", async () => {
  spaceMode = "auto"
  await hookHome()
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "blocked rm -rf build")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  expect(requests.pending()[0]).toMatchObject({ paneId, toolName: "Bash", description: "rm -rf build", blocked: { by: "Claude Code", reason: "Runs a command that deletes files." } })
  const card = requests.pending()[0].id
  expect((await app.inject({ method: "POST", url: `/api/permissions/${card}`, headers: sessionHeaders(KEY), payload: { decision: "allow" } })).statusCode).toBe(200)
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["Ran it."]), { timeout: 15_000 })
  expect(requests.pending()).toEqual([])
  // The allowed call is not reported as denied.
  expect(notes(paneId).filter((text) => /denied|blocked/i.test(text))).toEqual([])
  await engine.prompt(paneId, "mode")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["Ran it.", "mode: auto"]), { timeout: 10_000 })
  expect(spawned).toHaveLength(1)
}, 30_000)

test("the lead in Auto: a block shows a card too, and Allow lets that one call run without a restart", async () => {
  spaceMode = "auto"
  leadMode = "auto"
  await hookHome()
  const paneId = await startAgent("lead", true)
  await engine.prompt(paneId, "blocked rm -rf build")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  expect(requests.pending()[0]).toMatchObject({ paneId, blocked: { by: "Claude Code" } })
  await app.inject({ method: "POST", url: `/api/permissions/${requests.pending()[0].id}`, headers: sessionHeaders(KEY), payload: { decision: "allow" } })
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["Ran it."]), { timeout: 15_000 })
  await engine.prompt(paneId, "mode")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["Ran it.", "mode: auto"]), { timeout: 10_000 })
  expect(spawned).toHaveLength(1)
}, 30_000)

test("the lead's own switch reaches the running lead from its next turn, with no restart", async () => {
  spaceMode = "auto"
  const paneId = await startAgent("lead", true)
  await engine.prompt(paneId, "mode")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["mode: default"]), { timeout: 10_000 })
  leadMode = "auto"
  engine.applyModes?.(null)
  await engine.prompt(paneId, "mode")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["mode: default", "mode: auto"]), { timeout: 10_000 })
  expect(spawned).toHaveLength(1)
}, 30_000)

test("an Auto block the owner denies stays blocked, and the chat line says who blocked it and the answer", async () => {
  spaceMode = "auto"
  await hookHome()
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "blocked rm -rf build")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  await app.inject({ method: "POST", url: `/api/permissions/${requests.pending()[0].id}`, headers: sessionHeaders(KEY), payload: { decision: "deny" } })
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["Not allowed."]), { timeout: 15_000 })
  await vi.waitFor(() => expect(notes(paneId)).toContainEqual(expect.stringMatching(/^Claude Code's Auto check blocked .+, and you said no\./)), { timeout: 10_000 })
  await engine.prompt(paneId, "mode")
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["Not allowed.", "mode: auto"]), { timeout: 10_000 })
}, 30_000)

test("Don't ask again: the rule is saved for the space, the call runs, and the agent restarts with it before its next message", async () => {
  const paneId = await startAgent("fixer")
  expect(await engine.prompt(paneId, "ask npm test -- --run")).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  const [ask] = requests.pending()
  expect(ask).toMatchObject({ toolName: "Bash", rule: "Bash(npm test:*)" })
  const answer = (decision: string) => app.inject({ method: "POST", url: `/api/permissions/${ask!.id}`, headers: sessionHeaders(KEY), payload: { decision } })
  expect((await answer("always")).statusCode).toBe(200)
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["Ran it."]), { timeout: 10_000 })
  const space = (await engine.snapshot())?.spaces[0]
  const rules = await app.inject({ method: "GET", url: `/api/spaces/${space!.id}/allow-rules`, headers: sessionHeaders(KEY) })
  expect(rules.json()).toEqual({ rules: ["Bash(npm test:*)"] })
  // The next message restarts it on the same chat with the rule; the same command then runs unasked.
  expect(await engine.prompt(paneId, "ask npm test")).toMatchObject({ ok: true })
  await vi.waitFor(() => expect(replies(paneId)).toEqual(["Ran it.", "Ran it."]), { timeout: 10_000 })
  expect(requests.pending()).toEqual([])
  expect(spawned).toHaveLength(2)
  expect(spawned[1]).toEqual(expect.arrayContaining(["--resume", "--allowedTools"]))
  expect(spawned[1]![spawned[1]!.indexOf("--allowedTools") + 1]).toContain("Bash(npm test:*)")
  // Removed in Settings: the next message restarts it without the rule, so it asks again.
  const removed = await app.inject({ method: "DELETE", url: `/api/spaces/${space!.id}/allow-rules`, headers: sessionHeaders(KEY), payload: { rule: "Bash(npm test:*)" } })
  expect(removed.statusCode).toBe(204)
  await engine.prompt(paneId, "ask npm test")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  expect(spawned).toHaveLength(3)
  expect(spawned[2]![spawned[2]!.indexOf("--allowedTools") + 1]).not.toContain("Bash(npm test:*)")
}, 30_000)

test("a risky call offers no rule, and \"always\" is refused for it", async () => {
  const paneId = await startAgent("fixer")
  await engine.prompt(paneId, "ask git push origin main")
  await vi.waitFor(() => expect(requests.pending()).toHaveLength(1), { timeout: 10_000 })
  const [ask] = requests.pending()
  expect(ask!.rule).toBeUndefined()
  const refused = await app.inject({ method: "POST", url: `/api/permissions/${ask!.id}`, headers: sessionHeaders(KEY), payload: { decision: "always" } })
  expect(refused.json()).toEqual({ error: "no_rule" })
  expect(requests.pending()).toHaveLength(1)
  await app.inject({ method: "POST", url: `/api/permissions/${ask!.id}`, headers: sessionHeaders(KEY), payload: { decision: "deny" } })
}, 30_000)
