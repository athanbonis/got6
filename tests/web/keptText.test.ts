import { expect, test } from "vitest"
import { cardBox, keepBox, keptText, unsentTexts } from "../../web/src/keptText.js"

test("a box keeps its text and drops it once empty", () => {
  const kept = keptText()
  keepBox(kept, "phone-lead", "draft")
  expect(kept.boxes.get("phone-lead")).toBe("draft")
  keepBox(kept, "phone-lead", "")
  expect(kept.boxes.has("phone-lead")).toBe(false)
})

test("whitespace is kept as typed", () => {
  const kept = keptText()
  keepBox(kept, cardBox("d1"), "  ")
  expect(kept.boxes.get("card:d1")).toBe("  ")
})

test("unsent text lists each text once and leaves blank boxes out", () => {
  const kept = keptText()
  kept.drafts.set("space-1", "fix the build")
  kept.drafts.set("space-2", "   ")
  keepBox(kept, "lead-ask", "fix the build")
  keepBox(kept, cardBox("d1"), "use option B")
  expect(unsentTexts([kept.drafts, kept.boxes])).toEqual(["fix the build", "use option B"])
  expect(unsentTexts([kept.drafts])).toEqual(["fix the build"])
})

