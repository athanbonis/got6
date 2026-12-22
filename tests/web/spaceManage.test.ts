import { expect, test } from "vitest"
import type { Agent } from "../../src/shared/types.js"
import type { RenameError } from "../../web/src/api.js"
import { closeSpaceText, confirmMatches, endAgentView, listNames, renameErrorText, renameOutcome } from "../../web/src/spaceManage.js"

function agent(name: string, extra: Partial<Agent> = {}): Agent {
  return {
    paneId: `w1:${name}`,
    tabId: `w1:t-${name}`,
    workspaceId: "w1",
    name,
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

test("names read as a plain list", () => {
  expect(listNames([])).toBe("")
  expect(listNames(["a"])).toBe("a")
  expect(listNames(["a", "b"])).toBe("a and b")
  expect(listNames(["a", "b", "c"])).toBe("a, b and c")
})

test("the confirmation matches the exact name after trimming, case included", () => {
  expect(confirmMatches("garden", "garden")).toBe(true)
  expect(confirmMatches("  garden ", "garden")).toBe(true)
  expect(confirmMatches("Garden", "garden")).toBe(false)
  expect(confirmMatches("garde", "garden")).toBe(false)
  expect(confirmMatches("", "garden")).toBe(false)
})

test("the close dialog names the live agents and who is working", () => {
  const members = [agent("fixer", { status: "working" }), agent("docs"), agent("old", { gone: true }), agent("lint", { status: "working" })]
  expect(closeSpaceText("garden", members)).toEqual({
    title: "Delete garden?",
    body: "This removes the project from Got6 and ends its 3 agents: fixer, docs and lint. Anything unsaved in those sessions is lost. Its folder and chat history stay on disk but are no longer shown.",
    working: "fixer and lint are working right now.",
  })
})

test("the close dialog reads right for one agent, one working, and none", () => {
  expect(closeSpaceText("garden", [agent("fixer", { status: "working" })])).toEqual({
    title: "Delete garden?",
    body: "This removes the project from Got6 and ends its 1 agent: fixer. Anything unsaved in that session is lost. Its folder and chat history stay on disk but are no longer shown.",
    working: "fixer is working right now.",
  })
  expect(closeSpaceText("garden", [agent("old", { gone: true })])).toEqual({
    title: "Delete garden?",
    body: "This removes the project from Got6. It has no agents. Its folder and chat history stay on disk but are no longer shown.",
    working: null,
  })
})


test("a rename is checked before it is sent: unchanged, bad or taken names never reach the server", () => {
  const spaces = [{ id: "w1", label: "garden" }, { id: "w2", label: "Shed" }]
  expect(renameOutcome("w1", " garden ", spaces)).toEqual({ kind: "unchanged" })
  expect(renameOutcome("w1", "-x", spaces)).toEqual({ kind: "error", error: "bad_name" })
  expect(renameOutcome("w1", "", spaces)).toEqual({ kind: "error", error: "bad_name" })
  expect(renameOutcome("w1", "shed", spaces)).toEqual({ kind: "error", error: "name_taken" })
  expect(renameOutcome("w1", " Garden ", spaces)).toEqual({ kind: "send", name: "Garden" })
  expect(renameOutcome("w1", "yard", spaces)).toEqual({ kind: "send", name: "yard" })
})

test("every rename error has plain words", () => {
  const errors: RenameError[] = ["bad_name", "name_taken", "not_found", "busy", "rename_failed", "network", "unknown"]
  for (const error of errors) {
    expect(renameErrorText(error)).toMatch(/^[A-Z].+\.$/)
  }
})

test("a space name starting with @ that matches no agent fails the space-name rule", () => {
  expect(renameOutcome("w1", "@nobody here", [{ id: "w1", label: "garden" }])).toEqual({ kind: "error", error: "bad_name" })
})

test("the End dialog warns from live data and says when the agent has gone", () => {
  expect(endAgentView("fixer", agent("fixer", { status: "working" }))).toEqual({ kind: "live", name: "fixer", working: true })
  expect(endAgentView("fixer", agent("fixer"))).toEqual({ kind: "live", name: "fixer", working: false })
  expect(endAgentView("fixer", agent("docs"))).toEqual({ kind: "live", name: "docs", working: false })
  expect(endAgentView("fixer", undefined)).toEqual({ kind: "gone", note: "fixer has already ended; its tab is closed." })
  expect(endAgentView("fixer", agent("fixer", { gone: true }))).toEqual({ kind: "gone", note: "fixer has already ended; its tab is closed." })
})
