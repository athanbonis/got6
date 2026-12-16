import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createSendPath } from "../../src/server/engine/sendPath.js"
import { createStartContext } from "../../src/server/spaces/spaceContext.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"

let dir: string
let store: Store
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-sys-"))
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
