import { expect, test } from "vitest"
import type { Agent, Message } from "../../src/shared/types.js"
import type { AgentRenameError } from "../../web/src/api.js"
import { agentRenameErrorText, agentRenameOutcome, sameSession, shownAgentName } from "../../web/src/agentRename.js"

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

const reply: Message = { id: "r1", kind: "reply", workspaceId: "w1", paneId: "w1:p1", agentName: "old-name", agentType: "claude", at: "t", text: "x", transcriptPath: "" }

test("old messages show the live agent's current name, and the stored name once it is closed", () => {
  expect(shownAgentName(reply, agent())).toBe("fixer")
  expect(shownAgentName(reply, agent({ gone: true, name: "old-name" }))).toBe("old-name")
  expect(shownAgentName(reply, agent({ gone: true, name: "other" }))).toBe("old-name")
  expect(shownAgentName(reply, undefined)).toBe("old-name")
  expect(shownAgentName(reply, agent({ paneId: "w1:p9" }))).toBe("old-name")
})

test("an agent rename is checked first: unchanged, bad, taken by another live agent, or a shared tab", () => {
  const members = [agent(), agent({ paneId: "w1:p2", tabId: "w1:t2", name: "docs" }), agent({ paneId: "w1:p3", tabId: "w1:t3", name: "old", gone: true })]
  expect(agentRenameOutcome(members[0], " fixer ", members)).toEqual({ kind: "unchanged" })
  expect(agentRenameOutcome(members[0], "-x", members)).toEqual({ kind: "error", error: "bad_name" })
  expect(agentRenameOutcome(members[0], "Docs", members)).toEqual({ kind: "error", error: "name_taken" })
  expect(agentRenameOutcome(members[0], "old", members)).toEqual({ kind: "send", name: "old" })
  expect(agentRenameOutcome(members[0], "Fixer", members)).toEqual({ kind: "send", name: "Fixer" })
})

test("every agent rename error has plain words", () => {
  const errors: AgentRenameError[] = ["bad_name", "name_taken", "not_found", "busy", "rename_failed", "network", "unknown"]
  for (const error of errors) expect(agentRenameErrorText(error)).toMatch(/^[A-Z].+\.$/)
})

test("a reply's go-ahead is offered only to the session that wrote it, when both are known", () => {
  const withSession: Message = { ...reply, sessionId: "s-1" }
  expect(sameSession(withSession, agent({ sessionId: "s-1" }))).toBe(true)
  expect(sameSession(withSession, agent({ sessionId: "s-2" }))).toBe(false)
  // A handover Got6 made itself, under way or noted, is no other session.
  expect(sameSession(withSession, agent({ sessionId: "s-2", handover: { phase: "starting", sessionId: "s-1" } }))).toBe(true)
  const noted = { kind: "note", id: "n", workspaceId: "w1", paneId: withSession.paneId, agentName: "fixer", text: "", at: "", handover: { kind: "handover", tokens: null, sessionId: "s-1", toSessionId: "s-2" } } as never
  expect(sameSession(withSession, agent({ sessionId: "s-2" }), [noted])).toBe(true)
  expect(sameSession(withSession, agent({ sessionId: "s-2" }), [{ ...(noted as object), paneId: "other" } as never])).toBe(false)
  // Replaced another way after the handover, or the new session not known yet: refused.
  expect(sameSession(withSession, agent({ sessionId: "s-3" }), [noted])).toBe(false)
  expect(sameSession(withSession, agent({ sessionId: "s-2" }), [{ ...(noted as object), handover: { kind: "handover", tokens: null, sessionId: "s-1" } } as never])).toBe(false)
  expect(sameSession(withSession, agent({ sessionId: null }))).toBe(true)
  expect(sameSession(reply, agent({ sessionId: "s-2" }))).toBe(true)
  expect(sameSession(withSession, undefined)).toBe(true)
})
