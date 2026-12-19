import { expect, test } from "vitest"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { ReplyUsage } from "../../src/shared/replyUsage.js"
import { CAP_STEP, capLines, decisionLook, deckItems, itemAbout, itemBlocking, proofChecks, type SpendCap } from "../../web/src/deckCards.js"
import { compactTokens, receiptRows, tagText } from "../../web/src/receiptText.js"

const about = { workspaceId: "w1", space: "payments", paneId: "p1", agent: "pr-slicer", sessionId: null, pr: null }
const card = (extra: Partial<Decision> = {}): Decision => ({ id: "d1", title: "Merge?", options: ["Merge #190", "Open"], pick: 0, why: "w", assumed: [], priority: "today", about, at: "2026-12-01T10:00:00Z", answer: null, ...extra })
const none = new Set<string>()

test("a card with a pick is a decision card; a PR with checks is a proof card", () => {
  expect(decisionLook(card())).toBe("decision")
  expect(decisionLook(card({ about: { ...about, pr: "#190" } }))).toBe("decision")
  expect(decisionLook(card({ about: { ...about, pr: "#190" }, chips: [{ text: "6 passed", tone: "ok", label: "CI" }] }))).toBe("proof")
  // Checks without a PR are not proof.
  expect(decisionLook(card({ chips: [{ text: "6 passed", tone: "ok" }] }))).toBe("decision")
})

test("no pick, no options or a failed answer keeps the plain card", () => {
  expect(decisionLook(card({ pick: null }))).toBe("plain")
  expect(decisionLook(card({ pick: 5 }))).toBe("plain")
  expect(decisionLook(card({ options: [], pick: null }))).toBe("plain")
  expect(decisionLook(card({ answer: { option: 0, at: "t" }, delivery: { state: "dropped", at: "t" } }))).toBe("plain")
})

test("proof checks read as label and text; only ok ones are ticked", () => {
  expect(proofChecks([{ text: "6 passed", tone: "ok", label: "CI" }, { text: "5 skipped", tone: "muted" }])).toEqual([
    { text: "CI 6 passed", ok: true },
    { text: "5 skipped", ok: false },
  ])
  expect(proofChecks(undefined)).toEqual([])
})

const cap: SpendCap = { id: "cap-1", paneId: "w1:p1", task: "2.11 build", capTokens: 150_000, space: "2.11", note: "Paused in slice 1 of 2." }

test("a cap card says what reached its cap, with Raise +100k, Allow once and Stop", () => {
  expect(CAP_STEP).toBe(100_000)
  expect(capLines(cap)).toEqual({ question: "2.11 build reached its 150k cap.", context: "Paused in slice 1 of 2.", more: "Raise +100k", once: "Allow once", stop: "Stop" })
})

test("caps come before asks and decisions, are blocking, and drop while leaving", () => {
  const input = { decisions: [card()], asks: [], leaving: none, hidden: none }
  const items = deckItems({ ...input, caps: [cap] })
  expect(items.map((item) => item.id)).toEqual(["cap-1", "d1"])
  expect(itemBlocking(items[0]!)).toBe(true)
  expect(itemAbout(items[0]!)).toEqual({ about: { workspaceId: null } })
  expect(deckItems({ ...input, caps: [cap], leaving: new Set(["cap-1"]) }).map((item) => item.id)).toEqual(["d1"])
  expect(deckItems(input).map((item) => item.id)).toEqual(["d1"])
})

test("token counts are compact", () => {
  expect([0, 850, 1200, 18_000, 18_400, 999_600, 1_200_000, 15_000_000].map(compactTokens)).toEqual(["0", "850", "1.2k", "18k", "18k", "1M", "1.2M", "15M"])
})

const usage: ReplyUsage = { input: 2840, output: 560, cacheRead: 11900, cacheWrite: 0, hitPercent: 81, costUsd: null }

test("the tag says spent only; no saved and no stray separator until one is measured", () => {
  expect(tagText(usage)).toBe("spent 3.4k tok")
  expect(tagText(usage, "Spent")).toBe("Spent 3.4k tok")
  expect(receiptRows(usage)).toEqual([
    { label: "In", value: "2,840 tok" },
    { label: "Out", value: "560 tok" },
    { label: "Cache read", value: "11,900 tok", note: "(81% hit)" },
    { label: "Spent", value: "3.4k tok", strong: true },
  ])
  const rows = receiptRows({ ...usage, hitPercent: null, costUsd: 0.1234 })
  expect(rows[2]).toEqual({ label: "Cache read", value: "11,900 tok" })
  expect(rows[3]?.note).toBe("$0.12")
})

test("a measured saved figure shows in the tag and the receipt", () => {
  const measured = { ...usage, saved: 1200 }
  expect(tagText(measured)).toBe("spent 3.4k tok · saved 1.2k tok")
  expect(tagText({ ...usage, saved: 0 })).toBe("spent 3.4k tok · saved 0 tok")
  expect(receiptRows(measured).at(-1)).toEqual({ label: "Saved", value: "1.2k tok" })
})
