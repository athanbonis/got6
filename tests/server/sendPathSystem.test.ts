import { rm } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createSendPath } from "../../src/server/engine/sendPath.js"
import { createStartContext } from "../../src/server/spaces/spaceContext.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"
import { tempDir } from "./tempDir.js"

let dir: string
let store: Store
beforeEach(async () => {
  dir = await tempDir("got6-sys-")
  store = await openStore(dir)
})
afterEach(() => rm(dir, { recursive: true, force: true }))

test("sendSystem stores the prompt marked system; sendPrompt does not", async () => {
  const snap = sampleSnapshot()
  const engine = fakeEngine(snap)
  const path_ = createSendPath({ engine, store, subagents: createSubagentTracker(), startContext: createStartContext(), spaceContextOf: () => null, instructionOf: () => null })
  const agent = snap.agents[0]
  const sys = await path_.sendSystem(agent, "Continue with your next step.")
  const own = await path_.sendPrompt(agent, "Hello", undefined)
  expect(sys.ok && sys.message.kind === "prompt" && sys.message.system).toBe(true)
  expect(own.ok && own.message.kind === "prompt" && own.message.system).toBeUndefined()
})

test("a resume its account refuses stores nothing, and gives the reason", async () => {
  const snap = sampleSnapshot()
  const engine = fakeEngine(snap)
  engine.prompt = async () => ({ ok: false, error: "not_found", detail: "This agent's account login was deleted.", refused: true })
  const agent = snap.agents[0]
  const path_ = createSendPath({ engine, store, subagents: createSubagentTracker(), startContext: createStartContext(), spaceContextOf: () => null, instructionOf: () => null })
  const sent = await path_.sendPrompt(agent, "Hello", undefined)
  expect(sent).toEqual({ ok: false, status: 404, error: "start_refused", note: "This agent's account login was deleted." })
  expect(store.all().filter((m) => m.kind === "prompt")).toHaveLength(0)
  // Another not_found has no note.
  engine.prompt = async () => ({ ok: false, error: "not_found", detail: "No such agent." })
  expect(await path_.sendPrompt(agent, "Hello", undefined)).toEqual({ ok: false, status: 404, error: "not_found" })
})

test("context goes to the agent before the text and is never stored", async () => {
  const snap = sampleSnapshot()
  const engine = fakeEngine(snap)
  const prompts: string[] = []
  const original = engine.prompt.bind(engine)
  engine.prompt = async (paneId, text) => (prompts.push(text), original(paneId, text))
  const path_ = createSendPath({ engine, store, subagents: createSubagentTracker(), startContext: createStartContext(), spaceContextOf: () => null, instructionOf: () => null })
  const agent = snap.agents[0]
  const sent = await path_.sendPrompt(agent, "Yes, do it", undefined, undefined, false, [], false, undefined, [], undefined, false, false, "Replying to your 11:43 message (Got6): Ready?")
  expect(prompts[0]).toBe("Replying to your 11:43 message (Got6): Ready?\n\nYes, do it")
  expect(sent.ok && sent.message.kind === "prompt" && sent.message.text).toBe("Yes, do it")
})

test("what a compaction owes the agent goes once with its next own message, never with Got6's own, and is given back on a refusal", async () => {
  const snap = sampleSnapshot()
  const engine = fakeEngine(snap)
  const prompts: string[] = []
  const original = engine.prompt.bind(engine)
  let refuse = false
  engine.prompt = async (paneId, text) => (prompts.push(text), refuse ? { ok: false, error: "not_found", detail: "gone" } : original(paneId, text))
  let owed: string | null = "Your context was compacted."
  const given: string[] = []
  const restore = {
    take: () => {
      const text = owed
      owed = null
      return text
    },
    giveBack: (_agent: unknown, text: string) => {
      given.push(text)
      owed = text
    },
  }
  const path_ = createSendPath({ engine, store, subagents: createSubagentTracker(), startContext: createStartContext(), spaceContextOf: () => null, instructionOf: () => null, restore })
  const agent = snap.agents[0]
  await path_.sendSystem(agent, "Continue with your next step.")
  expect(prompts[0]).toBe("Continue with your next step.")
  refuse = true
  await path_.sendPrompt(agent, "Hello", undefined)
  expect(prompts[1]).toBe("Hello\n\nYour context was compacted.")
  expect(given).toEqual(["Your context was compacted."])
  refuse = false
  await path_.sendPrompt(agent, "Hello", undefined)
  expect(prompts[2]).toBe("Hello\n\nYour context was compacted.")
  await path_.sendPrompt(agent, "Again", undefined)
  expect(prompts[3]).toBe("Again")
  // The one message of Got6's that makes the agent go on carries it too.
  owed = "Save your notebook."
  await path_.sendSystem(agent, "Go on.", { restore: true })
  expect(prompts[4]).toBe("Go on.\n\nSave your notebook.")
  const stored = store.all().filter((message) => message.kind === "prompt").map((message) => (message.kind === "prompt" ? message.text : ""))
  expect(stored).not.toContain("Hello\n\nYour context was compacted.")
})

test("a prompt is in the outbox before the engine gets it, marked typed before it is written, and gone once stored", async () => {
  const snap = sampleSnapshot()
  const engine = fakeEngine(snap)
  const steps: string[] = []
  const outbox = {
    put: async () => (steps.push("put"), "id-1"),
    typed: async (id: string) => void steps.push(`typed ${id}`),
    done: async (id: string) => void steps.push(`done ${id} stored=${store.all().some((m) => m.kind === "prompt" && m.text === "Hello")}`),
  }
  const original = engine.prompt.bind(engine)
  engine.prompt = async (paneId, text, options) => {
    steps.push("prompt")
    return original(paneId, text, options)
  }
  const path_ = createSendPath({ engine, store, outbox, subagents: createSubagentTracker(), startContext: createStartContext(), spaceContextOf: () => null, instructionOf: () => null })
  expect((await path_.sendPrompt(snap.agents[0], "Hello", undefined)).ok).toBe(true)
  expect(steps).toEqual(["put", "prompt", "typed id-1", "done id-1 stored=true"])
})

test("a prompt the outbox can't save is not sent; a refused one leaves the outbox", async () => {
  const snap = sampleSnapshot()
  const engine = fakeEngine(snap)
  let prompted = 0
  engine.prompt = async () => (prompted++, { ok: false, error: "agent_blocked", detail: "busy" })
  const done: string[] = []
  const broken = { put: async () => Promise.reject(new Error("disk full")), typed: async () => undefined, done: async (id: string) => void done.push(id) }
  const path_ = createSendPath({ engine, store, outbox: broken, subagents: createSubagentTracker(), startContext: createStartContext(), spaceContextOf: () => null, instructionOf: () => null })
  expect(await path_.sendPrompt(snap.agents[0], "Hello", undefined)).toEqual({ ok: false, status: 503, error: "outbox_failed" })
  expect(prompted).toBe(0)
  const working = { ...broken, put: async () => "id-2" }
  const path2 = createSendPath({ engine, store, outbox: working, subagents: createSubagentTracker(), startContext: createStartContext(), spaceContextOf: () => null, instructionOf: () => null })
  expect(await path2.sendPrompt(snap.agents[0], "Hello", undefined)).toEqual({ ok: false, status: 409, error: "agent_blocked" })
  expect(done).toEqual(["id-2"])
  expect(store.all().filter((m) => m.kind === "prompt")).toHaveLength(0)
})
