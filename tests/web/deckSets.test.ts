import { expect, test, vi } from "vitest"
import type { SetView } from "../../src/shared/cardSets.js"
import type { Decision } from "../../src/shared/leadDesk.js"
import { deckItems, itemBlocking } from "../../web/src/deckCards.js"
import { nextOpen, progressText, prunePicks, readPlaces, sendNowText, setProgress, startPlace, stepSet, SUMMARY, summaryRows, textAction, afterPause, withBase, writePlace } from "../../web/src/deckSets.js"

const about = { workspaceId: "w1", space: "api", paneId: null, agent: null, sessionId: null, pr: null }
const card = (id: string, extra: Partial<Decision> = {}): Decision => ({ id, setId: "s1", title: `Question ${id}?`, options: ["Yes", "No"], pick: 0, why: "w", assumed: [], priority: "today", about, at: "2026-12-01T10:00:00.000Z", answer: null, ...extra })
const set = (cards: Decision[]): SetView => ({ id: "s1", title: "Release", at: "2026-12-01T10:00:00.000Z", about, cardIds: cards.map((one) => one.id), recipients: [], cards })

const three = set([card("a"), card("b", { draft: { option: 1, at: "t" } }), card("c")])

test("progress counts drafts, here or saved, among the open questions", () => {
  expect(progressText(setProgress(three))).toBe("1 of 3")
  expect(progressText(setProgress(three, { a: { option: 0 } }))).toBe("2 of 3")
})

test("answering moves to the next question without an answer, then to the summary", () => {
  expect(nextOpen(three, {}, "a")).toBe("c")
  expect(nextOpen(three, { a: { option: 0 } }, "c")).toBe(SUMMARY)
  expect(nextOpen(three, { c: { option: 0 } }, "b")).toBe("a")
})

test("Back and Next step through the questions, and the summary comes last", () => {
  expect(stepSet(three, "a", -1)).toBeNull()
  expect(stepSet(three, "a", 1)).toBe("b")
  expect(stepSet(three, "c", 1)).toBe(SUMMARY)
  expect(stepSet(three, SUMMARY, -1)).toBe("c")
  expect(stepSet(three, SUMMARY, 1)).toBeNull()
})

test("the set opens where the owner was, else at the first open question, else the summary", () => {
  expect(startPlace(three, {}, "b")).toBe("b")
  expect(startPlace(three, {}, "gone")).toBe("a")
  expect(startPlace(three, {}, null)).toBe("a")
  expect(startPlace(three, { a: { option: 0 }, c: { option: 1 } }, null)).toBe(SUMMARY)
  expect(startPlace(three, {}, SUMMARY)).toBe(SUMMARY)
})

test("the summary lists every question with its answer, typed text as typed", () => {
  const rows = summaryRows(three, { c: { option: null, text: "Next week" } })
  expect(rows).toEqual([
    { id: "a", number: 1, question: "Question a?", answer: null },
    { id: "b", number: 2, question: "Question b?", answer: "No" },
    { id: "c", number: 3, question: "Question c?", answer: "Next week" },
  ])
  expect(sendNowText(1)).toContain("1 question has no answer")
  expect(sendNowText(3)).toContain("3 questions have no answer")
})

test("the place is kept by set id", () => {
  const store = new Map<string, string>()
  const kept = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) }
  writePlace(kept, "s1", "b")
  writePlace(kept, "s2", SUMMARY)
  expect(readPlaces(kept)).toEqual({ s1: "b", s2: SUMMARY })
  expect(readPlaces(null)).toEqual({})
  expect(readPlaces({ getItem: () => "nonsense", setItem: () => undefined })).toEqual({})
})

test("a set is one deck item, placed among the decisions by its most urgent question", () => {
  const urgent = set([card("a", { priority: "blocking" }), card("b")])
  const items = deckItems({ decisions: [card("x", { setId: undefined })], asks: [], sets: [urgent], leaving: new Set(), hidden: new Set() })
  expect(items.map((item) => `${item.kind}:${item.id}`)).toEqual(["set:s1", "decision:x"])
  const first = items[0]
  expect(first !== undefined && itemBlocking(first)).toBe(true)
  expect(deckItems({ decisions: [], asks: [], sets: [urgent], leaving: new Set(["s1"]), hidden: new Set() })).toEqual([])
})

