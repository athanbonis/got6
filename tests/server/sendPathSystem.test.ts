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
