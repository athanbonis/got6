import { readFileSync } from "node:fs"
import { expect, test } from "vitest"

const read = (file: string) => readFileSync(new URL(`../../web/src/${file}`, import.meta.url), "utf8")

test("the chat never renders the lead's live update; the working line and replies stay", () => {
  const channel = read("Channel.tsx")
  expect(channel).not.toMatch(/live-update|LiveUpdate|liveUpdate/)
  expect(read("derive.ts")).not.toMatch(/liveUpdate/)
  expect(channel).toContain("<WorkingLine")
  expect(channel).toContain("renderRow")
})
