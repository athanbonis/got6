import { expect, test } from "vitest"
import type { Agent, Message } from "../../src/shared/types.js"
import { needsYou } from "../../web/src/derive.js"
import { formatClock } from "../../web/src/format.js"
import { limitWaitIds, limitWaitText } from "../../web/src/limitWait.js"
import { memberStatusLines } from "../../web/src/memberStatus.js"

const NOW = new Date(2026, 11, 16, 12, 0).getTime()
const at = new Date(2026, 11, 16, 17, 11).toISOString()
const AGENT = { paneId: "p1", workspaceId: "w1", name: "a", agentType: "claude", status: "idle", sessionId: "s", cwd: "/x", subagents: [], limitWait: { id: "l1", at } } as unknown as Agent
const ASKED = { kind: "reply", id: "m1", paneId: "p1", workspaceId: "w1", agentName: "a", agentType: "claude", sessionId: "s", at: new Date(NOW).toISOString(), text: "Shall I go on?" } as unknown as Message

test("an agent at its limit waits for the reset, not for the owner", () => {
  expect(memberStatusLines([AGENT], [ASKED], NOW, new Set()).get("p1")).toBe(`usage limit reached, goes on ${formatClock(at)}`)
  expect(needsYou(AGENT, [ASKED], new Set())).toBe(false)
  expect(needsYou({ ...AGENT, limitWait: undefined }, [ASKED], new Set())).toBe(true)
})

test("the words name another day, or no time when it is not known; only live waits offer Cancel", () => {
  const later = new Date(2026, 11, 18, 9, 5)
  const words = limitWaitText({ id: "l", at: later.toISOString() }, NOW)
  expect(words).toContain("18")
  expect(words.endsWith(` ${formatClock(later.toISOString())}`)).toBe(true)
  expect(limitWaitText({ id: "l", at: null }, NOW)).toBe("usage limit reached, waits for the reset")
  expect([...limitWaitIds([AGENT, { ...AGENT, limitWait: undefined }])]).toEqual(["l1"])
})
