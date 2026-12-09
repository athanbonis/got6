import { expect, test } from "vitest"
import { findPrUrls } from "../../src/shared/prLinks.js"

test("finds PR URLs once each, in canonical form", () => {
  const text = "Needs me: https://github.com/acme/widgets/pull/12/files and (https://GitHub.com/acme/widgets/pull/12). Also https://git.example.org/team/app/pull/7."
  expect(findPrUrls(text)).toEqual(["https://github.com/acme/widgets/pull/12", "https://git.example.org/team/app/pull/7"])
  expect(findPrUrls("issue https://github.com/acme/widgets/issues/3")).toEqual([])
})
