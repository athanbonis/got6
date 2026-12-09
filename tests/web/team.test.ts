import { expect, test } from "vitest"
import type { Agent, Message } from "../../src/shared/types.js"
import { helperCount, interimNote, teamWorkingText } from "../../web/src/team.js"

function agent(extra: Partial<Agent> = {}): Agent {
  return {
    paneId: "w1:p1",
    tabId: "w1:t1",
    workspaceId: "w1",
    name: "api-refactor",
    agentType: "claude",
    status: "working",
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

type Reply = Extract<Message, { kind: "reply" }>
const REPLY: Reply = { id: "r1", workspaceId: "w1", paneId: "w1:p1", agentName: "api-refactor", agentType: "claude", at: "2026-11-25T12:00:00Z", kind: "reply", text: "Started a helper.", transcriptPath: "" }

test("helperCount says one helper or N helpers", () => {
  expect(helperCount(1)).toBe("1 sub-agent")
  expect(helperCount(2)).toBe("2 sub-agents")
})

test("teamWorkingText names the lead's team and its helper count", () => {
  expect(teamWorkingText(agent({ subagents: ["Explore", "Plan"] }))).toBe("api-refactor's team is on it (2 sub-agents)…")
  expect(teamWorkingText(agent({ subagents: ["Explore"] }))).toBe("api-refactor's team is on it (1 sub-agent)…")
})

test("interimNote: only on interim replies, with the live helper count while it is the pane's latest", () => {
  expect(interimNote(REPLY, agent({ subagents: ["Explore"] }), true)).toBeNull()
  const interim: Reply = { ...REPLY, interim: true }
  expect(interimNote(interim, agent({ subagents: ["Explore", "Plan"] }), true)).toBe("still working with 2 sub-agents")
  expect(interimNote(interim, agent({ subagents: ["Explore"] }), true)).toBe("still working with 1 sub-agent")
  expect(interimNote(interim, agent({ subagents: ["Explore"] }), false)).toBe("sent while sub-agents were working")
  expect(interimNote(interim, agent(), true)).toBe("sent while sub-agents were working")
  expect(interimNote(interim, agent({ gone: true, subagents: ["Explore"] }), true)).toBe("sent while sub-agents were working")
  expect(interimNote(interim, undefined, true)).toBe("sent while sub-agents were working")
})
