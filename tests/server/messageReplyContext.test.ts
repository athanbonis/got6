import Fastify from "fastify"
import { afterEach, expect, test } from "vitest"
import { registerMessageRoutes } from "../../src/server/messages/messageRoutes.js"
import type { Message } from "../../src/shared/types.js"

const AGENT = { paneId: "p1", tabId: "t", workspaceId: "desk", name: "Lead", agentType: "claude", status: "idle", sessionId: "s", cwd: "/x" }
const AT = new Date(2026, 11, 15, 11, 43).toISOString()
const ORIGINAL = { kind: "reply", id: "r1", workspaceId: "desk", paneId: "p1", agentName: "Lead", agentType: "claude", at: AT, text: "Hotfix is merged.\nMore.", transcriptPath: "", spaces: ["w1"] } as Message

let app: ReturnType<typeof Fastify>
afterEach(() => app.close())

async function post(lead: boolean, body: object) {
  const calls: { text: string; replyTo: string | undefined; context: string | undefined }[] = []
  app = Fastify()
  registerMessageRoutes(app, {
    store: { get: (id: string) => (id === "r1" ? ORIGINAL : undefined) } as never,
    poller: { tick: async () => ({ spaces: [{ id: "w1", label: "Got6" }], agents: [AGENT] }) as never },
    findAgent: () => AGENT as never,
    formerNames: {} as never,
    send: { sendPrompt: async (_a: unknown, text: string, replyTo: string | undefined, ...rest: unknown[]) => (calls.push({ text, replyTo, context: rest[9] as string | undefined }), { ok: true, message: { id: "m" } }), attachedImages: async () => [], pendingWrites: new Set() } as never,
    unsavedReactions: [],
    isLead: () => lead,
  })
  await app.inject({ method: "POST", url: "/api/messages", payload: { paneId: "p1", ...body } })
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
