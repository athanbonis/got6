import { expect, test } from "vitest"
import { isReplyUsage, spentTokens } from "../../src/shared/replyUsage.js"

const ok = { input: 1, output: 2, cacheRead: 3, cacheWrite: 0, hitPercent: null, costUsd: null }

test("spent is input plus output; cache reads are apart", () => {
  expect(spentTokens(ok)).toBe(3)
})

test("only a whole usage record passes", () => {
  expect(isReplyUsage(ok)).toBe(true)
  expect(isReplyUsage({ ...ok, hitPercent: 50, costUsd: 0.2 })).toBe(true)
  expect(isReplyUsage({ ...ok, input: -1 })).toBe(false)
  expect(isReplyUsage({ ...ok, costUsd: "1" })).toBe(false)
  expect(isReplyUsage({ ...ok, saved: 120 })).toBe(true)
  expect(isReplyUsage({ ...ok, saved: -1 })).toBe(false)
  expect(isReplyUsage({ ...ok, saved: null })).toBe(false)
  expect(isReplyUsage(null)).toBe(false)
})
