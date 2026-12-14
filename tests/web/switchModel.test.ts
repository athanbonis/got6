import { expect, test } from "vitest"
import type { Agent } from "../../src/shared/types.js"
import { sendErrorFrom } from "../../web/src/api.js"
import { switchModelResultFrom } from "../../web/src/agentApi.js"
import { isAppState } from "../../src/shared/guards.js"
import { activityUnreadCount, needsYou, unreadCount } from "../../web/src/derive.js"
import { canSubmitSwitch, currentModelId, IDLE_REASON, modelErrorFrom, modelErrorText, modelTag, savedText, switchChange, switchMenuItems, switchOffer } from "../../web/src/agentControls.js"
import { firstFocusIndex } from "../../web/src/menuKeys.js"
import { sendErrorText } from "../../web/src/sendErrors.js"
import { interleaveLines } from "../../web/src/usage.js"

function agent(extra: Partial<Agent> = {}): Agent {
  return {
    paneId: "w1:p1",
    tabId: "w1:t1",
    workspaceId: "w1",
    name: "fixer",
    agentType: "claude",
    status: "idle",
    sessionId: null,
    cwd: "C:/work",
    managed: true,
    gone: false,
    subagents: [],
    usage: null,
    delegate: false,
    model: null,
    avatar: null,
    ...extra,
  }
}

const OPTIONS = [
  { id: "opus", label: "Opus" },
  { id: "sonnet", label: "Sonnet" },
]
const MODELS = { claude: OPTIONS }

test("the switch is offered only for a live agent of a type with models, with the engine up", () => {
  expect(switchOffer(agent(), true, MODELS)).toEqual({ offered: true, reason: null })
  expect(switchOffer(agent({ status: "unknown" }), true, MODELS)).toEqual({ offered: true, reason: null })
  expect(switchOffer(agent(), false, MODELS)).toEqual({ offered: false })
  expect(switchOffer(agent({ gone: true }), true, MODELS)).toEqual({ offered: false })
  expect(switchOffer(agent({ agentType: "gemini" }), true, MODELS)).toEqual({ offered: false })
  expect(switchOffer(agent(), true, { claude: [] })).toEqual({ offered: false })
})

test("while a turn runs the switch shows disabled: switch when it's idle", () => {
  for (const extra of [{ status: "working" as const }, { status: "blocked" as const }, { subagents: ["Explore"] }]) {
    expect(switchOffer(agent(extra), true, MODELS)).toEqual({ offered: true, reason: "Switch when it's idle" })
  }
  expect(IDLE_REASON).toBe("Switch when it's idle")
})

test("the menu entry is disabled with its reason while busy and absent when not offered", () => {
  expect(switchMenuItems(agent(), true, MODELS)).toEqual([{ id: "switchModel", label: "Switch model…", icon: "switchModel", danger: false, disabled: false, hint: null }])
  expect(switchMenuItems(agent({ status: "working" }), true, MODELS)).toEqual([{ id: "switchModel", label: "Switch model…", icon: "switchModel", danger: false, disabled: true, hint: IDLE_REASON }])
  expect(switchMenuItems(agent({ agentType: "gemini" }), true, MODELS)).toEqual([])
})

test("a disabled menu item is never focused first", () => {
  expect(firstFocusIndex([{ disabled: true }, { danger: false }])).toBe(1)
  expect(firstFocusIndex([{ disabled: true }])).toBe(-1)
})

