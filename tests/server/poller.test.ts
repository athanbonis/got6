import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { AgentStatus } from "../../src/shared/types.js"
import { createPoller } from "../../src/server/engine/poller.js"
import { openStore, type Store } from "../../src/server/messages/store.js"
import { fakeEngine, sampleSnapshot, withStatus } from "./fakes.js"

let dir: string
let store: Store

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-poller-"))
  store = await openStore(dir)
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("current is null before the first tick and the snapshot after it", async () => {
  const engine = fakeEngine()
  const poller = createPoller(engine, store)
  expect(poller.current()).toBeNull()
  expect(await poller.tick()).toEqual(sampleSnapshot())
  expect(poller.current()).toEqual(sampleSnapshot())
})

test("a failed read keeps the display snapshot for a grace period but never the live one", async () => {
  const engine = fakeEngine()
  const poller = createPoller(engine, store)
  await poller.tick()
  engine.snap = null
  expect(await poller.tick()).toBeNull()
  expect(poller.current()).toBeNull()
  expect(poller.shown()).toEqual(sampleSnapshot())
  await poller.tick()
  await poller.tick()
  expect(poller.shown()).toBeNull()
})

test("poller stores one blocked message per transition", async () => {
  await store.setManaged("w1:p2")
  const engine = fakeEngine()
  const poller = createPoller(engine, store)
  const sequence: AgentStatus[] = ["working", "blocked", "blocked", "working", "blocked"]
  for (const status of sequence) {
    engine.snap = withStatus(sampleSnapshot(), "w1:p2", status)
    await poller.tick()
  }
  const messages = store.all()
  expect(messages).toHaveLength(2)
  for (const message of messages) {
    expect(message).toMatchObject({ kind: "blocked", paneId: "w1:p2", workspaceId: "w1", agentName: "beta", agentType: "claude" })
  }
})

test("poller ignores unmanaged agents", async () => {
  const engine = fakeEngine()
  const poller = createPoller(engine, store)
  const sequence: AgentStatus[] = ["working", "blocked", "working", "blocked"]
  for (const status of sequence) {
    engine.snap = withStatus(sampleSnapshot(), "w1:p2", status)
    await poller.tick()
  }
  expect(store.all()).toHaveLength(0)
})

test("engine going down keeps the last statuses", async () => {
  await store.setManaged("w1:p2")
  const engine = fakeEngine(withStatus(sampleSnapshot(), "w1:p2", "blocked"))
  const poller = createPoller(engine, store)
  engine.snap = withStatus(sampleSnapshot(), "w1:p2", "working")
  await poller.tick()
  engine.snap = withStatus(sampleSnapshot(), "w1:p2", "blocked")
  await poller.tick()
  engine.snap = null
  await poller.tick()
  expect(poller.current()).toBeNull()
  engine.snap = withStatus(sampleSnapshot(), "w1:p2", "blocked")
  await poller.tick()
  expect(store.all()).toHaveLength(1)
})
