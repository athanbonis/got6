import { expect, test } from "vitest"
import { decidePreview, sharedWithText } from "../../src/server/repos/sharedClones.js"

test("a repo Got6 already has is shared: no clone card", () => {
  expect(decidePreview({ recordPath: "/g/acme/api", others: 2, target: "reuse", targetPath: "/g/acme/api" })).toEqual({ kind: "shared", path: "/g/acme/api", others: 2 })
})

test("a clone in the folder without a record is also ready in seconds", () => {
  expect(decidePreview({ recordPath: null, others: 0, target: "reuse", targetPath: "/g/acme/api" })).toEqual({ kind: "shared", path: "/g/acme/api", others: 0 })
})

test("first time, and another remote", () => {
  expect(decidePreview({ recordPath: null, others: 0, target: "clone", targetPath: "/g/acme/api" })).toEqual({ kind: "first_time" })
  expect(decidePreview({ recordPath: null, others: 0, target: "refuse", targetPath: "/g/acme/api" })).toEqual({ kind: "other_remote" })
})

test("plain words, singular and plural, no names", () => {
  expect(sharedWithText(0)).toBe("only this space")
  expect(sharedWithText(1)).toBe("shared with 1 other space")
  expect(sharedWithText(3)).toBe("shared with 3 other spaces")
})
