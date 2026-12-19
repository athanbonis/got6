import { expect, test } from "vitest"
import type { ActivityEntry } from "../../src/shared/activity.js"
import { replyUsage } from "../../src/server/usage/replyUsage.js"

const usage = (inputTokens: number | null, outputTokens: number | null, cacheReadTokens?: number | null, cacheWriteTokens?: number | null, costUsd: number | null = null): ActivityEntry => ({
  at: "2026-12-19T10:00:00.000Z",
  step: { kind: "usage", ok: true, costUsd, inputTokens, outputTokens, durationMs: null, ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }), ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }) },
})
const tool: ActivityEntry = { at: "2026-12-19T10:00:00.000Z", step: { kind: "tool", toolUseId: null, name: "Read", category: "read", input: "x", helper: null } }

test("usage steps of a turn add up, with the cache hit rate", () => {
  const out = replyUsage([tool, usage(100, 50, 600, 250), usage(100, 50, 400, 0)])
  expect(out).toEqual({ input: 200, output: 100, cacheRead: 1000, cacheWrite: 250, hitPercent: 68, costUsd: null })
})

test("no usage step, or only empty ones, is null", () => {
  expect(replyUsage([])).toBeNull()
  expect(replyUsage([tool])).toBeNull()
  expect(replyUsage([usage(null, null)])).toBeNull()
})

test("an engine without cache figures gets no hit rate; reported cost adds up", () => {
  expect(replyUsage([usage(10, 5, undefined, undefined, 0.25), usage(1, 1, undefined, undefined, 0.5)])).toEqual({ input: 11, output: 6, cacheRead: 0, cacheWrite: 0, hitPercent: null, costUsd: 0.75 })
})
