import { expect, test } from "vitest"
import { MAX_SENTENCE, spokenText, splitSentences } from "../../src/shared/spokenText.js"

test("spokenText drops code blocks and tables with a note", () => {
  expect(spokenText("Here it is:\n```ts\nconst x = 1\n```\nDone.")).toBe("Here it is: I put code in the chat. Done.")
  expect(spokenText("Results:\n| a | b |\n|---|---|\n| 1 | 2 |\nThat is all.")).toBe("Results: I put a table in the chat. That is all.")
})

test("spokenText keeps link text, reads bare links as 'a link', strips markup", () => {
  expect(spokenText("See [the PR](https://github.com/x/y/pull/1).")).toBe("See the PR.")
  expect(spokenText("Open https://example.com/a?b=1 now.")).toBe("Open a link now.")
  expect(spokenText("This is **bold**, *soft* and `code`.")).toBe("This is bold, soft and code.")
  expect(spokenText("# Title\n- one\n- two\n> quoted")).toBe("Title. one. two. quoted.")
})

test("spokenText shortens hashes and uuids", () => {
  expect(spokenText("Merged as 3d08a8f1c2.")).toBe("Merged as 3d08.")
  expect(spokenText("Job 123e4567-e89b-12d3-a456-426614174000 ended.")).toBe("Job 123e ended.")
  expect(spokenText("The word deadbeef stays.")).toBe("The word deadbeef stays.")
})

test("splitSentences splits at ends, not at abbreviations or decimals", () => {
  expect(splitSentences("Hi there. Use e.g. this one! Is 3.5 ok? Yes")).toEqual(["Hi there.", "Use e.g. this one!", "Is 3.5 ok?", "Yes"])
  expect(splitSentences("Ask Dr. Who. Then go.")).toEqual(["Ask Dr. Who.", "Then go."])
  expect(splitSentences("He said \"stop.\" Then left.")).toEqual(["He said \"stop.\"", "Then left."])
  expect(splitSentences("  ...  ")).toEqual([])
})

test("splitSentences cuts long sentences at a comma or a space", () => {
  const long = `${"word ".repeat(50)}, ${"more ".repeat(60)}end.`
  const parts = splitSentences(long)
  expect(parts.length).toBeGreaterThan(1)
  for (const part of parts) expect(part.length).toBeLessThanOrEqual(MAX_SENTENCE)
  expect(parts.join(" ").replace(/\s+/g, " ")).toBe(long.replace(/\s+/g, " ").trim())
})
