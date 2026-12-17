import { expect, test } from "vitest"
import { movedNote, recentChatText, switchTarget } from "../../src/shared/accountSwitch.js"
import type { Message } from "../../src/shared/types.js"

const NOW = new Date(2026, 11, 16, 12, 0).getTime()
const AT = new Date(2026, 11, 16, 22, 0).getTime()
const full = { percent: 100, resetsAt: AT }
const room = { percent: 20, resetsAt: AT }
const order = [null, "work", "side"]

test("moves to the next account with room, with the old one's reset", () => {
  expect(switchTarget(null, order, [{ id: null, windows: [full, null] }, { id: "work", windows: [room, null] }], NOW)).toEqual({ to: "work", until: AT })
  expect(switchTarget("work", order, [{ id: null, windows: [full, null] }, { id: "work", windows: [full, null] }, { id: "side", windows: [room, null] }], NOW)?.to).toBe("side")
  // An unknown reading counts as room.
  expect(switchTarget(null, order, [{ id: null, windows: [full, null] }], NOW)?.to).toBe("work")
})

test("waits when every account is full, or the agent's own reading is not full", () => {
  const all = order.map((id) => ({ id, windows: [full, null] }))
  expect(switchTarget(null, order, all, NOW)).toBeNull()
  expect(switchTarget(null, order, [{ id: null, windows: [room, null] }, { id: "work", windows: [room, null] }], NOW)).toBeNull()
  expect(switchTarget(null, order, [], NOW)).toBeNull()
  // A window that has reset is not full.
  expect(switchTarget(null, order, [{ id: null, windows: [{ percent: 100, resetsAt: NOW - 1 }, null] }], NOW)).toBeNull()
})

test("the note names the new and the old account and the local reset time", () => {
  expect(movedNote("orderify", "Usual login", AT)).toBe("moved to orderify: Usual login full until 22:00")
})

const msg = (kind: "prompt" | "reply", text: string, paneId = "p1"): Message => ({ id: text, workspaceId: "w1", paneId, agentName: "a", agentType: "claude", at: "2026-12-16T10:00:00Z", kind, text, ...(kind === "prompt" ? { queued: false } : { transcriptPath: "" }) }) as Message

test("the recent chat is the end of this agent's messages, cut and capped", () => {
  const messages = [msg("prompt", "old"), msg("prompt", "other", "p2"), msg("reply", "the answer"), msg("prompt", "next step")]
  expect(recentChatText(messages, "p1")).toBe("Owner: old\n\nYou: the answer\n\nOwner: next step")
  expect(recentChatText([], "p1")).toBe("")
  const long = recentChatText([msg("reply", "x".repeat(5000))], "p1")
  expect(long.length).toBeLessThan(1300)
  const many = recentChatText(Array.from({ length: 8 }, (_, i) => msg("reply", `${i}`.repeat(1200))), "p1")
  expect(many.length).toBeLessThanOrEqual(6000 + 20)
})
