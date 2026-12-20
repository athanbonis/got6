import { expect, test } from "vitest"
import { ownerWordsOnly, promptsOf } from "../../src/server/messages/transcriptWords.js"
import type { Message } from "../../src/shared/types.js"

const intro = "You are Lead, the owner's lead. Keep replies short."

test("a first prompt shows only the owner's words, not the intro and context Got6 added", () => {
  const items = [
    { role: "user" as const, text: `${intro}\n\nSpace: Demo garden\n\nplan the spring beds\n\nReply in the chat.` },
    { role: "assistant" as const, text: "Here is a plan." },
    { role: "tool" as const, text: "Bash" },
    { role: "user" as const, text: "and the herbs?" },
  ]
  expect(ownerWordsOnly(items, ["plan the spring beds", "and the herbs?", "plan"])).toEqual([
    { role: "user", text: "plan the spring beds" },
    { role: "assistant", text: "Here is a plan." },
    { role: "tool", text: "Bash" },
    { role: "user", text: "and the herbs?" },
  ])
})

test("a user line with no stored prompt stays as it is", () => {
  const items = [{ role: "user" as const, text: "note from Got6" }]
  expect(ownerWordsOnly(items, ["", "  "])).toEqual(items)
})

test("only the pane's prompts count", () => {
  const base = { workspaceId: "w", agentName: "Lead", agentType: "claude", at: "t", queued: false }
  const messages = [
    { ...base, id: "1", kind: "prompt", paneId: "p1", text: "one" },
    { ...base, id: "2", kind: "prompt", paneId: "p2", text: "two" },
  ] as Message[]
  expect(promptsOf(messages, "p1")).toEqual(["one"])
})
