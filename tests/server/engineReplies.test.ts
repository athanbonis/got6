import { rm } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { EngineAgent } from "../../src/server/engine/engine.js"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { storeEngineNotes, storeEngineReplies } from "../../src/server/engine/engineReplies.js"
import { reportEngineUsage } from "../../src/server/usage/usage.js"
import { PAGE_SIZE, RECENT_IN_STATE } from "../../src/server/messages/messageWindow.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { tempDir } from "./tempDir.js"

const AGENT: EngineAgent = { paneId: "m1", tabId: "t1", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: "s1", cwd: "C:/work" }

let dir: string
let store: Store

beforeEach(async () => {
  dir = await tempDir("got6-engine-replies-")
  store = await openStore(dir)
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function connect(agents: EngineAgent[] = [AGENT]) {
  const events = createMemoryEngineEvents()
  storeEngineReplies(events, { store, findAgent: (paneId) => agents.find((agent) => agent.paneId === paneId) })
  return events
}

test("a pushed reply is stored once, answering the pane's last prompt", async () => {
  await store.setManaged("m1")
  const prompt = await store.add({ kind: "prompt", workspaceId: "w1", paneId: "m1", agentName: "fixer", agentType: "claude", text: "Fix it", queued: false })
  const events = connect()
  events.push({ kind: "reply", paneId: "m1", replyId: "r1", text: "Fixed.", sessionId: "s1" })
  events.push({ kind: "reply", paneId: "m1", replyId: "r1", text: "Fixed.", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(2))
  expect(store.all()[1]).toMatchObject({ kind: "reply", paneId: "m1", agentName: "fixer", text: "Fixed.", replyTo: prompt.id, sessionId: "s1", transcriptPath: "" })
})

test("a reply keeps the agent kind's history reference for its session; none without one", async () => {
  await store.setManaged("m1")
  const events = createMemoryEngineEvents()
  storeEngineReplies(events, { store, findAgent: () => AGENT, transcriptRef: (kind, session) => (kind === "claude" ? `ref:${session}` : "") })
  events.push({ kind: "reply", paneId: "m1", replyId: "r1", text: "one", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(1))
  expect(store.all()[0]).toMatchObject({ transcriptPath: "ref:s1" })
})

test("the reference is given the agent, so it can name the account the agent runs on", async () => {
  await store.setManaged("m1")
  const events = createMemoryEngineEvents()
  storeEngineReplies(events, { store, findAgent: () => AGENT, transcriptRef: (_kind, session, agent) => `ref:${session}@${agent.paneId}/${agent.name}` })
  events.push({ kind: "reply", paneId: "m1", replyId: "r1", text: "one", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(1))
  expect(store.all()[0]).toMatchObject({ transcriptPath: "ref:s1@m1/fixer" })
})

test("replies from unknown, unmanaged, other-session or empty turns are dropped; status stores nothing", async () => {
  await store.setManaged("m1")
  const events = connect()
  events.push({ kind: "reply", paneId: "gone", replyId: "r1", text: "x", sessionId: null })
  events.push({ kind: "reply", paneId: "m1", replyId: "r2", text: "x", sessionId: "other" })
  events.push({ kind: "reply", paneId: "m1", replyId: "r3", text: "  ", sessionId: "s1" })
  events.push({ kind: "status", paneId: "m1", status: "working" })
  const unmanaged = createMemoryEngineEvents()
  storeEngineReplies(unmanaged, { store, findAgent: () => ({ ...AGENT, paneId: "m9" }) })
  unmanaged.push({ kind: "reply", paneId: "m9", replyId: "r4", text: "x", sessionId: null })
  events.push({ kind: "reply", paneId: "m1", replyId: "r5", text: "kept", sessionId: null })
  await vi.waitFor(() => expect(store.all()).toHaveLength(1))
  expect(store.all()[0]).toMatchObject({ text: "kept", sessionId: "s1" })
})

test("a pushed note is stored as a quiet channel line, even for an agent that is gone", async () => {
  const events = createMemoryEngineEvents()
  storeEngineNotes(events, store)
  events.push({ kind: "note", paneId: "m9", workspaceId: "w1", agentName: "fixer", text: "It stopped." })
  events.push({ kind: "note", paneId: "m9", workspaceId: "w1", agentName: "fixer", text: " " })
  await vi.waitFor(() => expect(store.notes()).toHaveLength(1))
  expect(store.notes()[0]).toMatchObject({ kind: "note", paneId: "m9", workspaceId: "w1", agentName: "fixer", text: "It stopped." })
  expect(store.all()).toEqual([])
})

test("pushed usage reaches the tracker as a report with no plan windows", () => {
  const events = createMemoryEngineEvents()
  const reports: unknown[] = []
  reportEngineUsage(events, { report: (agent, body, now) => reports.push({ agent: agent.paneId, body, now }) }, (paneId) => (paneId === "m1" ? AGENT : undefined), () => 42)
  const context = { size: 1000, usedPercentage: 10, inputTokens: 100, outputTokens: 5, compactWindow: null }
  events.push({ kind: "usage", paneId: "gone", sessionId: null, modelId: null, context, costUsd: null })
  events.push({ kind: "usage", paneId: "m1", sessionId: "s1", modelId: "m", context, costUsd: 0.1 })
  expect(reports).toEqual([{ agent: "m1", body: { paneId: "m1", sessionId: "s1", modelId: "m", context, limits: { fiveHour: null, sevenDay: null }, costUsd: 0.1 }, now: 42 }])
})

test("each stored reply is passed on once stored", async () => {
  await store.setManaged("m1")
  const events = createMemoryEngineEvents()
  const stored: string[] = []
  storeEngineReplies(events, { store, findAgent: () => AGENT, stored: (message) => stored.push(message.id) })
  events.push({ kind: "reply", paneId: "m1", replyId: "r1", text: "Done.", sessionId: "s1" })
  events.push({ kind: "reply", paneId: "m1", replyId: "r2", text: " ", sessionId: "s1" })
  await vi.waitFor(() => expect(stored).toHaveLength(1))
  expect(stored).toEqual([store.all()[0]?.id])
})

test("a reply with a log keeps its turn id, and the log learns the message id", async () => {
  await store.setManaged("m1")
  const events = createMemoryEngineEvents()
  const linked: string[][] = []
  storeEngineReplies(events, { store, findAgent: () => AGENT, linked: (paneId, turnId, messageId) => linked.push([paneId, turnId, messageId]) })
  events.push({ kind: "reply", paneId: "m1", replyId: "r1", text: "Done.", sessionId: "s1", activity: "turn1" })
  events.push({ kind: "reply", paneId: "m1", replyId: "r2", text: "No log.", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(2))
  const [withLog, without] = store.all()
  expect(withLog).toMatchObject({ kind: "reply", activity: "turn1" })
  expect(without).not.toHaveProperty("activity")
  expect(linked).toEqual([["m1", "turn1", withLog?.id]])
})

test("the marker alone is stored marked quiet whatever it answers, with whitespace and case around it", async () => {
  await store.setManaged("m1")
  const events = connect()
  await store.add({ kind: "prompt", workspaceId: "w1", paneId: "m1", agentName: "fixer", agentType: "claude", text: "alpha replied:\nTests pass.\nTell the owner only what needs them or that their job is done; otherwise reply with just (quiet)", queued: false, source: "got6", noteKind: "wake" })
  events.push({ kind: "reply", paneId: "m1", replyId: "r1", text: " (Quiet) ", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(2))
  expect(store.all()[1]).toMatchObject({ kind: "reply", text: " (Quiet) ", quiet: true, heard: "alpha replied:\nTests pass." })
  // An owner's message with no reaction: still quiet.
  await store.add({ kind: "prompt", workspaceId: "w1", paneId: "m1", agentName: "fixer", agentType: "claude", text: "How is it going?", queued: false })
  events.push({ kind: "reply", paneId: "m1", replyId: "r2", text: "\n(quiet)\n", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(4))
  expect(store.all()[3]).toMatchObject({ kind: "reply", quiet: true })
  expect(store.all()[3]).not.toHaveProperty("heard")
  // Anything more than the marker is shown as written.
  await store.add({ kind: "prompt", workspaceId: "w1", paneId: "m1", agentName: "fixer", agentType: "claude", text: "And?", queued: false })
  events.push({ kind: "reply", paneId: "m1", replyId: "r3", text: "(quiet) ok", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(6))
  expect(store.all()[5]).not.toHaveProperty("quiet")
})

test("an emoji beside the lead's quiet marker becomes a reaction on the owner's message it answers", async () => {
  await store.setManaged("m1")
  const from = { workspaceId: "w1", paneId: "m1", agentName: "fixer", agentType: "claude" }
  const events = createMemoryEngineEvents()
  let lead = true
  const stored: string[] = []
  storeEngineReplies(events, { store, findAgent: () => AGENT, isLead: () => lead, addLeadReaction: (id, emoji) => store.addLeadReaction(id, emoji), stored: (message) => stored.push(message.id) })
  const say = async (text: string) => {
    const count = stored.length
    events.push({ kind: "reply", paneId: "m1", replyId: `r${count}`, text, sessionId: "s1" })
    await vi.waitFor(() => expect(stored).toHaveLength(count + 1))
    expect(store.all().at(-1)).toMatchObject({ kind: "reply", quiet: true })
  }
  const given = () => store.leadReactions().map(({ messageId, emoji }) => [messageId, emoji])
  const asked = await store.add({ ...from, kind: "prompt", text: "Thanks", queued: false })
  await store.addLeadReaction(asked.id, "👍")
  await say("👍 ✅ (quiet)")
  expect(given()).toEqual([[asked.id, "👍"], [asked.id, "✅"]])
  // It answers only Got6's note, or a message the lead has not seen: no reaction.
  await store.add({ ...from, kind: "prompt", text: "alpha replied", queued: false, source: "got6", noteKind: "wake" })
  await say("👀 (quiet)")
  await store.add({ ...from, kind: "prompt", text: "One more", queued: true, pickup: true })
  await say("👀 (quiet)")
  // Another agent is not the lead.
  lead = false
  await store.add({ ...from, kind: "prompt", text: "Ok", queued: false })
  await say("✅ (quiet)")
  expect(given()).toHaveLength(2)
})

test("the lead's notebook reply is stored quiet; an interim one is not", async () => {
  await store.setManaged("m1")
  const events = createMemoryEngineEvents()
  let helpers = true
  storeEngineReplies(events, { store, findAgent: () => AGENT, interim: () => helpers, keepQuiet: (_agent, text) => text.startsWith("## Goal") })
  events.push({ kind: "reply", paneId: "m1", replyId: "r1", text: "## Goal\nShip", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(1))
  helpers = false
  events.push({ kind: "reply", paneId: "m1", replyId: "r2", text: "## Goal\nShip", sessionId: "s1" })
  events.push({ kind: "reply", paneId: "m1", replyId: "r3", text: "API Error", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(3))
  expect(store.all().map((message) => message.kind === "reply" && message.quiet === true)).toEqual([false, true, false])
  expect(store.all()[1]).not.toHaveProperty("heard")
})

test("a reply keeps the spaces its turn touched; a reply with none, or a quiet one, has no field", async () => {
  await store.setManaged("m1")
  const events = createMemoryEngineEvents()
  const taken: string[][] = [["w1", "w2"], []]
  storeEngineReplies(events, { store, findAgent: (paneId) => (paneId === "m1" ? AGENT : undefined), turnSpaces: () => taken.shift() ?? [] })
  events.push({ kind: "reply", paneId: "m1", replyId: "r1", text: "Read both.", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(1))
  events.push({ kind: "reply", paneId: "m1", replyId: "r2", text: "Nothing touched.", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(2))
  expect(store.all()[0]).toMatchObject({ spaces: ["w1", "w2"] })
  expect("spaces" in store.all()[1]).toBe(false)
})

test("a reply keeps the record check its turn ran; none, or a quiet reply, has no field", async () => {
  await store.setManaged("m1")
  const events = createMemoryEngineEvents()
  const taken = [{ searched: ["decisions"], found: true, failed: false }, null]
  storeEngineReplies(events, { store, findAgent: (paneId) => (paneId === "m1" ? AGENT : undefined), turnChecks: () => taken.shift() ?? null })
  events.push({ kind: "reply", paneId: "m1", replyId: "r1", text: "It was decided.", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(1))
  events.push({ kind: "reply", paneId: "m1", replyId: "r2", text: "Other talk.", sessionId: "s1" })
  await vi.waitFor(() => expect(store.all()).toHaveLength(2))
  expect(store.all()[0]).toMatchObject({ checked: { searched: ["decisions"], found: true, failed: false } })
  expect("checked" in store.all()[1]).toBe(false)
})

test("a reply stores as updated the files its turn wrote that the chat showed as chips, also beyond the first loaded page", async () => {
  await store.setManaged("m1")
  await store.setManaged("m2")
  const say = (paneId: string, text: string) => store.add({ kind: "reply", workspaceId: "w1", paneId, agentName: "fixer", agentType: "claude", text, transcriptPath: "" })
  await say("m1", "Plan: /home/sam/work/docs/plan.md\nMock: /home/sam/work/design/settings.html?view=states")
  await say("m2", "Other chat: /home/sam/work/docs/other.md")
  // More than a page and the first window after it, so a phone would not have the chip loaded.
  for (let index = 0; index < RECENT_IN_STATE + PAGE_SIZE; index++) await say("m1", `Step ${index}.`)
  const events = connect([AGENT, { ...AGENT, paneId: "m2" }])
  const wrote = ["/home/sam/work/docs/plan.md", "/home/sam/work/design/settings.html", "/home/sam/work/docs/new.md", "/home/sam/work/docs/other.md"]
  events.push({ kind: "reply", paneId: "m1", replyId: "r1", text: "Step 3 is shorter.", sessionId: "s1", wrote })
  await vi.waitFor(() => expect(store.all().at(-1)).toMatchObject({ kind: "reply", text: "Step 3 is shorter." }))
  expect(store.all().at(-1)).toMatchObject({ updated: ["/home/sam/work/docs/plan.md", "/home/sam/work/design/settings.html?view=states"] })
  // A reply naming the file has its own chip; one that wrote nothing chipped stores none.
  events.push({ kind: "reply", paneId: "m1", replyId: "r2", text: "See /home/sam/work/docs/plan.md", sessionId: "s1", wrote: ["/home/sam/work/docs/plan.md"] })
  events.push({ kind: "reply", paneId: "m1", replyId: "r3", text: "Nothing to show.", sessionId: "s1", wrote: ["/home/sam/work/docs/new.md"] })
  await vi.waitFor(() => expect(store.all().at(-1)).toMatchObject({ text: "Nothing to show." }))
  expect(store.all().slice(-2).map((message) => "updated" in message)).toEqual([false, false])
  const reopened = await openStore(dir)
  expect(reopened.all().at(-3)).toMatchObject({ updated: ["/home/sam/work/docs/plan.md", "/home/sam/work/design/settings.html?view=states"] })
})
