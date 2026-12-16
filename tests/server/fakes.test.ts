import { expect, test } from "vitest"
import { fakeEvents, pushReply } from "./fakes.js"

test("pushReply waits for a slow store, and the next step gets a later time", async () => {
  const events = fakeEvents()
  let storedAt = 0
  events.subscribe(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60))
    storedAt = Date.now()
  })
  await pushReply(events, "w1:p1", "Done.", "s-1")
  expect(storedAt).toBeGreaterThan(0)
  expect(Date.now()).toBeGreaterThan(storedAt)
})

test("pushReply returns when the app ignores the reply or fails on it", async () => {
  const events = fakeEvents()
  events.subscribe(() => undefined)
  events.subscribe(async () => Promise.reject(new Error("disk full")))
  await pushReply(events, "w1:p1", "Done.", "s-1")
})

test("pushReply fails with a clear message when the reply is never handled", async () => {
  const events = fakeEvents()
  events.subscribe(() => new Promise<void>(() => undefined))
  await expect(pushReply(events, "w1:p1", "Done.", "s-1", 20)).rejects.toThrow("did not handle the reply within 20 ms: Done.")
})
