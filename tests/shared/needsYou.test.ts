import { expect, test } from "vitest"
import { acknowledgedIds, latestByPane, ownerWait, waitsForYou } from "../../src/shared/needsYou.js"
import type { Message } from "../../src/shared/types.js"

const base = { workspaceId: "w1", agentName: "a", agentType: "claude" as const }
const reply = (id: string, paneId: string, at: string, text: string): Message => ({ ...base, kind: "reply", id, paneId, at, text, transcriptPath: "" })
const prompt = (id: string, paneId: string, at: string): Message => ({ ...base, kind: "prompt", id, paneId, at, text: "go", queued: false })
const blocked = (id: string, paneId: string, at: string): Message => ({ ...base, kind: "blocked", id, paneId, at })
const NONE: ReadonlySet<string> = new Set()

test("a reply ending in a question waits until it gets a ✅; a blocked message always waits", () => {
  expect(waitsForYou(reply("r", "p", "t", "Ship it?"), NONE)).toBe(true)
  expect(waitsForYou(reply("r", "p", "t", "Ship it?"), new Set(["r"]))).toBe(false)
  expect(waitsForYou(reply("r", "p", "t", "Shipped."), NONE)).toBe(false)
  expect(waitsForYou(blocked("b", "p", "t"), NONE)).toBe(true)
  expect(waitsForYou(prompt("q", "p", "t"), NONE)).toBe(false)
})

test("only a ✅ acknowledges a reply", () => {
  expect([...acknowledgedIds([{ messageId: "a", emoji: "✅", at: "t" }, { messageId: "b", emoji: "👍", at: "t" }])]).toEqual(["a"])
})

test("the latest message per pane, prompts included", () => {
  const latest = latestByPane([reply("1", "p1", "2026-11-30T10:00:00Z", "Ok?"), prompt("2", "p1", "2026-11-30T11:00:00Z"), reply("3", "p2", "2026-11-30T09:00:00Z", "x")])
  expect(latest.get("p1")?.id).toBe("2")
  expect(latest.get("p2")?.id).toBe("3")
})

test("why an agent needs the owner: asks, blocked, or an open question", () => {
  const ask = reply("r", "p1", "t", "Should I send the Slack draft?")
  expect(ownerWait("idle", ask, NONE, 2)).toEqual({ kind: "asks", count: 2 })
  expect(ownerWait("blocked", undefined, NONE)).toEqual({ kind: "blocked" })
  expect(ownerWait("idle", blocked("b", "p1", "t"), NONE)).toEqual({ kind: "blocked" })
  expect(ownerWait("idle", ask, NONE)).toEqual({ kind: "question" })
  expect(ownerWait("idle", ask, new Set(["r"]))).toBeNull()
  expect(ownerWait("idle", prompt("q", "p1", "t"), NONE)).toBeNull()
  expect(ownerWait("working", undefined, NONE)).toBeNull()
})
