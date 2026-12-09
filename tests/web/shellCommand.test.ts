import { expect, test } from "vitest"
import type { ShellRun } from "../../src/shared/shellRun.js"
import type { Agent } from "../../src/shared/types.js"
import { parseShellText, runStatusText, sendTargets, shellErrorFrom, shellErrorText, shellPaneOf } from "../../web/src/shellCommand.js"

function agent(name: string, extra: Partial<Agent> = {}): Agent {
  return { paneId: `p-${name}`, tabId: `t-${name}`, workspaceId: "w1", name, agentType: "claude", status: "idle", sessionId: null, cwd: "/work", managed: true, gone: false, subagents: [], usage: null, delegate: false, model: null, avatar: null, ...extra }
}

const RUN: ShellRun = { id: "r1", workspaceId: "w1", paneId: null, agentName: null, command: "ls", folder: "/repo", at: "2026-11-28T10:00:00.000Z", running: false, end: "exit", code: 0, ms: 1000, tail: "", chars: 0, cut: 0, sentTo: [] }

const AGENTS = [agent("ada"), agent("ada-two"), agent("old", { gone: true })]

test("! runs a command in the space's folder; other text is not a command", () => {
  expect(parseShellText("!git status", AGENTS)).toEqual({ paneId: null, command: "git status" })
  expect(parseShellText("  ! ls -la  ", AGENTS)).toEqual({ paneId: null, command: "ls -la" })
  expect(parseShellText("hello !", AGENTS)).toBeNull()
  expect(parseShellText("$new", AGENTS)).toBeNull()
  expect(parseShellText("/help", AGENTS)).toBeNull()
})

test("@name ! runs it in that agent's folder", () => {
  expect(parseShellText("@ada !npm test", AGENTS)).toEqual({ paneId: "p-ada", command: "npm test" })
  expect(parseShellText("@ada-two: !pwd", AGENTS)).toEqual({ paneId: "p-ada-two", command: "pwd" })
  expect(parseShellText("@ada please run !this", AGENTS)).toBeNull()
  expect(parseShellText("@nobody !ls", AGENTS)).toBeNull()
})

test("an empty command or a closed agent is an error, not a message", () => {
  expect(parseShellText("!", AGENTS)).toEqual({ error: "empty", paneId: null })
  expect(parseShellText("@ada !   ", AGENTS)).toEqual({ error: "empty", paneId: "p-ada" })
  expect(parseShellText("@old !ls", AGENTS)).toEqual({ error: "agent_gone" })
  expect(parseShellText(`!${"x".repeat(5000)}`, AGENTS)).toEqual({ error: "too_long", paneId: null })
})

test("the folder hint follows the agent named, even before a command is typed", () => {
  expect(shellPaneOf(parseShellText("!", AGENTS))).toBeNull()
  expect(shellPaneOf(parseShellText("@ada !", AGENTS))).toBe("p-ada")
  expect(shellPaneOf(parseShellText("@old !ls", AGENTS))).toBeUndefined()
  expect(shellPaneOf(parseShellText("hello", AGENTS))).toBeUndefined()
})

test("status reads running, or how it ended", () => {
  expect(runStatusText({ ...RUN, running: true, end: null, code: null, ms: null })).toBe("Running…")
  expect(runStatusText(RUN)).toBe("Exit code 0 after 1s.")
})

test("send goes by default to the run's agent, else the only live agent here", () => {
  const live = [agent("ada"), agent("bob"), agent("old", { gone: true }), agent("far", { workspaceId: "w2" })]
  expect(sendTargets({ ...RUN, paneId: "p-bob" }, live)).toEqual({ agents: [live[0], live[1]], preferred: "p-bob" })
  expect(sendTargets(RUN, live).preferred).toBeNull()
  expect(sendTargets(RUN, [live[0], live[2]])).toEqual({ agents: [live[0]], preferred: "p-ada" })
  expect(sendTargets({ ...RUN, sentTo: ["p-ada"] }, [live[0]])).toEqual({ agents: [], preferred: null })
})

test("server answers map to those errors", () => {
  expect(shellErrorFrom(429, { error: "too_many" })).toBe("too_many")
  expect(shellErrorFrom(409, { error: "switch_pending" })).toBe("busy")
  expect(shellErrorFrom(404, null)).toBe("not_found")
  expect(shellErrorFrom(500, null)).toBe("failed")
})

test("errors read plainly", () => {
  expect(shellErrorText("too_many")).toMatch(/Three/)
  expect(shellErrorText("no_folder")).toMatch(/folder/)
})
