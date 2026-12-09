import { expect, test } from "vitest"
import type { Agent, Message } from "../../src/shared/types.js"
import { agentTagText, canSwitch, delegateErrorText, detailsTagText, delegateLabel, delegateMenuItems, kindLabel, modelsFor, modelTag, settingsAgentFor, switchErrorFrom } from "../../web/src/agentControls.js"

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

test("only a live supported agent with the engine up can be switched", () => {
  expect(canSwitch(agent(), true)).toBe(true)
  expect(canSwitch(agent(), false)).toBe(false)
  expect(canSwitch(agent({ gone: true }), true)).toBe(false)
  expect(canSwitch(agent({ agentType: "gemini" }), true)).toBe(false)
})

test("the delegate menu entry turns it on or off", () => {
  expect(delegateMenuItems(agent(), true)).toEqual([{ id: "delegate", label: "Turn on delegate", icon: "delegate", danger: false }])
  expect(delegateMenuItems(agent({ delegate: true }), true)).toEqual([{ id: "delegate", label: "Turn off delegate", icon: "delegate", danger: false }])
  expect(delegateMenuItems(agent(), false)).toEqual([])
  expect(delegateMenuItems(agent({ agentType: "gemini" }), true)).toEqual([])
})

test("labels and error text", () => {
  expect(delegateLabel).toBe("Delegate to sub-agents")
  expect(delegateErrorText("fixer", "not_found")).toBe("Could not change delegate for fixer: it has ended.")
  expect(delegateErrorText("fixer", "unsupported")).toBe("Could not change delegate for fixer: this agent type has no sub-agents.")
  expect(delegateErrorText("fixer", "failed")).toBe("Could not change delegate for fixer. Try again.")
})

const OPTIONS = [
  { id: "opus", label: "Opus" },
  { id: "sonnet", label: "Sonnet" },
]

test("modelsFor gives the agent type's list, or none", () => {
  expect(modelsFor({ claude: OPTIONS }, "claude")).toEqual(OPTIONS)
  expect(modelsFor({ claude: OPTIONS }, "gemini")).toEqual([])
})

test("the model tag is the server's model text for a live agent", () => {
  expect(modelTag(agent({ model: "Sonnet" }))).toBe("Sonnet")
  expect(modelTag(agent())).toBeNull()
  expect(modelTag(agent({ model: "Sonnet", gone: true }))).toBeNull()
})

test("a failed delegate change maps to an error, including the engine being unreachable", () => {
  expect(switchErrorFrom(404)).toBe("not_found")
  expect(switchErrorFrom(422)).toBe("unsupported")
  expect(switchErrorFrom(502)).toBe("failed")
  expect(switchErrorFrom(400)).toBe("failed")
})

type Reply = Extract<Message, { kind: "reply" }>
const REPLY: Reply = { id: "r1", workspaceId: "w1", paneId: "w1:p1", agentName: "fixer", agentType: "claude", at: "2026-11-25T12:00:00Z", kind: "reply", text: "Done.", transcriptPath: "" }

test("Details offers settings only for the message's own agent, still live in its pane", () => {
  const live = agent({ sessionId: "s-1" })
  expect(settingsAgentFor(REPLY, live)).toBe(live)
  expect(settingsAgentFor({ ...REPLY, agentName: "FIXER", sessionId: "s-1" }, live)).toBe(live)
  expect(settingsAgentFor({ ...REPLY, sessionId: "s-0" }, live)).toBeUndefined()
  expect(settingsAgentFor({ ...REPLY, agentName: "other" }, live)).toBeUndefined()
  expect(settingsAgentFor(REPLY, agent({ gone: true }))).toBeUndefined()
  expect(settingsAgentFor(REPLY, agent({ paneId: "w1:p2" }))).toBeUndefined()
  expect(settingsAgentFor(REPLY, undefined)).toBeUndefined()
})

test("kindLabel gives the server's label for the agent type, else nothing", () => {
  const kinds = { claude: "Claude agent" }
  expect(kindLabel(kinds, "claude")).toBe("Claude agent")
  expect(kindLabel(kinds, "gemini")).toBeNull()
  expect(kindLabel({ claude: "" }, "claude")).toBeNull()
  expect(kindLabel({}, "")).toBeNull()
  expect(kindLabel(kinds, "toString")).toBeNull()
})

test("one tag joins the kind word and the model", () => {
  expect(agentTagText("Claude", "Opus 5.5")).toBe("Claude Opus 5.5")
  expect(agentTagText("Claude", null)).toBe("Claude")
  expect(agentTagText(null, "Opus")).toBe("Opus")
  expect(agentTagText(null, null)).toBeNull()
  expect(agentTagText("Claude", "claude-new-9")).toBe("claude-new-9")
})

test("the Details tag shows the model only for the message's own live agent", () => {
  expect(detailsTagText("Claude", REPLY, agent({ model: "Opus" }))).toBe("Claude Opus")
  expect(detailsTagText("Claude", REPLY, agent({ model: "Opus", name: "other" }))).toBe("Claude")
  expect(detailsTagText("Claude", REPLY, undefined)).toBe("Claude")
})
