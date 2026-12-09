import { expect, test } from "vitest"
import { boundedText, isActivityPage } from "../../src/shared/activity.js"

test("text past the bound is cut and says how much", () => {
  expect(boundedText("abcdef", 4)).toBe("abcd\n[cut: 2 characters]")
  expect(boundedText("abcd", 4)).toBe("abcd")
})

test("a page is checked step by step", () => {
  const at = "2026-11-27T10:00:00.000Z"
  expect(isActivityPage({ entries: [{ at, step: { kind: "error", text: "x" } }], next: null })).toBe(true)
  expect(isActivityPage({ entries: [{ at, step: { kind: "tool", toolUseId: null, name: "Bash", category: "command", input: "", helper: null } }], next: 1 })).toBe(true)
  expect(isActivityPage({ entries: [{ at, step: { kind: "tool", toolUseId: null, name: "Bash", category: "shell", input: "", helper: null } }], next: null })).toBe(false)
  expect(isActivityPage({ entries: [{ at, step: { kind: "nope" } }], next: null })).toBe(false)
  expect(isActivityPage({ entries: [], next: 0 })).toBe(false)
  expect(isActivityPage({ entries: [], next: 1.5 })).toBe(false)
  expect(isActivityPage(null)).toBe(false)
})
