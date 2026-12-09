import { expect, test } from "vitest"
import { deckInSpace } from "../../web/src/deckCards.js"
import { asksInChat, permissionAnsweredText, permissionAskText, permissionDetails } from "../../web/src/permissionText.js"

test("a permission ask says in plain words what the agent wants; the raw call is in the details", () => {
  expect(permissionAskText("fixer", { toolName: "Bash" })).toBe("fixer wants to run a command.")
  expect(permissionAskText("Got6", { toolName: "Bash", description: "git status\n\n" + JSON.stringify({ command: "git status" }) })).toBe("Got6 wants to run a command (git).")
  expect(permissionAskText("Got6", { toolName: "mcp__claude_ai_Slack__slack_send_message_draft", description: JSON.stringify({ recipient_name: "Tiago Ling" }) })).toBe("Got6 wants to save a Slack draft to Tiago Ling.")
  expect(permissionAskText("fixer", { toolName: "mcp__x__y" })).toBe("fixer wants to use X: y.")
})

test("the details box keeps the raw tool name and the whole call", () => {
  expect(permissionDetails({ toolName: "mcp__x__y", description: "{}" })).toBe("mcp__x__y\n\n{}")
  expect(permissionDetails({ toolName: "Bash", description: "" })).toBe("Bash")
})

test("an answered ask says which way it went", () => {
  expect(permissionAnsweredText("allow")).toBe("Allowed")
  expect(permissionAnsweredText("deny")).toBe("Denied")
})

test("the Lead chat lists no permission asks under its messages; other chats list them", () => {
  const asks = [{ id: "a1" }]
  expect(asksInChat(asks, true)).toEqual([])
  expect(asksInChat(asks, false)).toEqual(asks)
})

// Lead desk in Spaces uses the same deck as the Lead tab, so its chat lists no inline asks.
test("the Lead desk view has the deck and no inline ask list", () => {
  const asks = [{ id: "a1" }, { id: "a2" }, { id: "a3" }]
  expect(deckInSpace(true, true)).toBe(true)
  expect(asksInChat(asks, deckInSpace(true, true))).toEqual([])
  // Another agent's space keeps its list; so does the desk before its view loads.
  expect(asksInChat(asks, deckInSpace(undefined, true))).toEqual(asks)
  expect(asksInChat(asks, deckInSpace(true, false))).toEqual(asks)
})
