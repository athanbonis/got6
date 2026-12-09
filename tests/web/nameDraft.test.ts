import { expect, test } from "vitest"
import { draftAfterClose, draftAfterEscape, hasUnsavedName } from "../../web/src/nameDraft.js"

test("a draft is unsaved only when it differs from the saved name", () => {
  expect(hasUnsavedName(null, "Ada")).toBe(false)
  expect(hasUnsavedName("Ada", "Ada")).toBe(false)
  expect(hasUnsavedName("  Ada ", "Ada")).toBe(false)
  expect(hasUnsavedName("Ada L", "Ada")).toBe(true)
  expect(hasUnsavedName("", "Ada")).toBe(true)
})

test("closing the menu keeps a changed draft and drops an unchanged one", () => {
  expect(draftAfterClose(null, "Ada")).toBeNull()
  expect(draftAfterClose("Ada", "Ada")).toBeNull()
  expect(draftAfterClose("Ada Lovelace", "Ada")).toBe("Ada Lovelace")
  expect(draftAfterClose("", "Ada")).toBe("")
})

test("Esc cancels the edit, but not while a save is in flight", () => {
  expect(draftAfterEscape("Ada Lovelace", false)).toBeNull()
  expect(draftAfterEscape("Ada Lovelace", true)).toBe("Ada Lovelace")
})