test("the current model is found by the shown label; the dialog acts only on a different choice and never while sending", () => {
  expect(currentModelId(agent({ model: "Sonnet" }), OPTIONS)).toBe("sonnet")
  expect(currentModelId(agent({ model: "claude-x-1" }), OPTIONS)).toBeNull()
  expect(currentModelId(agent(), OPTIONS)).toBeNull()
  const pick = (chosen: string | null, current: string | null) => switchChange({ model: chosen, effort: null }, { model: current, effort: null })
  expect(canSubmitSwitch(pick("sonnet", "sonnet"), "choose")).toBe(false)
  expect(canSubmitSwitch(pick(null, "sonnet"), "choose")).toBe(false)
  expect(canSubmitSwitch(pick("opus", "sonnet"), "choose")).toBe(true)
  expect(canSubmitSwitch(pick("opus", null), "choose")).toBe(true)
  expect(canSubmitSwitch(pick("opus", "sonnet"), "sending")).toBe(false)
  expect(canSubmitSwitch(pick("opus", "sonnet"), "saved")).toBe(false)
})

test("the model tag shows the agent's model while it is live", () => {
  expect(modelTag(agent({ model: "Opus" }))).toBe("Opus")
  expect(modelTag(agent({ gone: true, model: "Opus" }))).toBeNull()
})

test("route answers map to plain errors and texts", () => {
  expect(modelErrorFrom(409, { error: "agent_busy" })).toBe("busy")
  expect(modelErrorFrom(409, { error: "changed" })).toBe("changed")
  expect(modelErrorFrom(409, { error: "busy" })).toBe("app_busy")
  expect(modelErrorFrom(404, null)).toBe("not_found")
  expect(modelErrorFrom(422, null)).toBe("unsupported")
  expect(modelErrorFrom(400, { error: "bad_model" })).toBe("bad_model")
  expect(modelErrorFrom(502, null)).toBe("engine")
  expect(modelErrorText("fixer", "busy")).toBe("fixer is working. Switch when it's idle.")
  expect(modelErrorText("fixer", "changed")).toBe("That agent changed. Check the list and try again.")
  expect(modelErrorText("fixer", "engine")).toBe("Got6 could not switch the model. Try again.")
  expect(savedText("fixer", "Sonnet")).toBe("Saved. fixer switches to Sonnet from its next message.")
})

test("the route's answer becomes a result", () => {
  expect(switchModelResultFrom(204, null)).toEqual({ ok: true })
  expect(switchModelResultFrom(409, { error: "agent_busy" })).toEqual({ ok: false, error: "busy" })
})

test("a send refused while the model is being switched says so with the agent's name", () => {
  expect(sendErrorFrom(409, { error: "switch_pending" })).toBe("switch_pending")
  expect(sendErrorText("switch_pending", "fixer")).toBe("fixer is switching models. Your message was not sent; try again in a moment.")
  expect(sendErrorText("blocked", "fixer")).toBe("The agent is blocked. Answer its question first.")
})

test("notes go between rows by time, like alerts", () => {
  const rows = [{ at: null }, { at: 10 }, { at: 30 }]
  const lines = [{ id: "n2", at: 20 }, { id: "n1", at: 5 }, { id: "n3", at: 40 }]
  const out = interleaveLines(rows, lines, (row) => row.at, (line) => line.at)
  expect(out.map((item) => (item.kind === "line" ? item.line.id : `row${item.row.at}`))).toEqual(["n1", "rownull", "row10", "n2", "row30", "n3"])
})

test("notes in state never count as unread, activity or waiting", () => {
  const note = { kind: "note", id: "n1", workspaceId: "w1", paneId: "w1:p1", agentName: "fixer", text: "fixer switches to Sonnet from its next message.", at: "2026-01-01T00:00:00.000Z" }
  const state = { engineUp: true, spaces: [], agents: [], messages: [], unread: {}, readState: {}, readCutoff: null, history: { all: null, spaces: {} }, reactions: [], leadReactions: [], me: { displayName: "Ada", avatar: null }, accounts: [], alerts: [], models: {}, kinds: {}, notes: [note], groups: [] }
  expect(isAppState(state)).toBe(true)
  expect(unreadCount("w1", state.messages, null)).toBe(0)
  expect(activityUnreadCount(state.messages, new Map())).toBe(0)
  expect(needsYou(agent(), state.messages, new Set())).toBe(false)
})
