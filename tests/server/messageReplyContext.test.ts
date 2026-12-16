import Fastify from "fastify"
import { afterEach, expect, test } from "vitest"
import { registerMessageRoutes } from "../../src/server/messages/messageRoutes.js"
import type { Message } from "../../src/shared/types.js"

const AGENT = { paneId: "p1", tabId: "t", workspaceId: "desk", name: "Lead", agentType: "claude", status: "idle", sessionId: "s", cwd: "/x" }
const AT = new Date(2026, 11, 15, 11, 43).toISOString()
const OLD = { kind: "reply", id: "r0", workspaceId: "desk", paneId: "p1", agentName: "Lead", agentType: "claude", at: AT, text: "Older one.", transcriptPath: "" } as Message
const BEFORE = { kind: "prompt", id: "m0", workspaceId: "desk", paneId: "p1", agentName: "me", agentType: "claude", at: new Date(2026, 11, 15, 11, 30).toISOString(), text: "go", queued: false } as Message
const DONE = [
  { at: new Date(2026, 11, 15, 11, 20).toISOString(), tool: "send_task", summary: "", result: "sent", targets: [{ kind: "agent", id: "x", name: "x", workspaceId: "w2" }] },
  { at: new Date(2026, 11, 15, 11, 40).toISOString(), tool: "send_task", summary: "", result: "sent", targets: [{ kind: "agent", id: "y", name: "y", workspaceId: "w1" }, { kind: "space", id: "desk", name: "desk", workspaceId: "desk" }] },
]
const ORIGINAL = { kind: "reply", id: "r1", workspaceId: "desk", paneId: "p1", agentName: "Lead", agentType: "claude", at: AT, text: "Hotfix is merged.\nMore.", transcriptPath: "", spaces: ["w1"] } as Message

let app: ReturnType<typeof Fastify>
afterEach(() => app.close())

const heldMessages: { text: string; context?: string }[] = []
async function post(lead: boolean, body: object, held = false) {
  heldMessages.length = 0
  const calls: { text: string; replyTo: string | undefined; context: string | undefined }[] = []
  app = Fastify()
  registerMessageRoutes(app, {
    store: { get: (id: string) => (id === "r1" ? ORIGINAL : id === "r0" ? OLD : undefined), all: () => [BEFORE, OLD, ORIGINAL] } as never,
    doneEntries: () => DONE as never,
    poller: { tick: async () => ({ spaces: [{ id: "w1", label: "Got6" }, { id: "w2", label: "Other" }, { id: "desk", label: "Lead" }], agents: [AGENT] }) as never },
    findAgent: () => AGENT as never,
    formerNames: {} as never,
    send: { sendPrompt: async (_a: unknown, text: string, replyTo: string | undefined, ...rest: unknown[]) => (calls.push({ text, replyTo, context: rest[9] as string | undefined }), { ok: true, message: { id: "m" } }), attachedImages: async () => [], pendingWrites: new Set() } as never,
    unsavedReactions: [],
    isLead: () => lead,
    holdForHandover: async (_a, message) => (held ? (heldMessages.push(message), true) : false),
  })
  await app.inject({ method: "POST", url: "/api/messages", payload: { paneId: "p1", ...body } })
  return calls
}

async function thumbsUp(lead: boolean, original: Message) {
  const calls: { text: string; replyTo: string | undefined; context: string | undefined }[] = []
  app = Fastify()
  registerMessageRoutes(app, {
    store: { get: (id: string) => (id === original.id ? original : undefined), all: () => [BEFORE, original], notes: () => [], hasReaction: () => false, addReaction: async () => {}, reactions: () => [] } as never,
    doneEntries: () => DONE as never,
    poller: { tick: async () => ({ spaces: [{ id: "w1", label: "Got6" }], agents: [AGENT] }) as never },
    findAgent: () => AGENT as never,
    formerNames: { retain: () => {}, wrote: () => true } as never,
    send: { sendPrompt: async (_a: unknown, text: string, replyTo: string | undefined, ...rest: unknown[]) => (calls.push({ text, replyTo, context: rest[9] as string | undefined }), { ok: true, message: { id: "m" } }), attachedImages: async () => [], pendingWrites: new Set() } as never,
    unsavedReactions: [],
    isLead: () => lead,
  })
  await app.inject({ method: "POST", url: `/api/messages/${original.id}/reactions`, payload: { emoji: "👍" } })
  return calls
}

test("Reply to the lead sends the lead which message it answers; the stored text is as typed", async () => {
  const calls = await post(true, { text: "Ship it", replyTo: "r1" })
  expect(calls).toEqual([{ text: "Ship it", replyTo: "r1", context: "Replying to your 11:43 message (Got6): Hotfix is merged." }])
})

test("no context without a reply, and none for another agent", async () => {
  expect((await post(true, { text: "Hi" }))[0]?.context).toBeUndefined()
  expect((await post(false, { text: "Ship it", replyTo: "r1" }))[0]?.context).toBeUndefined()
})

test("an older lead reply, saved without spaces, gets them from the Done feed in its turn only", async () => {
  const calls = await post(true, { text: "Why?", replyTo: "r0" })
  expect(calls[0]?.context).toBe("Replying to your 11:43 message (Got6): Older one.")
})

test("a reply held during a handover keeps the header, and is not sent now", async () => {
  const calls = await post(true, { text: "Ship it", replyTo: "r1" }, true)
  expect(calls).toEqual([])
  expect(heldMessages).toEqual([expect.objectContaining({ text: "Ship it", context: "Replying to your 11:43 message (Got6): Hotfix is merged." })])
})

test("a 👍 on a lead message sends the go-ahead with the same header", async () => {
  const one = { ...ORIGINAL, sessionId: "s" } as Message
  expect(await thumbsUp(true, one)).toEqual([{ text: "Yes, go ahead.", replyTo: "r1", context: "Replying to your 11:43 message (Got6): Hotfix is merged." }])
  const two = { ...ORIGINAL, sessionId: "s", text: "Merge it? Or wait for CI?" } as Message
  expect((await thumbsUp(true, two))[0]).toEqual({ text: "Yes, go ahead. It asked more than one question, so the 👍 may be ambiguous; ask if unsure.", replyTo: "r1", context: "Replying to your 11:43 message (Got6): Merge it? Or wait for CI?" })
  expect((await thumbsUp(false, one))[0]?.context).toBeUndefined()
})
