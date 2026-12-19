import { expect, test } from "vitest"
import { fileHash, lineHash } from "../../src/server/spaces/decisionRows.js"

test("hashes ignore trailing spaces on a line", () => {
  expect(lineHash("- x  ")).toBe(lineHash("- x"))
})

test("a file hash changes when the text does", () => {
  expect(fileHash("a\n")).not.toBe(fileHash("b\n"))
})
