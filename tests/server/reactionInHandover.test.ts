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
const SHIFT = { kind: "note", id: "n1", workspaceId: "desk", paneId: "p1", agentName: "Lead", text: "New shift", at: T(40, 21), shift: true, handover: { kind: "handover", tokens: null, foldIds: ["ask", "nb", "first"], sessionId: "s1", toSessionId: "s2" } } as Note

let app: ReturnType<typeof Fastify>
afterEach(() => app?.close())

interface Setup {
  messages: Message[]
  notes?: Note[]
  agentSession: string | null
  underway?: { sessionId: string | null; folded: string[]; held: boolean }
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
  const { call, sent, held } = await thumbs({ messages: [QUESTION, ASK], agentSession: "s1", underway: { sessionId: "s1", folded: ["ask"], held: false } })
  expect((await call()).statusCode).toBe(200)
  expect(held).toHaveLength(1)
  expect(held[0].replyTo).toBe("q")
  expect(held[0].context).toContain("Shall I merge?")
  expect((await call()).statusCode).toBe(409)
  expect(held).toHaveLength(1)
  expect(sent).toHaveLength(0)
})

test("while the new session starts the agent has another session, and the 👍 is still held", async () => {
  const { call, held } = await thumbs({ messages: [QUESTION, ASK, NOTEBOOK], agentSession: null, underway: { sessionId: "s1", folded: ["ask", "nb"], held: false } })
  expect((await call()).statusCode).toBe(200)
  expect(held).toHaveLength(1)
})

test("during a handover a message typed meanwhile, held and not stored yet, refuses the 👍", async () => {
  const { call, held } = await thumbs({ messages: [QUESTION, ASK], agentSession: "s1", underway: { sessionId: "s1", folded: ["ask"], held: true } })
  const res = await call()
  expect(res.statusCode).toBe(409)
  expect(res.json()).toEqual({ error: "not_latest" })
  expect(held).toHaveLength(0)
})

test("during a handover with an unknown session only a reply with no session is carried", async () => {
  const unknown = { sessionId: null, folded: ["ask"], held: false }
  const first = await thumbs({ messages: [QUESTION, ASK], agentSession: "s9", underway: unknown })
  expect((await first.call()).json()).toEqual({ error: "agent_changed" })
  await app.close()
  const bare = { ...QUESTION, sessionId: undefined } as Message
  const second = await thumbs({ messages: [bare, ASK], agentSession: null, underway: unknown })
  expect((await second.call()).statusCode).toBe(200)
  expect(second.held).toHaveLength(1)
})

test("during a handover a newer message from the owner still refuses it", async () => {
  const typed = { ...base, kind: "prompt", id: "typed", at: T(39, 55), text: "wait", queued: false } as Message
  const { call, held } = await thumbs({ messages: [QUESTION, ASK, typed], agentSession: "s1", underway: { sessionId: "s1", folded: ["ask"], held: false } })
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

const link = (from: string, to: string | undefined, id: string): Note => ({ ...SHIFT, id, handover: { kind: "handover", tokens: null, sessionId: from, ...(to === undefined ? {} : { toSessionId: to }) } }) as Note

test("S1 to S2 to S3 by two Got6 handovers still takes the 👍; the new session gets it", async () => {
  const { call, sent } = await thumbs({ messages: [QUESTION], notes: [link("s1", "s2", "a"), link("s2", "s3", "b")], agentSession: "s3" })
  expect((await call()).statusCode).toBe(200)
  expect(sent).toHaveLength(1)
})

test("S2 replaced another way by S3 refuses a 👍 on S1's reply", async () => {
  const { call, sent } = await thumbs({ messages: [QUESTION], notes: [link("s1", "s2", "a")], agentSession: "s3" })
  expect((await call()).json()).toEqual({ error: "agent_changed" })
  expect(sent).toHaveLength(0)
})

test("a handover whose new session is not known yet refuses", async () => {
  const { call } = await thumbs({ messages: [QUESTION], notes: [link("s1", undefined, "a")], agentSession: "s2" })
  expect((await call()).json()).toEqual({ error: "agent_changed" })
})
