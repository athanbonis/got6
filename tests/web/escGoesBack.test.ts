import { expect, test } from "vitest"
import { escGoesBack } from "../../web/src/escGoesBack.js"

const key = (over: Partial<Parameters<typeof escGoesBack>[0]> = {}) => ({ key: "Escape", defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...over })

test("Esc goes back from the page, not from a field or when already handled", () => {
  expect(escGoesBack(key(), { tagName: "DIV" })).toBe(true)
  expect(escGoesBack(key(), null)).toBe(true)
  expect(escGoesBack(key(), { tagName: "TEXTAREA" })).toBe(false)
  expect(escGoesBack(key(), { tagName: "input" })).toBe(false)
  expect(escGoesBack(key(), { tagName: "DIV", isContentEditable: true })).toBe(false)
  expect(escGoesBack(key({ defaultPrevented: true }), null)).toBe(false)
  expect(escGoesBack(key({ ctrlKey: true }), null)).toBe(false)
  expect(escGoesBack(key({ key: "Enter" }), null)).toBe(false)
})
