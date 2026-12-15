import { expect, test } from "vitest"
import { endsWithQuestion } from "../../src/shared/reply.js"

test("endsWithQuestion: last non-empty line ends with ?", () => {
  expect(endsWithQuestion("Done.\nShould I delete it?")).toBe(true)
  expect(endsWithQuestion('Should I ask "keep it?"')).toBe(true)
  expect(endsWithQuestion("**Keep it or delete it?**")).toBe(true)
  expect(endsWithQuestion("_Keep it?_)")).toBe(true)
  expect(endsWithQuestion("Keep it?\n\n  \n")).toBe(true)
})

test("endsWithQuestion: a question in the middle does not count", () => {
  expect(endsWithQuestion("Should I keep it? I deleted it anyway.")).toBe(false)
  expect(endsWithQuestion("Keep it?\nI deleted it.")).toBe(false)
  expect(endsWithQuestion("All done.")).toBe(false)
  expect(endsWithQuestion("")).toBe(false)
})

test("questionCount: none, one, several", async () => {
  const { questionCount } = await import("../../src/shared/reply.js")
  expect(questionCount("All done.")).toBe(0)
  expect(questionCount("Merge it?")).toBe(1)
  expect(questionCount("Merge it?\nOr wait for CI?")).toBe(2)
  expect(questionCount("Keep **A or B?** And then C?")).toBe(2)
  expect(questionCount("See https://x.dev/a?b=1 and `a ? b : c`.\n```\nx?\n```\nGo?")).toBe(1)
})
