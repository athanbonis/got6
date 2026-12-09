import { expect, test } from "vitest"
import { inputFromDescription, plainValue, toolLabel } from "../../src/shared/toolLabel.js"

test("a Slack draft names the recipient", () => {
  expect(toolLabel("mcp__claude_ai_Slack__slack_send_message_draft", { recipient_name: "Tiago Ling", message: "hi" })).toBe("save a Slack draft to Tiago Ling")
  expect(toolLabel("mcp__claude_ai_Slack__slack_send_message", { channel_name: "#dev" })).toBe("send a Slack message to #dev")
  expect(toolLabel("mcp__claude_ai_Slack__slack_send_message_draft", { channel_id: "C0123456789" })).toBe("save a Slack draft")
})

test("known Jira, Confluence and Gmail verbs", () => {
  expect(toolLabel("mcp__claude_ai_Atlassian__createJiraIssue", {})).toBe("create a Jira issue")
  expect(toolLabel("mcp__claude_ai_Atlassian__updateConfluencePage", {})).toBe("update a Confluence page")
  expect(toolLabel("mcp__claude_ai_Gmail__create_draft", { to: ["a@b.c"] })).toBe("save an email draft to a@b.c")
  expect(toolLabel("mcp__claude_ai_Gmail__send_message", undefined)).toBe("send an email")
})

test("an unknown MCP tool is humanized; an unknown plain tool falls back", () => {
  expect(toolLabel("mcp__claude_ai_Slack__slack_read_channel")).toBe("use Slack: slack read channel")
  expect(toolLabel("mcp__my_server__doThing")).toBe("use My Server: do thing")
  expect(toolLabel("mcp__got6__ask_owner")).toBe("use Got6: ask owner")
  expect(toolLabel("Frobnicate")).toBe("use Frobnicate")
  expect(toolLabel("")).toBe("use a tool")
})

test("built-ins use the command's first word, a file's base name and a URL's host", () => {
  expect(toolLabel("Bash", { command: "git push --force" })).toBe("run a command (git)")
  expect(toolLabel("Bash", {})).toBe("run a command")
  expect(toolLabel("Edit", { file_path: "C:\\repo\\src\\app.ts" })).toBe("edit app.ts")
  expect(toolLabel("Write", { file_path: "/a/b/c.md" })).toBe("edit c.md")
  expect(toolLabel("Edit")).toBe("edit a file")
  expect(toolLabel("WebFetch", { url: "https://example.com/x?y=1" })).toBe("open example.com")
  expect(toolLabel("Command", { command: "npm test" })).toBe("run a command (npm)")
})

test("long, multiline and control-character values are cut to plain text", () => {
  const long = plainValue(`a\nb\u0007${"x".repeat(100)}<b>`)
  expect(long).not.toMatch(/[\n\u0007<>]/)
  expect(long.length).toBeLessThanOrEqual(60)
  expect(toolLabel("Bash", { command: "rm\n-rf /" })).toBe("run a command (rm)")
  expect(toolLabel("mcp__s__slack_send_message_draft", { recipient: "x" })).toBe("use S: slack send message draft")
  expect(plainValue(5)).toBe("")
})

test("the input is read back from a card's shown text, or not at all", () => {
  expect(inputFromDescription('{"command":"ls"}')).toEqual({ command: "ls" })
  expect(inputFromDescription('ls\n\n{\n  "command": "ls",\n  "x": 1\n}')).toEqual({ command: "ls", x: 1 })
  expect(inputFromDescription("ls -la")).toBeUndefined()
  expect(inputFromDescription('{"cut')).toBeUndefined()
  expect(inputFromDescription("")).toBeUndefined()
})
