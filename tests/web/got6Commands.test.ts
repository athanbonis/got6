import { expect, test } from "vitest"
import type { Agent } from "../../src/shared/types.js"
import { freshErrorText, modelErrorFrom, presetChoice, switchBusy } from "../../web/src/agentControls.js"
import { sendErrorFrom } from "../../web/src/api.js"
import { startFreshResultFrom } from "../../web/src/agentApi.js"
import { sendErrorText } from "../../web/src/sendErrors.js"

function agent(extra: Partial<Agent> = {}): Agent {
  return { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: null, cwd: "C:/work", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null, ...extra }
}

const MODELS = [
  { id: "opus", label: "Opus" },
  { id: "sonnet", label: "Sonnet" },
]

test("a typed /model or /effort value picks an offered choice by id or label", () => {
  expect(presetChoice("sonnet", MODELS)).toBe("sonnet")
  expect(presetChoice(" OPUS ", MODELS)).toBe("opus")
  expect(presetChoice("gpt", MODELS)).toBeNull()
  expect(presetChoice(null, MODELS)).toBeNull()
  expect(presetChoice("", MODELS)).toBeNull()
})

test("a typed family name picks the one versioned model of that family", () => {
  const versioned = [
    { id: "claude-opus-5-5", label: "Opus 5.5" },
    { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
  ]
  expect(presetChoice("opus", versioned)).toBe("claude-opus-5-5")
  expect(presetChoice("Sonnet 5.5", versioned)).toBe("claude-sonnet-5-5")
  const twoOfOne = [
    { id: "gpt-6.2-astra", label: "GPT-6.2 Astra" },
    { id: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
  ]
  expect(presetChoice("gpt-6.2", twoOfOne)).toBeNull()
})

test("a turn, a question or running sub-agents count as busy", () => {
  expect(switchBusy(agent())).toBe(false)
  expect(switchBusy(agent({ status: "working" }))).toBe(true)
  expect(switchBusy(agent({ status: "blocked" }))).toBe(true)
  expect(switchBusy(agent({ subagents: ["Explore"] }))).toBe(true)
})

test("a fresh start's errors read plainly", () => {
  expect(startFreshResultFrom(204, null)).toEqual({ ok: true })
  expect(startFreshResultFrom(409, { error: "agent_busy" })).toEqual({ ok: false, error: "busy" })
  expect(freshErrorText("fixer", "busy")).toBe("fixer is working. Start fresh when it's idle.")
  expect(freshErrorText("fixer", modelErrorFrom(502, null))).toBe("Got6 could not start a new conversation. Try again.")
  expect(freshErrorText("fixer", "changed")).toBe("That agent changed. Check the list and try again.")
})

test("a command Got6 does itself, refused by the server, says so", () => {
  expect(sendErrorFrom(409, { error: "got6_command" })).toBe("got6_command")
  expect(sendErrorText("got6_command", "fixer")).toBe("Got6 does that command itself. Try again in a moment.")
})
