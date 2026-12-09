import { expect, test } from "vitest"
import { applyEdit } from "../../web/src/composeFormat.js"
import { insertTranscript } from "../../web/src/voiceInsert.js"

function put(value: string, start: number, end: number, said: string, max?: number): string | null {
  const edit = insertTranscript(value, { start, end }, said, max)
  return edit === null ? null : applyEdit(value, edit)
}

test("inserts at the cursor and keeps the text around it", () => {
  expect(put("fix  now", 4, 4, "the test")).toBe("fix the test now")
  expect(put("", 0, 0, "hello")).toBe("hello")
})

test("adds a space only where words would touch", () => {
  expect(put("fix", 3, 3, "this")).toBe("fix this")
  expect(put("fix ", 4, 4, "this")).toBe("fix this")
  expect(put("fix\n", 4, 4, "this")).toBe("fix\nthis")
  expect(put("now", 0, 0, "fix")).toBe("fix now")
})

test("a selection is kept; the transcript goes after it", () => {
  expect(put("hello world", 0, 5, "big")).toBe("hello big world")
})

test("the caret ends after the inserted text", () => {
  const edit = insertTranscript("ab", { start: 1, end: 1 }, "x", undefined)
  expect(edit).not.toBeNull()
  if (edit === null) return
  expect(edit.selectionStart).toBe(edit.selectionEnd)
  expect(applyEdit("ab", edit).slice(0, edit.selectionStart)).toBe("a x")
})

test("trims the transcript; empty adds nothing", () => {
  expect(put("a", 1, 1, "  b \n")).toBe("a b")
  expect(insertTranscript("a", { start: 1, end: 1 }, "   ", undefined)).toBeNull()
})

test("a cursor outside the text is clamped", () => {
  expect(put("ab", 99, 99, "c")).toBe("ab c")
})

test("returns null when it would not fit", () => {
  expect(put("abc", 3, 3, "def", 5)).toBeNull()
  expect(put("abc", 3, 3, "de", 6)).toBe("abc de")
})
