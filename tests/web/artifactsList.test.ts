import { expect, test } from "vitest"
import { artifactsHeading, designPagesFrom } from "../../web/src/artifactsList.js"

test("the server's list is read; malformed items are dropped and a wrong shape is null", () => {
  expect(designPagesFrom({ pages: [{ name: "a.html", path: "C:/s/a.html", at: 5 }, { name: 3 }, null, { name: "b.html", path: "C:/s/b.html", at: "x" }] })).toEqual([{ name: "a.html", path: "C:/s/a.html", at: 5 }])
  expect(designPagesFrom({ pages: [] })).toEqual([])
  expect(designPagesFrom({})).toBeNull()
  expect(designPagesFrom(null)).toBeNull()
})

test("the heading says what was found", () => {
  const page = { name: "a.html", path: "p", at: 1 }
  expect(artifactsHeading({ kind: "loading" })).toMatch(/Looking/)
  expect(artifactsHeading({ kind: "failed" })).toMatch(/Could not/)
  expect(artifactsHeading({ kind: "ready", pages: [] })).toBe("No design pages in this project yet.")
  expect(artifactsHeading({ kind: "ready", pages: [page] })).toBe("Design pages in this project (1):")
  expect(artifactsHeading({ kind: "ready", pages: [page, page, page] })).toBe("Design pages in this project (3 newest):")
})
