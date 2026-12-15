import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { replyContext } from "../../src/server/messages/replyContext.js"

const SPACES = [{ id: "a", label: "Got6" }, { id: "b", label: "Orderify PRD-2.9" }]
const at = new Date(2026, 11, 15, 11, 43).toISOString()
const reply = (extra: object = {}): Message => ({ kind: "reply", id: "r", workspaceId: "w", paneId: "p", agentName: "L", agentType: "claude", at, text: "\n  The hotfix is merged.\nMore.", transcriptPath: "", ...extra }) as Message

test("names the time, the spaces and the first line", () => {
  expect(replyContext(reply({ spaces: ["a", "b"] }), SPACES)).toBe("Replying to your 11:43 message (Got6, Orderify PRD-2.9): The hotfix is merged.")
})

test("an older reply without spaces, or with ones that are gone, has no brackets", () => {
  expect(replyContext(reply(), SPACES)).toBe("Replying to your 11:43 message: The hotfix is merged.")
  expect(replyContext(reply({ spaces: ["gone"] }), SPACES)).toBe("Replying to your 11:43 message: The hotfix is merged.")
})

test("a long first line is cut; the owner's own message says so; a blocked line has none", () => {
  expect(replyContext(reply({ text: "x".repeat(300) }), SPACES)?.endsWith(`${"x".repeat(159)}…`)).toBe(true)
  const mine = { kind: "prompt", id: "m", workspaceId: "w", paneId: "p", agentName: "me", agentType: "claude", at, text: "Do it", queued: false } as Message
  expect(replyContext(mine, SPACES)).toBe("Replying to my own 11:43 message: Do it")
  expect(replyContext({ kind: "blocked", id: "b", workspaceId: "w", paneId: "p", agentName: "x", agentType: "claude", at } as Message, SPACES)).toBeUndefined()
})
