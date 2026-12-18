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

test("the state the server sends has no live update", () => {
  const src = (file: string) => readFileSync(new URL(`../../src/${file}`, import.meta.url), "utf8")
  expect(src("shared/types.ts")).not.toMatch(/liveUpdate/)
  expect(src("server/http/stateRoutes.ts")).not.toMatch(/liveUpdate/)
  expect(src("server/http/app.ts")).not.toMatch(/liveUpdate|leadUpdates/)
})
