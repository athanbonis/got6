import { expect, test } from "vitest"
import { cardEntry, cleanField, decisionLine, DECISIONS_HEADER, handoverDecisionsText, MAX_LINE, parseEntries, recentDecisionsText } from "../../src/server/spaces/decisionLog.js"
import type { Decision } from "../../src/shared/leadDesk.js"

const AT = new Date(2026, 11, 1, 14, 5)
const entry = { at: AT, question: "Which DB?", answer: "Postgres", reason: "Team knows it", who: "owner", link: "card d1" }

test("a line has the date, question → answer, reason, who and link", () => {
  expect(decisionLine(entry)).toBe("- 2026-12-01 14:05 · Which DB? → Postgres · Team knows it · owner · card d1")
})

test("newlines become spaces, empty fields a dash, long fields are cut and the line stays under the cap", () => {
  expect(decisionLine({ ...entry, question: "Two\nlines\r\nhere", reason: "  " })).toBe("- 2026-12-01 14:05 · Two lines here → Postgres · - · owner · card d1")
  const long = decisionLine({ ...entry, question: "q".repeat(1000), answer: "a".repeat(1000), reason: "r".repeat(1000), who: "w".repeat(100), link: "l".repeat(100) })
  expect(long.length).toBeLessThanOrEqual(MAX_LINE)
  expect(long).not.toContain("\n")
  expect(cleanField("x".repeat(10), 5)).toBe("xxxx…")
})

test("entries are the dash lines, hand-written ones too; a readable date gives the time", () => {
  const text = `${DECISIONS_HEADER}${decisionLine(entry)}\n- owner note without a date\nnot an entry\n`
  const parsed = parseEntries(text)
  expect(parsed.map((one) => one.line)).toEqual([decisionLine(entry), "- owner note without a date"])
  expect(parsed[0]?.at).toBe(AT.getTime())
  expect(parsed[1]?.at).toBeNull()
})

const fileOf = (count: number, size = 10): string =>
  DECISIONS_HEADER + Array.from({ length: count }, (_, index) => decisionLine({ ...entry, at: new Date(2026, 11, 1, 10, index), question: `Q${index} ${"x".repeat(size)}` })).join("\n")

test("the first prompt gets the last 20 entries, capped, and where the full list is", () => {
  expect(recentDecisionsText(DECISIONS_HEADER, "D.md")).toBeNull()
  const text = recentDecisionsText(fileOf(30), "D.md") ?? ""
  expect(text).toContain("Q29 ")
  expect(text).toContain("Q10 ")
  expect(text).not.toContain("Q9 ")
  expect(text.endsWith("The full list is in D.md.")).toBe(true)
  const big = recentDecisionsText(fileOf(20, 90), "D.md") ?? ""
  expect(big.length).toBeLessThanOrEqual(4 * 1024 + 100)
  expect(big).toContain("Q19 ")
})

test("a handover gets the entries since the old session started, the minute included, capped; older ones by the file", () => {
  const since = new Date(2026, 11, 1, 10, 27, 30).getTime()
  const text = handoverDecisionsText(fileOf(30), "D.md", since) ?? ""
  expect(text).toContain("Q27 ")
  expect(text).toContain("Q29 ")
  expect(text).not.toContain("Q26 ")
  expect(text.endsWith("Older ones are in D.md.")).toBe(true)
  expect(handoverDecisionsText(fileOf(3), "D.md", new Date(2026, 11, 2).getTime())).toBeNull()
  const big = handoverDecisionsText(fileOf(60, 200), "D.md", 0) ?? ""
  expect(big.length).toBeLessThanOrEqual(8 * 1024 + 200)
  expect(big).toContain("Q59 ")
})

test("after a handover the first prompt lists only entries from before the old session, undated ones too", () => {
  const since = new Date(2026, 11, 1, 10, 27, 30).getTime()
  const text = recentDecisionsText(`${fileOf(30)}\n- owner note without a date`, "D.md", since) ?? ""
  expect(text.startsWith("Earlier decisions in this space (newest last):")).toBe(true)
  expect(text).toContain("Q26 ")
  expect(text).not.toContain("Q27 ")
  expect(text).toContain("- owner note without a date")
  expect(recentDecisionsText(fileOf(3), "D.md", new Date(2026, 11, 1, 9).getTime())).toBeNull()
})

const card = (over: Partial<Decision>): Decision => ({
  id: "d1",
  title: "Merge?",
  options: ["Merge", "Wait"],
  pick: 0,
  why: "Green.",
  assumed: [],
  priority: "today",
  about: { workspaceId: "w1", space: "alpha", paneId: null, agent: null, sessionId: null, pr: null },
  at: "2026-12-01T10:00:00.000Z",
  answer: { option: 0, at: "2026-12-01T10:05:00.000Z" },
  ...over,
})

test("an answered card is the owner's decision; the lead's why only when its pick was taken", () => {
  expect(cardEntry(card({}))).toEqual({ workspaceId: "w1", entry: { question: "Merge?", answer: "Merge", reason: "Green.", who: "owner", link: "card d1" } })
  expect(cardEntry(card({ answer: { option: 1, at: "x" } }))?.entry.reason).toBe("")
  expect(cardEntry(card({ raisedBy: { paneId: "w1:p1", name: "alpha" }, pick: null, why: "agent context" }))?.entry.reason).toBe("")
  expect(cardEntry(card({ raisedBy: { paneId: "w1:p1", name: "alpha" }, leadWhy: "lead says" }))?.entry.reason).toBe("lead says")
  expect(cardEntry(card({ answer: null }))).toBeNull()
  expect(cardEntry(card({ about: { workspaceId: null, space: null, paneId: null, agent: null, sessionId: null, pr: "#1" } }))).toBeNull()
})
