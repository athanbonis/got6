import { expect, test } from "vitest"
import { createFreshStatus } from "../../src/server/lead/freshStatus.js"

const pane = { paneId: "p1", sessionId: "s-old" }

test("owed once after a New session, built from the old session id", async () => {
  const calls: Array<[string, string | null]> = []
  const status = createFreshStatus(async (paneId, from) => {
    calls.push([paneId, from])
    return "Status at restart"
  })
  expect(await status.take(pane)).toBeNull()
  status.started(pane)
  expect(await status.take({ paneId: "p1", sessionId: null })).toBe("Status at restart")
  expect(await status.take({ paneId: "p1", sessionId: null })).toBeNull()
  expect(calls).toEqual([["p1", "s-old"]])
})

test("given back after a refusal, dropped on cancel, null when building fails", async () => {
  let fail = false
  const status = createFreshStatus(async () => {
    if (fail) throw new Error("x")
    return "text"
  })
  status.started(pane)
  expect(await status.take(pane)).toBe("text")
  status.giveBack(pane)
  status.giveBack(pane)
  expect(await status.take(pane)).toBe("text")
  status.started(pane)
  status.cancel("p1")
  expect(await status.take(pane)).toBeNull()
  status.started(pane)
  fail = true
  expect(await status.take(pane)).toBeNull()
})
