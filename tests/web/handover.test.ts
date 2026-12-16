import { expect, test, vi } from "vitest"
import type { Agent } from "../../src/shared/types.js"
import { avatarMenuItems } from "../../web/src/agentMenu.js"
import { HANDOVER_LABEL, handoverChoiceText, handoverErrorFrom, handoverErrorText, handoverItems } from "../../web/src/handover.js"
import type { AgentSwitches } from "../../web/src/menuTypes.js"
import { sendErrorFrom } from "../../web/src/api.js"
import { sendErrorText } from "../../web/src/sendErrors.js"

function agent(extra: Partial<Agent> = {}): Agent {
  return { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", name: "fixer", agentType: "claude", status: "idle", sessionId: "s1", cwd: "C:/work", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null, ...extra }
}

test("the menu offers a handover for a live agent with the engine up, not while one is under way", () => {
  expect(handoverItems(agent(), true).map((item) => item.label)).toEqual([HANDOVER_LABEL])
  expect(handoverItems(agent(), false)).toEqual([])
  expect(handoverItems(agent({ gone: true }), true)).toEqual([])
  expect(handoverItems(agent({ handover: { phase: "asking" } }), true)).toEqual([])
})

test("choosing it in the avatar menu calls onHandover", () => {
  const onHandover = vi.fn()
  const switches: AgentSwitches = { onDelegate: vi.fn(async () => ({ ok: true as const })), models: {}, onSwitchModel: vi.fn(), onChangeAvatar: vi.fn(), onShowChanges: vi.fn(), onShowScreen: vi.fn(), onHandover }
  const a = agent()
  avatarMenuItems(a, true, switches, { mention: vi.fn(), end: vi.fn() })
    .find((item) => item.label === HANDOVER_LABEL)
    ?.onSelect()
  expect(onHandover).toHaveBeenCalledWith(a)
})

test("errors read plainly", () => {
  expect(handoverErrorFrom(409, { error: "already" })).toBe("already")
  expect(handoverErrorFrom(409, { error: "agent_busy" })).toBe("busy")
  expect(handoverErrorFrom(409, { error: "not_waiting" })).toBe("not_waiting")
  expect(handoverErrorText("fixer", "busy")).toContain("fixer is working")
})

test("a send refused during a handover says so", () => {
  expect(sendErrorFrom(404, { error: "start_refused" })).toBe("start_refused")
  expect(sendErrorFrom(404, { error: "not_found" })).toBe("gone")
  expect(sendErrorFrom(409, { error: "handover_pending" })).toBe("handover_pending")
  expect(sendErrorText("handover_pending", "fixer")).toContain("handing over")
})

test("the choice says why it is asked", () => {
  expect(handoverChoiceText("fixer", { phase: "choose", reason: "timeout" })).toContain("in time")
  expect(handoverChoiceText("fixer", { phase: "choose", reason: "empty" })).toContain("empty notebook")
})
