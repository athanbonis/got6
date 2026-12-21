import { expect, test } from "vitest"
import { addTurnWrites, MAX_TURN_WRITES } from "../../src/shared/turnWrites.js"

test("keeps .md, .html and .htm files once each, in order; other files are left out", () => {
  expect(addTurnWrites(["/w/plan.md"], ["/w/a.ts", "/w/plan.md", "/w/page.HTML", "/w/old.htm", "", "/w/notes.md.bak"])).toEqual(["/w/plan.md", "/w/page.HTML", "/w/old.htm"])
})

test("stops at the cap", () => {
  const many = Array.from({ length: MAX_TURN_WRITES + 5 }, (_, n) => `/w/${n}.md`)
  expect(addTurnWrites([], many)).toHaveLength(MAX_TURN_WRITES)
})