test("prunePicks drops a pick once the server's draft has it, so another device's change shows", () => {
  const server = set([card("a", { draft: { option: 1, at: "t" } }), card("b", { draft: { option: null, text: "later", at: "t" } }), card("c")])
  const mine = { a: { option: 1 }, b: { option: null, text: "later" }, c: { option: 0 } }
  // a and b are saved on the server; c is still ahead of it.
  expect(prunePicks(server, mine)).toEqual({ c: { option: 0 } })
  expect(prunePicks(three, { a: { option: 0 } })).toEqual({ a: { option: 0 } })
  // Once pruned, the other device's change to a shows: nothing local shadows the server.
  const changed = set([card("a", { draft: { option: 0, at: "t2" } }), card("b", { draft: { option: 0, at: "t" } }), card("c", { draft: { option: 1, at: "t" } })])
  expect(summaryRows(changed, prunePicks(server, { a: { option: 1 } })).map((row) => row.answer)).toEqual(["Yes", "Yes", "No"])
})

test("the place to start and the next open question come from the server's drafts", () => {
  const started = set([card("a", { draft: { option: 0, at: "t" } }), card("b"), card("c")])
  expect(startPlace(started, {}, null)).toBe("b")
  expect(nextOpen(started, {}, "a")).toBe("b")
  const finished = set([card("a", { draft: { option: 0, at: "t" } }), card("b", { draft: { option: 1, at: "t" } }), card("c", { draft: { option: 0, at: "t" } })])
  expect(startPlace(finished, {}, null)).toBe(SUMMARY)
})

test("typed text is saved once and trimmed; an emptied typed answer is cleared; an option is never cleared", () => {
  expect(textAction(null, "  ")).toBeNull()
  expect(textAction(null, " B please ")).toEqual({ kind: "save", text: "B please" })
  expect(textAction({ option: null, text: "B please" }, "B please ")).toBeNull()
  expect(textAction({ option: 0 }, "B please")).toEqual({ kind: "save", text: "B please" })
  expect(textAction({ option: null, text: "B please" }, "   ")).toEqual({ kind: "clear" })
  expect(textAction({ option: 1 }, "")).toBeNull()
})

test("the save waits for a pause in typing: typing again starts over, and a cancel stops it", () => {
  vi.useFakeTimers()
  try {
    const saved = vi.fn()
    let cancel = afterPause(saved)
    vi.advanceTimersByTime(699)
    expect(saved).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(saved).toHaveBeenCalledTimes(1)
    // Typing again at 500 ms cancels the first and restarts the wait.
    cancel = afterPause(saved)
    vi.advanceTimersByTime(500)
    cancel()
    cancel = afterPause(saved)
    vi.advanceTimersByTime(699)
    expect(saved).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(saved).toHaveBeenCalledTimes(2)
    afterPause(saved)()
    vi.advanceTimersByTime(5000)
    expect(saved).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})

test("a local pick made over an older draft is dropped when another device has answered since", () => {
  const before = card("a", { draft: { option: 0, at: "t1" } })
  const mine = { a: withBase({ option: null, text: "typed here" }, before) }
  expect(mine.a.base).toBe("t1")
  // Our save is still on its way: the draft is as it was.
  expect(prunePicks(set([before]), mine)).toBe(mine)
  // Another device picked meanwhile: its answer wins.
  expect(prunePicks(set([card("a", { draft: { option: 1, at: "t2" } })]), mine)).toEqual({})
  // Our own save landed: matches, so dropped too.
  expect(prunePicks(set([card("a", { draft: { option: null, text: "typed here", at: "t3" } })]), mine)).toEqual({})
  // No draft before: base null, still ahead of the server.
  const none = { a: withBase({ option: 0 }, card("a")) }
  expect(prunePicks(set([card("a")]), none)).toBe(none)
})
