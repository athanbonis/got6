import { expect, test } from "vitest"
import { checkShellCommand, isShellRun, MAX_SHELL_COMMAND, SEND_OUTPUT_CHARS, shellSendText, type ShellRun } from "../../src/shared/shellRun.js"

const RUN: ShellRun = {
  id: "r1",
  workspaceId: "w1",
  paneId: null,
  agentName: null,
  command: "npm test",
  folder: "/repo",
  at: "2026-11-28T10:00:00.000Z",
  running: false,
  end: "exit",
  code: 1,
  ms: 2300,
  tail: "",
  chars: 0,
  cut: 0,
  sentTo: [],
}

test("a command is one trimmed piece of text, never empty, too long or with a NUL", () => {
  expect(checkShellCommand("  ls -la ")).toBe("ls -la")
  expect(checkShellCommand("   ")).toBeNull()
  expect(checkShellCommand("a\u0000b")).toBeNull()
  expect(checkShellCommand("x".repeat(MAX_SHELL_COMMAND + 1))).toBeNull()
  expect(checkShellCommand(42)).toBeNull()
})

test("a run is checked field by field", () => {
  expect(isShellRun(RUN)).toBe(true)
  expect(isShellRun({ ...RUN, end: "maybe" })).toBe(false)
  expect(isShellRun({ ...RUN, sentTo: [1] })).toBe(false)
  expect(isShellRun({ ...RUN, running: true, end: null, code: null, ms: null })).toBe(true)
})

test("the text for an agent has the folder, command, exit code and output in fences", () => {
  const text = shellSendText(RUN, "FAIL one\n")
  expect(text).toBe(["I ran a command in /repo:", "```", "npm test", "```", "Exit code 1 after 2s. Output:", "```", "FAIL one", "```"].join("\n"))
})

test("output with backticks gets a longer fence; long output keeps its end", () => {
  expect(shellSendText(RUN, "a ``` b")).toContain("````\na ``` b\n````")
  const long = shellSendText({ ...RUN, end: "exit", code: 0 }, `${"x".repeat(SEND_OUTPUT_CHARS)}END`)
  expect(long).toContain("[earlier output cut]")
  expect(long).toContain("END")
  expect(long.length).toBeLessThan(SEND_OUTPUT_CHARS + 500)
})

test("no output, a stop and a timeout read plainly", () => {
  expect(shellSendText({ ...RUN, code: 0 }, "")).toContain("Exit code 0 after 2s. No output.")
  expect(shellSendText({ ...RUN, end: "stopped", code: null }, "")).toContain("Stopped after 2s.")
  expect(shellSendText({ ...RUN, end: "timeout", code: null }, "")).toContain("Timed out after 2s.")
})
