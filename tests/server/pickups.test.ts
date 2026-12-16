import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createMemoryEngineEvents } from "../../src/server/engine/engineEvents.js"
import { createSendPath } from "../../src/server/engine/sendPath.js"
import { createSubagentTracker } from "../../src/server/engine/subagents.js"
import { createPickups, followPickups, MAX_PICKUPS, storePickups } from "../../src/server/engine/pickups.js"
import { openStore } from "../../src/server/messages/store.js"
import { createStartContext } from "../../src/server/spaces/spaceContext.js"
import { fakeEngine, sampleSnapshot } from "./fakes.js"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-pickups-"))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const PROMPT = { workspaceId: "w1", paneId: "w1:p1", agentName: "planner", agentType: "claude", kind: "prompt" as const, text: "go", queued: true }

test("a pickup marks its message once, whether it comes before or after the message is stored", () => {
  const marked: string[] = []
  const pickups = createPickups((id) => void marked.push(id))
  pickups.link("a", "m1")
  expect(marked).toEqual([])
  pickups.taken(["a", "unknown"])
  pickups.taken(["a"])
  expect(marked).toEqual(["m1"])
  pickups.taken(["b"])
  pickups.link("b", "m2")
  expect(marked).toEqual(["m1", "m2"])
})

test("ids nobody claims are dropped, the oldest first", () => {
  const marked: string[] = []
  const pickups = createPickups((id) => void marked.push(id))
  pickups.taken(["old", ...Array.from({ length: MAX_PICKUPS }, (_, n) => `x${n}`)])
  pickups.link("old", "m1")
  expect(marked).toEqual([])
})

test("taken in is kept across a restart; only a tracked prompt is marked, and once", async () => {
  const store = await openStore(dir)
  const tracked = await store.add({ ...PROMPT, pickup: true })
  const plain = await store.add(PROMPT)
  const before = store.all()
  await store.markTaken(tracked.id)
  await store.markTaken(tracked.id)
  await store.markTaken(plain.id)
  await store.markTaken("nope")
  expect(store.get(tracked.id)).toMatchObject({ pickup: true, taken: true })
  expect(before[0]).not.toHaveProperty("taken")
  expect((await readFile(path.join(dir, "messages.jsonl"), "utf8")).trim().split("\n")).toHaveLength(3)
  const reopened = await openStore(dir)
  expect(reopened.all()).toEqual(store.all())
  expect(reopened.get(plain.id)).not.toHaveProperty("taken")
})

test("a pickup line for a message that is not there is ignored", async () => {
  await writeFile(path.join(dir, "messages.jsonl"), `${JSON.stringify({ kind: "pickup", id: "p", messageId: "gone", at: "2026-12-16T10:00:00.000Z" })}\n`)
  expect((await openStore(dir)).all()).toEqual([])
})

test("a sent prompt is tracked only when the engine will report it, and marked when it does", async () => {
  const snap = sampleSnapshot()
  const engine = fakeEngine(snap)
  const store = await openStore(dir)
  const events = createMemoryEngineEvents()
  const pickups = storePickups(store)
  followPickups(events, pickups)
  const send = createSendPath({ engine, store, subagents: createSubagentTracker(), startContext: createStartContext(), spaceContextOf: () => null, instructionOf: () => null, pickups })
  const plain = await send.sendPrompt(snap.agents[0], "hi", undefined)
  expect(plain.ok && plain.message).not.toHaveProperty("pickup")
  engine.prompt = async () => ({ ok: true, pickup: "u1" })
  const sent = await send.sendPrompt(snap.agents[0], "hi", undefined)
  if (!sent.ok) throw new Error("not sent")
  expect(sent.message).toMatchObject({ pickup: true })
  expect(sent.message).not.toHaveProperty("taken")
  events.push({ kind: "taken", paneId: snap.agents[0].paneId, ids: ["u1"] })
  await vi.waitFor(() => expect(store.get(sent.message.id)).toMatchObject({ taken: true }))
})
