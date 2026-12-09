import { describe, expect, test } from "vitest"
import { isMessage } from "../../src/shared/guards.js"
import { MAX_PASTES_PER_MESSAGE, parsePastedRanges } from "../../src/shared/pastedText.js"

describe("parsePastedRanges", () => {
  test("absent is none", () => {
    expect(parsePastedRanges(undefined, 5)).toEqual([])
  })

  test("keeps ordered ranges inside the text", () => {
    expect(parsePastedRanges([{ start: 0, end: 2 }, { start: 2, end: 5 }], 5)).toEqual([{ start: 0, end: 2 }, { start: 2, end: 5 }])
  })

  test("refuses anything off", () => {
    expect(parsePastedRanges("x", 5)).toBeNull()
    expect(parsePastedRanges([{ start: 0, end: 6 }], 5)).toBeNull()
    expect(parsePastedRanges([{ start: 2, end: 2 }], 5)).toBeNull()
    expect(parsePastedRanges([{ start: -1, end: 2 }], 5)).toBeNull()
    expect(parsePastedRanges([{ start: 0.5, end: 2 }], 5)).toBeNull()
    expect(parsePastedRanges([{ start: 2, end: 4 }, { start: 0, end: 1 }], 5)).toBeNull()
    expect(parsePastedRanges([null], 5)).toBeNull()
    expect(parsePastedRanges(Array.from({ length: MAX_PASTES_PER_MESSAGE + 1 }, (_, i) => ({ start: i, end: i + 1 })), 100)).toBeNull()
  })

  test("a stored prompt with bad ranges is not a message", () => {
    const base = { id: "m1", workspaceId: "w1", paneId: "w1:p1", agentName: "Ada", agentType: "x", at: "2026-01-01T00:00:00Z", kind: "prompt", text: "abc", queued: false }
    expect(isMessage({ ...base, pastes: [{ start: 0, end: 3 }] })).toBe(true)
    expect(isMessage({ ...base, pastes: [{ start: 0, end: 4 }] })).toBe(false)
  })
})
