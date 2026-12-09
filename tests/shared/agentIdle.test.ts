import { expect, test } from "vitest"
import { canRestart, takesLeadMessage, takesMessage } from "../../src/shared/agentIdle.js"

test("a lead message goes mid-turn only to a kind that takes it, never on an Allow / Deny", () => {
  expect(takesLeadMessage({ status: "idle" }, false)).toBe(true)
  expect(takesLeadMessage({ status: "working" }, false)).toBe(false)
  expect(takesLeadMessage({ status: "working" }, true)).toBe(true)
  expect(takesLeadMessage({ status: "blocked" }, true)).toBe(false)
})

test("a running helper doesn't stop a message, but does stop a restart", () => {
  expect(takesMessage({ status: "idle" })).toBe(true)
  expect(takesMessage({ status: "working" })).toBe(false)
  expect(takesMessage({ status: "blocked" })).toBe(false)
  expect(canRestart({ status: "idle" }, 0)).toBe(true)
  expect(canRestart({ status: "idle" }, 1)).toBe(false)
  expect(canRestart({ status: "working" }, 0)).toBe(false)
})
