import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { createReplyTraffic } from "../../src/server/lead/replyTraffic.js"
import { checkReplyRange, MAX_LAST_REPLIES, MAX_ONE_REPLY, MAX_REPLIES_TEXT, REPLY_PREVIEW, repliesInRange, repliesText } from "../../src/server/lead/leadReplies.js"

const reply = (paneId: string, at: string, text: string): Message => ({ kind: "reply", id: `r-${paneId}-${at}`, workspaceId: "w1", paneId, agentName: "x", agentType: "claude", at, text, transcriptPath: "" })

const AGENT = { paneId: "p1", name: "athena" }
const MESSAGES: Message[] = [
  reply("p1", "2026-11-30T10:00:00.000Z", "First."),
  reply("p2", "2026-11-30T10:30:00.000Z", "Other agent."),
  reply("p1", "2026-11-30T11:00:00.000Z", "Second?"),
  reply("p1", "2026-11-30T12:00:00.000Z", "Third."),
]

test("the range takes an ISO since and a last of 1 to 5", () => {
  expect(checkReplyRange({})).toEqual({ ok: true, range: { since: null, last: null, offset: 0, full: false } })
  expect(checkReplyRange({ since: "2026-11-30T10:30:00Z", last: 2 })).toEqual({ ok: true, range: { since: Date.parse("2026-11-30T10:30:00Z"), last: 2, offset: 0, full: false } })
  expect(checkReplyRange({ since: "yesterday" }).ok).toBe(false)
  expect(checkReplyRange({ last: 0 }).ok).toBe(false)
  expect(checkReplyRange({ last: MAX_LAST_REPLIES + 1 }).ok).toBe(false)
  expect(checkReplyRange({ last: "2" }).ok).toBe(false)
})

test("by default only the latest reply, as before", () => {
  expect(repliesText(MESSAGES, AGENT, "payments", { since: null, last: null })).toBe("athena in payments, reply at 2026-11-30T12:00:00.000Z:\n\nThird.")
  expect(repliesText([], AGENT, "payments", { since: null, last: null })).toBe("athena in payments has no reply yet.")
})

test("since and last give the replies in order with their times", () => {
  const since = Date.parse("2026-11-30T10:30:00Z")
  expect(repliesText(MESSAGES, AGENT, "payments", { since, last: null })).toBe(
    "athena in payments, 2 replies, oldest first:\n\n--- reply at 2026-11-30T11:00:00.000Z ---\nSecond?\n\n--- reply at 2026-11-30T12:00:00.000Z ---\nThird.",
  )
  expect(repliesText(MESSAGES, AGENT, "payments", { since: null, last: 2 })).toContain("(1 earlier not shown)")
  expect(repliesInRange(MESSAGES, "p1", { since: null, last: 5 }).replies.map((one) => one.text)).toEqual(["First.", "Second?", "Third."])
  expect(repliesText(MESSAGES, AGENT, "payments", { since: Date.parse("2026-12-01T00:00:00Z"), last: null })).toBe("athena in payments has no reply since then.")
})

test("since alone shows at most the newest five", () => {
  const many = Array.from({ length: 8 }, (_, index) => reply("p1", `2026-11-30T1${index}:00:00.000Z`, `n${index}`))
  const { replies, left } = repliesInRange(many, "p1", { since: 0, last: null })
  expect(replies.map((one) => one.text)).toEqual(["n3", "n4", "n5", "n6", "n7"])
  expect(left).toBe(3)
})

test("each reply and the whole answer are capped", () => {
  const long = Array.from({ length: 5 }, (_, index) => reply("p1", `2026-11-30T1${index}:00:00.000Z`, "x".repeat(MAX_ONE_REPLY * 2)))
  const text = repliesText(long, AGENT, "payments", { since: null, last: 5 })
  expect(text.length).toBeLessThan(MAX_REPLIES_TEXT + 100)
  expect(text).toContain("[cut:")
})

test("a long reply shows its first 600 characters and says how to read on; offset returns the rest, nothing lost", () => {
  const text = Array.from({ length: 1500 }, (_, index) => String.fromCharCode(97 + (index % 26))).join("")
  const one = [reply("p1", "2026-11-30T12:00:00.000Z", text)]
  const first = repliesText(one, AGENT, "payments", { since: null, last: null })
  expect(first).toContain(text.slice(0, REPLY_PREVIEW))
  expect(first).not.toContain(text.slice(0, REPLY_PREVIEW + 5))
  expect(first).toContain("[cut: 900 more characters; read_reply again with offset 600")
  const parsed = checkReplyRange({ offset: 600 })
  if (!parsed.ok) throw new Error("range")
  const second = repliesText(one, AGENT, "payments", parsed.range)
  expect(second).toContain("[from character 600 of 1500]")
  expect(second).toContain(text.slice(600, 1200))
  expect(second).toContain("offset 1200")
  const last = checkReplyRange({ offset: 1200 })
  if (!last.ok) throw new Error("range")
  expect(repliesText(one, AGENT, "payments", last.range)).toContain(text.slice(1200))
  const all = checkReplyRange({ full: true })
  if (!all.ok) throw new Error("range")
  expect(repliesText(one, AGENT, "payments", all.range)).toContain(text)
  expect(checkReplyRange({ offset: -1 }).ok).toBe(false)
  expect(checkReplyRange({ full: "yes" }).ok).toBe(false)
  expect(repliesText(one, AGENT, "payments", { since: null, last: null, offset: 5000 })).toContain("nothing past character 5000")
})

const DIGEST = "Digest:\nstatus: done\nPR: none\ntests: 3 passed\nchanged: src/a.ts\nopen question: none"

test("a reply with a digest block shows the block by default and counts it", () => {
  const traffic = createReplyTraffic()
  const messages = [reply("p1", "2026-11-30T12:00:00.000Z", `Long story.\n\n${DIGEST}`)]
  const text = repliesText(messages, AGENT, "payments", { since: null, last: null }, traffic)
  expect(text).toContain("status: done\nPR: none\ntests: 3 passed")
  expect(text).not.toContain("Long story")
  expect(traffic.counts()).toEqual({ digestReads: 1, refetches: 0, refetchRate: 0 })
})

test("full or offset on a digest reply gives the text and counts a re-fetch", () => {
  const traffic = createReplyTraffic()
  const messages = [reply("p1", "2026-11-30T12:00:00.000Z", `Long story.\n\n${DIGEST}`)]
  expect(repliesText(messages, AGENT, "payments", { since: null, last: null, full: true }, traffic)).toContain("Long story.")
  repliesText(messages, AGENT, "payments", { since: null, last: null }, traffic)
  repliesText(messages, AGENT, "payments", { since: null, last: null, offset: 3 }, traffic)
  expect(traffic.counts()).toEqual({ digestReads: 1, refetches: 2, refetchRate: 2 / 3 })
})

test("a reply without a block passes through unchanged and is not counted", () => {
  const traffic = createReplyTraffic()
  expect(repliesText(MESSAGES, AGENT, "payments", { since: null, last: null }, traffic)).toBe("athena in payments, reply at 2026-11-30T12:00:00.000Z:\n\nThird.")
  expect(traffic.counts()).toEqual({ digestReads: 0, refetches: 0, refetchRate: null })
})

test("a short reply is shown whole, with no cut note", () => {
  expect(repliesText(MESSAGES, AGENT, "payments", { since: null, last: null })).not.toContain("[cut")
})
