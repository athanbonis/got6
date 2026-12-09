import { expect, test } from "vitest"
import type { Agent } from "../../src/shared/types.js"
import { canSubmitSwitch, currentEffortId, modelErrorFrom, modelErrorText, modelTag, savedText, switchChange, switchedLabel, switchOffer } from "../../web/src/agentControls.js"

function agent(extra: Partial<Agent> = {}): Agent {
  return { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: null, cwd: "C:/work", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null, ...extra }
}

const EFFORTS = [
  { id: "low", label: "low" },
  { id: "high", label: "high" },
]

test("the tag shows the effort Got6 set next to the model", () => {
  expect(modelTag(agent({ model: "Opus", effort: "high" }))).toBe("Opus · high")
  expect(modelTag(agent({ model: null, effort: "high" }))).toBe("high effort")
  expect(modelTag(agent({ model: "Opus", effort: null }))).toBe("Opus")
  expect(modelTag(agent({ model: "Opus" }))).toBe("Opus")
  expect(modelTag(agent({ gone: true, model: "Opus", effort: "high" }))).toBeNull()
})

test("the current effort is found by its label; none means the default", () => {
  expect(currentEffortId(agent({ effort: "high" }), EFFORTS)).toBe("high")
  expect(currentEffortId(agent({ effort: null }), EFFORTS)).toBeNull()
  expect(currentEffortId(agent(), EFFORTS)).toBeNull()
})

test("the change sends only what differs; the dialog acts only when something does", () => {
  const was = { model: "opus", effort: null }
  expect(switchChange({ model: "opus", effort: null }, was)).toEqual({})
  expect(switchChange({ model: "sonnet", effort: null }, was)).toEqual({ model: "sonnet" })
  expect(switchChange({ model: "opus", effort: "high" }, was)).toEqual({ effort: "high" })
  expect(switchChange({ model: "opus", effort: null }, { model: "opus", effort: "high" })).toEqual({ effort: null })
  expect(switchChange({ model: null, effort: "low" }, { model: null, effort: null })).toEqual({ effort: "low" })
  expect(canSubmitSwitch({ effort: "high" }, "choose")).toBe(true)
  expect(canSubmitSwitch({}, "choose")).toBe(false)
  expect(canSubmitSwitch({ model: "opus" }, "sending")).toBe(false)
})

test("the saved line names the new model and effort", () => {
  expect(savedText("fixer", "Sonnet")).toBe("Saved. fixer switches to Sonnet from its next message.")
  expect(savedText("fixer", "high effort")).toBe("Saved. fixer switches to high effort from its next message.")
})

test("the switched label joins the new model and effort", () => {
  const models = [{ id: "sonnet", label: "Sonnet" }]
  expect(switchedLabel({ model: "sonnet", effort: "high" }, models, EFFORTS)).toBe("Sonnet and high effort")
  expect(switchedLabel({ effort: null }, models, EFFORTS)).toBe("default effort")
  expect(switchedLabel({ model: "sonnet" }, models, EFFORTS)).toBe("Sonnet")
})

test("a refused effort has its own text", () => {
  expect(modelErrorFrom(400, { error: "bad_effort" })).toBe("bad_effort")
  expect(modelErrorText("fixer", "bad_effort")).toBe("That effort level is not offered.")
})

test("the switch is offered where the kind has effort levels even without models", () => {
  expect(switchOffer(agent(), true, {}, { claude: EFFORTS })).toEqual({ offered: true, reason: null })
  expect(switchOffer(agent(), true, {}, {})).toEqual({ offered: false })
})
