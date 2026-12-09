import { expect, test } from "vitest"
import type { UpdateView } from "../../src/shared/update.js"
import { CHECK_FAILED_TEXT, checkResultText } from "../../web/src/updateCheckText.js"

const view: UpdateView = { buildId: "b", channel: "stable", available: false, current: "v0.1.0", next: null, mode: "app", phase: "idle", held: 0, error: null }

test("up to date shows the running version", () => {
  expect(checkResultText(view)).toBe("You're up to date (v0.1.0).")
  expect(checkResultText({ ...view, current: null })).toBe("You're up to date.")
  // latest: current is a short commit; the release version wins.
  expect(checkResultText({ ...view, channel: "latest", current: "abc1234", version: "v0.1.0" })).toBe("You're up to date (v0.1.0).")
})

test("a found update names the version", () => {
  expect(checkResultText({ ...view, available: true, next: "v0.2.0" })).toBe("New version v0.2.0 found.")
})

test("a failed check gives a short error", () => {
  expect(checkResultText(false)).toBe(CHECK_FAILED_TEXT)
})
