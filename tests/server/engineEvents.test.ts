import { expect, test, vi } from "vitest"
import { createMemoryEngineEvents, MAX_SEEN_REPLIES, type EngineEvent } from "../../src/server/engine/engineEvents.js"

const REPLY: EngineEvent = { kind: "reply", paneId: "m1", replyId: "r1", text: "Done.", sessionId: "s1" }

test("status is kept per pane and passed to listeners", () => {
  const events = createMemoryEngineEvents()
  const seen: EngineEvent[] = []
  events.subscribe((event) => {
    seen.push(event)
  })
  expect(events.status("m1")).toBeNull()
  events.push({ kind: "status", paneId: "m1", status: "working" })
  events.push({ kind: "status", paneId: "m1", status: "idle" })
  expect(events.status("m1")).toBe("idle")
  expect(seen.map((event) => event.kind === "status" && event.status)).toEqual(["working", "idle"])
  events.forget(["m1"])
  expect(events.status("m1")).toBeNull()
})

test("a reply is passed on once, even when pushed twice", () => {
  const events = createMemoryEngineEvents()
  const listener = vi.fn()
  events.subscribe(listener)
  expect(events.push(REPLY)).toBe(true)
  expect(events.push({ ...REPLY })).toBe(false)
  expect(events.push({ ...REPLY, paneId: "m2" })).toBe(true)
  expect(listener).toHaveBeenCalledTimes(2)
})

test("unsubscribe stops delivery; a failing listener does not stop the others", async () => {
  const errors: unknown[] = []
  const events = createMemoryEngineEvents((error) => errors.push(error))
  const kept = vi.fn()
  const stop = events.subscribe(() => {
    throw new Error("sync")
  })
  events.subscribe(async () => {
    throw new Error("async")
  })
  events.subscribe(kept)
  events.push(REPLY)
  await Promise.resolve()
  await Promise.resolve()
  expect(kept).toHaveBeenCalledTimes(1)
  expect(errors).toHaveLength(2)
  stop()
  events.push({ ...REPLY, replyId: "r2" })
  await Promise.resolve()
  await Promise.resolve()
  expect(errors).toHaveLength(3)
})

test("the oldest reply ids are dropped past the bound", () => {
  const events = createMemoryEngineEvents()
  for (let index = 0; index <= MAX_SEEN_REPLIES; index++) events.push({ ...REPLY, replyId: `r${index}` })
  expect(events.push({ ...REPLY, replyId: `r${MAX_SEEN_REPLIES}` })).toBe(false)
  expect(events.push({ ...REPLY, replyId: "r0" })).toBe(true)
})
