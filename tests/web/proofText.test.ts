import { expect, test } from "vitest"
import { ciParts, filesText, proofParts } from "../../web/src/proofText.js"

test("files line", () => {
  expect(filesText({ count: 6, additions: 49, deletions: 43 })).toBe("6 files · +49/−43")
  expect(filesText({ count: 1, additions: 2, deletions: 0 })).toBe("1 file · +2/−0")
})

test("CI parts: green, red, running; zero parts left out", () => {
  expect(ciParts({ passed: 6, failed: 0, skipped: 5, running: 0 })).toEqual([{ text: "✓ CI 6 passed", tone: "ok" }, { text: "5 skipped", tone: "plain" }])
  expect(ciParts({ passed: 4, failed: 2, skipped: 0, running: 0 })).toEqual([{ text: "✗ CI 2 failed", tone: "bad" }, { text: "4 passed", tone: "plain" }])
  expect(ciParts({ passed: 4, failed: 0, skipped: 0, running: 1 })).toEqual([{ text: "CI 1 running", tone: "plain" }, { text: "4 passed", tone: "plain" }])
  expect(ciParts({ passed: 0, failed: 0, skipped: 0, running: 0 })).toEqual([])
})

test("nothing known, nothing shown", () => {
  expect(proofParts(null)).toEqual([])
  expect(proofParts({})).toEqual([])
  expect(proofParts({ files: { count: 3, additions: 1, deletions: 1 } }).map((part) => part.text)).toEqual(["3 files · +1/−1"])
})
