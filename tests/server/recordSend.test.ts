import Fastify from "fastify"
import { afterEach, expect, test } from "vitest"
import { registerMessageRoutes } from "../../src/server/messages/messageRoutes.js"
import { failedCheck, type RecordCheck } from "../../src/shared/recordCheck.js"

const AGENT = { paneId: "p1", tabId: "t", workspaceId: "desk", name: "Lead", agentType: "claude", status: "idle", sessionId: "s", cwd: "/x" }
const GOOD: RecordCheck = { searched: ["decisions", "notes"], found: true, failed: false }

let app: ReturnType<typeof Fastify>
afterEach(() => app.close())

interface Sent { text: string; context: string | undefined }

async function post(text: string, options: { lead?: boolean; ok?: boolean; lookup?: () => Promise<{ block: string; check: RecordCheck } | null>; held?: boolean } = {}) {
  const sent: Sent[] = []
  const kept: RecordCheck[] = []
  let lookups = 0
  app = Fastify()
  registerMessageRoutes(app, {
    store: { get: () => undefined, all: () => [] } as never,
    poller: { tick: async () => ({ spaces: [], agents: [AGENT] }) as never },
    findAgent: () => AGENT as never,
    formerNames: {} as never,
    send: { sendPrompt: async (_agent: unknown, typed: string, _replyTo: unknown, ...rest: unknown[]) => (sent.push({ text: typed, context: typeof rest[9] === "string" ? rest[9] : undefined }), options.ok === false ? { ok: false, status: 409, error: "busy" } : { ok: true, message: { id: "m" } }), attachedImages: () => [], pendingWrites: () => Promise.resolve() } as never,
    unsavedReactions: [],
    isLead: () => options.lead !== false,
    holdForHandover: async () => options.held === true,
    leadRecord: async () => {
      lookups++
      return options.lookup ? options.lookup() : { block: "Record: found\ndecisions/Lead desk · 2026-12-18 · keys file", check: GOOD }
    },
    leadChecked: (_pane, check) => kept.push(check),
  })
  await app.inject({ method: "POST", url: "/api/messages", payload: { paneId: "p1", text } })
  return { sent, kept, lookups: () => lookups }
}

test("a fact question to the lead goes with the Record: block before it; the typed text is unchanged; the check is kept", async () => {
  const run = await post("didn't we decide where provider keys go?")
  expect(run.sent).toEqual([{ text: "didn't we decide where provider keys go?", context: "Record: found\ndecisions/Lead desk · 2026-12-18 · keys file" }])
  expect(run.kept).toEqual([GOOD])
})

test("other messages, and messages to other agents, are not looked up", async () => {
  const plain = await post("merge the footer change")
  expect(plain.lookups()).toBe(0)
  expect(plain.sent[0]?.context).toBeUndefined()
  expect(plain.kept).toEqual([])
  const other = await post("didn't we decide where provider keys go?", { lead: false })
  expect(other.lookups()).toBe(0)
})

test("a lookup that fails or has nothing to say sends the message as typed; a failed check is kept to show not checked", async () => {
  const thrown = await post("is the footer shipped?", { lookup: async () => { throw new Error("boom") } })
  expect(thrown.sent).toEqual([{ text: "is the footer shipped?", context: undefined }])
  expect(thrown.kept).toEqual([])
  const timedOut = await post("is the footer shipped?", { lookup: async () => ({ block: "", check: failedCheck() }) })
  expect(timedOut.sent).toEqual([{ text: "is the footer shipped?", context: undefined }])
  expect(timedOut.kept).toEqual([failedCheck()])
})

test("a send that is refused keeps no check", async () => {
  const run = await post("is the footer shipped?", { ok: false })
  expect(run.kept).toEqual([])
})

test("a message held for a handover is not sent now and keeps no check", async () => {
  const run = await post("is the footer shipped?", { held: true })
  expect(run.sent).toEqual([])
  expect(run.kept).toEqual([])
})
