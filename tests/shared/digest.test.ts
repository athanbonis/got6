import { expect, test } from "vitest"
import { DIGEST_HEADER, digestText, parseDigest } from "../../src/shared/digest.js"

const block = ["status: done", "PR: https://example.test/org/repo/pull/7", "tests: 12 passed", "changed: src/a.ts, src/b.ts", "open question: none"]
const message = (body: string[] = block) => ["Finished the cart fix.", "", DIGEST_HEADER, ...body].join("\n")

test("a block at the end is parsed", () => {
  expect(parseDigest(message())).toEqual({ status: "done", pr: "https://example.test/org/repo/pull/7", tests: "12 passed", changed: "src/a.ts, src/b.ts", openQuestion: "none" })
})

test("keys are case-insensitive and trailing blank lines are fine", () => {
  const text = `${message(block.map((line) => line.toUpperCase()))}\n\n`
  expect(parseDigest(text)?.status).toBe("done")
})

test("no block, a missing key or a block not at the end is no digest", () => {
  expect(parseDigest("Finished.")).toBeNull()
  expect(parseDigest(message(block.slice(0, 4)))).toBeNull()
  expect(parseDigest(`${message()}\nOne more thing.`)).toBeNull()
  expect(parseDigest(message(["status: sleeping", ...block.slice(1)]))).toBeNull()
})

test("digestText gives the block alone; text without one gives null", () => {
  expect(digestText(message())).toBe(block.join("\n"))
  expect(digestText("Plain reply.")).toBeNull()
})
