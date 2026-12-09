import { expect, test } from "vitest"
import { isWorking } from "../../web/src/agentActivity.js"

test("isWorking: own turn or any running helper", () => {
  expect(isWorking({ status: "working", subagents: [] })).toBe(true)
  expect(isWorking({ status: "idle", subagents: ["Explore"] })).toBe(true)
  expect(isWorking({ status: "idle", subagents: [] })).toBe(false)
  expect(isWorking({ status: "idle" })).toBe(false)
})
