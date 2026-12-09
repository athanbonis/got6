import { expect, test } from "vitest"
import { cloningLine } from "../../web/src/connectedRepos.js"

test("the header shows a muted line only while a clone runs", () => {
  expect(cloningLine({})).toBeNull()
  expect(cloningLine({ cloning: ["acme/web", "acme/api"] })).toBe("Cloning acme/web, acme/api…")
})
