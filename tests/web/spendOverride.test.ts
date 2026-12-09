import { expect, test } from "vitest"
import { checkSpendOverride } from "../../src/shared/spendOverride.js"
import { parseSpendDraft, spendDraftOf, spendPlaceholder } from "../../web/src/spendOverrideField.js"

test("the stored override is a positive whole number or null", () => {
  expect(checkSpendOverride(500_000)).toBe(500_000)
  expect(checkSpendOverride(null)).toBeNull()
  for (const bad of [0, -1, 1.5, Number.NaN, "5", undefined, 2_000_000_000]) expect(checkSpendOverride(bad)).toBeUndefined()
})

test("the field reads thousands; empty means the global value", () => {
  expect(parseSpendDraft("")).toEqual({ ok: true, tokens: null })
  expect(parseSpendDraft("  ")).toEqual({ ok: true, tokens: null })
  expect(parseSpendDraft("750")).toEqual({ ok: true, tokens: 750_000 })
  expect(parseSpendDraft("0.5")).toEqual({ ok: true, tokens: 500 })
  for (const bad of ["0", "-3", "abc", "1e400", "5x"]) expect(parseSpendDraft(bad)).toEqual({ ok: false })
})

test("the field shows the saved value and the global one as placeholder", () => {
  expect(spendDraftOf(750_000)).toBe("750")
  expect(spendDraftOf(null)).toBe("")
  expect(spendPlaceholder(5_000_000)).toBe("Uses global: 5,000k tokens")
})
