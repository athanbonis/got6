import { expect, test } from "vitest"
import { decide, fixPrompt, minutesText, NO_VIEW, viewOf } from "../../src/shared/visualHold.js"
import { htmlPathsIn } from "../../src/shared/visualPaths.js"
import type { CheckOutcome, Issue, Metrics } from "../../src/shared/visualRules.js"

const metrics: Metrics = { words: 138, readMinutes: 0.6, screens: 1, wordsPerScreen: 138, maxListItems: 0, maxSiblingCards: 0, domDepth: 3, listNesting: 0, distinctColours: 2, distinctHues: 0, headings: 1, avgSentenceWords: 8, maxSentenceWords: 12, longestBlockWords: 20 }
const err = (n: number): Issue[] => Array.from({ length: n }, (_, i) => ({ sev: "error", code: "contrast", msg: `bad ${i}`, at: "p" }))
const outcome = (errors: Issue[], warnings: Issue[] = []): CheckOutcome => ({ state: "checked", errors, warnings, metrics })

test("errors hold the link; warnings never do", () => {
  expect(decide(outcome(err(3)), { mtime: 5, now: 9 })).toMatchObject({ held: true, errors: 3, mtime: 5, fixing: false })
  const warned = decide(outcome([], [{ sev: "warn", code: "spacing", msg: "x" }]), { mtime: 5, now: 9 })
  expect(warned).toMatchObject({ held: false, errors: 0, warnings: 1 })
})

test("a result that was not checked decides nothing", () => {
  expect(decide({ state: "not_checked", reason: "no browser found" }, { mtime: 1, now: 1 })).toBeNull()
})

test("the held entry lists at most five issues", () => {
  const entry = decide(outcome(err(8)), { mtime: 1, now: 1 })
  expect(entry?.issues).toHaveLength(5)
  expect(entry?.errors).toBe(8)
})

test("the view says fixing only while held", () => {
  const held = decide(outcome(err(2)), { mtime: 1, now: 1 })
  if (held === null) throw new Error("none")
  expect(viewOf({ ...held, fixing: true })).toMatchObject({ status: "held", fixing: true, errors: 2 })
  expect(viewOf({ ...held, held: false, errors: 0, fixing: true })).toMatchObject({ status: "passed", fixing: false })
  expect(viewOf(null)).toEqual(NO_VIEW)
})

test("the fix request is short, names the file and says it is the only one", () => {
  const entry = decide(outcome(err(7)), { mtime: 1, now: 1 })
  if (entry === null) throw new Error("none")
  const text = fixPrompt("/w/report.html", entry)
  expect(text).toContain("/w/report.html")
  expect(text).toContain("7 problems")
  expect(text).toContain("(+2 more)")
  expect(text).toContain("only fix request")
  expect(text.split("\n").length).toBeLessThanOrEqual(9)
})

test("reading time text", () => {
  expect(minutesText(0.6)).toBe("0.6 min read")
  expect(minutesText(0)).toBe("<0.1 min read")
})

test("html paths in a reply", () => {
  expect(htmlPathsIn("Done: /home/a/w/report.html and [plan](/home/a/w/plan/index.htm).")).toEqual(["/home/a/w/report.html", "/home/a/w/plan/index.htm"])
  expect(htmlPathsIn("see C:\\work\\a\\page.html now")).toEqual(["C:\\work\\a\\page.html"])
  expect(htmlPathsIn("https://example.com/a/b.html and relative/a.html")).toEqual([])
  expect(htmlPathsIn("/a/x.html /a/y.html /a/z.html /a/w.html")).toHaveLength(3)
  expect(htmlPathsIn("/home/a/notes.txt")).toEqual([])
})
