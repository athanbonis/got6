import Fastify from "fastify"
import { afterEach, expect, test } from "vitest"
import { registerMessageRoutes } from "../../src/server/messages/messageRoutes.js"
import { latestForOwner } from "../../src/shared/quietReply.js"
import type { Message, Note } from "../../src/shared/types.js"

// 11:39:48 the lead asks a question; 11:39:50 Got6 starts a handover by itself; the owner presses 👍 on the question.
const T = (minute: number, second: number): string => new Date(2026, 11, 15, 11, minute, second).toISOString()
const base = { workspaceId: "desk", paneId: "p1", agentName: "Lead", agentType: "claude" }
const QUESTION = { ...base, kind: "reply", id: "q", at: T(39, 48), text: "Shall I merge?", transcriptPath: "", sessionId: "s1" } as Message
const ASK = { ...base, kind: "prompt", id: "ask", at: T(39, 50), text: "Update your notebook", queued: false, system: true } as Message
const NOTEBOOK = { ...base, kind: "reply", id: "nb", at: T(40, 10), text: "# Notebook", transcriptPath: "", sessionId: "s1" } as Message
const FIRST = { ...base, kind: "prompt", id: "first", at: T(40, 20), text: "You are fresh", queued: false, system: true } as Message
const SHIFT = { kind: "note", id: "n1", workspaceId: "desk", paneId: "p1", agentName: "Lead", text: "New shift", at: T(40, 21), shift: true, handover: { kind: "handover", tokens: null, foldIds: ["ask", "nb", "first"], sessionId: "s1" } } as Note

let app: ReturnType<typeof Fastify>
afterEach(() => app?.close())

interface Setup {
  messages: Message[]
  notes?: Note[]
  agentSession: string | null
  underway?: { sessionId: string | null; folded: string[] }
  held?: boolean
}

async function thumbs(setup: Setup, id = "q") {
  const sent: { text: string; replyTo: string | undefined; context: string | undefined }[] = []
  const held: { text: string; replyTo?: string; context?: string }[] = []
  const reacted = new Set<string>()
  const agent = { paneId: "p1", tabId: "t", workspaceId: "desk", name: "Lead", agentType: "claude", status: "idle", sessionId: setup.agentSession, cwd: "/x" }
  app = Fastify()
  registerMessageRoutes(app, {
    store: { get: (one: string) => setup.messages.find((message) => message.id === one), all: () => setup.messages, notes: () => setup.notes ?? [], hasReaction: (one: string) => reacted.has(one), addReaction: async (one: string) => void reacted.add(one), reactions: () => [] } as never,
    poller: { tick: async () => ({ spaces: [], agents: [agent] }) as never },
    findAgent: () => agent as never,
    formerNames: { retain: () => {}, wrote: () => true } as never,
    send: { sendPrompt: async (_a: unknown, text: string, replyTo: string | undefined, ...rest: unknown[]) => (sent.push({ text, replyTo, context: rest[9] as string | undefined }), { ok: true, message: { id: "m" } }), attachedImages: async () => [], pendingWrites: new Set() } as never,
    unsavedReactions: [],
    isLead: () => true,
    holdForHandover: async (_a, message) => (setup.underway !== undefined ? (held.push(message), true) : false),
    handoverUnderway: () => setup.underway,
  })
  const call = () => app.inject({ method: "POST", url: `/api/messages/${id}/reactions`, payload: { emoji: "👍" } })
  return { call, sent, held }
}

test("shared: the ask, the notebook reply and the first message do not count as newer", () => {
  expect(latestForOwner([QUESTION, ASK], "p1")).toBe("ask")
  expect(latestForOwner([QUESTION, ASK], "p1", new Set(["ask"]))).toBe("q")
  expect(latestForOwner([QUESTION, ASK, NOTEBOOK, FIRST], "p1", new Set(["ask", "nb", "first"]))).toBe("q")
})

test("during a handover the 👍 is held for the new session, once", async () => {
  const { call, sent, held } = await thumbs({ messages: [QUESTION, ASK], agentSession: "s1", underway: { sessionId: "s1", folded: ["ask"] } })
  expect((await call()).statusCode).toBe(200)
  expect(held).toHaveLength(1)
  expect(held[0].replyTo).toBe("q")
  expect(held[0].context).toContain("Shall I merge?")
  expect((await call()).statusCode).toBe(409)
  expect(held).toHaveLength(1)
  expect(sent).toHaveLength(0)
})

test("while the new session starts the agent has another session, and the 👍 is still held", async () => {
  const { call, held } = await thumbs({ messages: [QUESTION, ASK, NOTEBOOK], agentSession: null, underway: { sessionId: "s1", folded: ["ask", "nb"] } })
  expect((await call()).statusCode).toBe(200)
  expect(held).toHaveLength(1)
})

test("during a handover a newer message from the owner still refuses it", async () => {
  const typed = { ...base, kind: "prompt", id: "typed", at: T(39, 55), text: "wait", queued: false } as Message
  const { call, held } = await thumbs({ messages: [QUESTION, ASK, typed], agentSession: "s1", underway: { sessionId: "s1", folded: ["ask"] } })
  const res = await call()
  expect(res.statusCode).toBe(409)
  expect(res.json()).toEqual({ error: "not_latest" })
  expect(held).toHaveLength(0)
})

test("after a handover Got6 made, the old session's last reply takes the 👍 and it goes to the new session", async () => {
  const quiet = { ...base, kind: "reply", id: "quiet", at: T(40, 40), text: "(quiet)", transcriptPath: "", sessionId: "s2", quiet: true } as Message
  const { call, sent } = await thumbs({ messages: [QUESTION, ASK, NOTEBOOK, FIRST, quiet], notes: [SHIFT], agentSession: "s2" })
  expect((await call()).statusCode).toBe(200)
  expect(sent).toHaveLength(1)
  expect(sent[0].replyTo).toBe("q")
  expect(sent[0].context).toContain("Shall I merge?")
})

test("a session replaced any other way still refuses the 👍", async () => {
  const { call, sent } = await thumbs({ messages: [QUESTION], agentSession: "s2" })
  const res = await call()
  expect(res.statusCode).toBe(409)
  expect(res.json()).toEqual({ error: "agent_changed" })
  expect(sent).toHaveLength(0)
})
