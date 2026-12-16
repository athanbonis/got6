import { expect, test } from "vitest"
import type { Note, NoteHandover } from "../../src/shared/types.js"
import { foldedReplyIds, handoverLineText, isGoodRestart, leadRestartText, readingTokens, tokensShort, visibleNotes } from "../../src/shared/handoverLine.js"

test("tokens round to k", () => {
  expect(tokensShort(101_600)).toBe("102k")
  expect(tokensShort(400)).toBe("1k")
  expect(tokensShort(null)).toBeNull()
  expect(tokensShort(0)).toBeNull()
})

test("the line says handed over or compacted, with the size when known", () => {
  expect(handoverLineText({ kind: "handover", tokens: 102_000 })).toBe("Handed over at 102k · notebook saved")
  expect(handoverLineText({ kind: "compact", tokens: 167_300 })).toBe("Compacted at 167k · notebook saved")
  expect(handoverLineText({ kind: "handover", tokens: null })).toBe("Handed over · notebook saved")
})

test("tokens come from percent and window size", () => {
  expect(readingTokens({ contextPercent: 51, contextSize: 200_000 })).toBe(102_000)
  expect(readingTokens({ contextPercent: null, contextSize: 200_000 })).toBeNull()
  expect(readingTokens(null)).toBeNull()
})

const note = (id: string, paneId: string, handover?: NoteHandover): Note => ({ kind: "note", id, workspaceId: "w1", paneId, agentName: "Ada", text: id, at: "2026-01-01T00:00:00Z", ...(handover === undefined ? {} : { handover }) })

test("the ask note folds into the handover line after it, not before a cancel; the reply id is folded", () => {
  const done = [note("old", "p1"), note("ask", "p1", { kind: "ask", tokens: 1 }), note("line", "p1", { kind: "handover", tokens: 1, foldIds: ["m0", "m1"] })]
  expect(visibleNotes(done).map((n) => n.id)).toEqual(["old", "line"])
  expect([...foldedReplyIds(done)]).toEqual(["m0", "m1"])
  const cancelled = [note("ask", "p1", { kind: "ask", tokens: 1 }), note("cancel", "p1")]
  expect(visibleNotes(cancelled).map((n) => n.id)).toEqual(["ask", "cancel"])
  const other = [note("ask", "p1", { kind: "ask", tokens: 1 }), note("line", "p2", { kind: "handover", tokens: 1 })]
  expect(visibleNotes(other)).toHaveLength(2)
})

test("the lead's restart has a line only when its notebook was not good; a cut one is good enough, and a note from before that was kept has none", () => {
  expect(leadRestartText({ kind: "handover" })).toBeNull()
  expect(isGoodRestart({ handover: { kind: "handover" } })).toBe(true)
  expect(leadRestartText({ kind: "handover", issue: "cut" })).toBeNull()
  expect(isGoodRestart({ handover: { kind: "handover", issue: "cut" } })).toBe(true)
  for (const issue of ["odd", "old", "none"] as const) {
    expect(leadRestartText({ kind: "handover", issue })).toContain("Lead restarted")
    expect(isGoodRestart({ handover: { kind: "handover", issue } })).toBe(false)
  }
  // Written by a newer version: still a line.
  expect(leadRestartText({ kind: "handover", issue: "later" as never })).toContain("went wrong")
  expect(isGoodRestart({})).toBe(false)
  expect(isGoodRestart({ handover: { kind: "compact" } })).toBe(false)
})
