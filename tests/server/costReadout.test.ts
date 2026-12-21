import { expect, test } from "vitest"
import { cachedMergeCheck, costReadout, countMergedPrs, detailRecordsOf, type DetailRecord } from "../../src/server/usage/costReadout.js"
import { dollars, estimateUsd, priceOf } from "../../src/shared/prices.js"

const NOW = new Date(2026, 11, 8, 15, 0, 0).getTime()
const at = (day: number, hour = 10): number => new Date(2026, 11, day, hour, 0, 0).getTime()
const rec = (paneId: string, when: number, input: number, output: number, cacheRead = 0, cacheWrite = 0): DetailRecord => ({ paneId, at: when, input, output, cacheRead, cacheWrite })

test("prices: ids and labels of a known model match; unknown or versionless ones do not", () => {
  expect(priceOf("claude-opus-5-5")).toMatchObject({ input: 4, output: 20, cacheRead: 0.2 })
  expect(priceOf("Opus 5.5")).toEqual(priceOf("claude-opus-5-5[1m]"))
  expect(priceOf("claude-sonnet-5-5")).toMatchObject({ input: 2, output: 10 })
  expect(priceOf("claude-opus-5-6")).toMatchObject({ input: 4, write5m: 5, write1h: 8, cacheRead: 0.2, output: 20 })
  expect(priceOf("claude-sonnet-5-6[1m]")).toMatchObject({ input: 2, write5m: 2.5, write1h: 4, cacheRead: 0.1, output: 10 })
  expect(priceOf("claude-sonnet-5")).toMatchObject({ cacheRead: 0.2 })
  expect(priceOf("claude-haiku-4-5-20251001")).toMatchObject({ input: 1 })
  expect(priceOf("opus")).toBeNull()
  expect(priceOf("gpt-5")).toBeNull()
  expect(priceOf(null)).toBeNull()
})

test("estimate: per million tokens, cache write by lifetime", () => {
  const price = priceOf("claude-opus-5-5")!
  const tokens = { input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000, cacheWrite: 1_000_000 }
  expect(estimateUsd(price, tokens, "5m")).toBeCloseTo(4 + 20 + 0.2 + 5)
  expect(estimateUsd(price, tokens, "1h")).toBeCloseTo(4 + 20 + 0.2 + 8)
})

test("dollars: two places, four for under a cent", () => {
  expect(dollars(0.4321)).toBe("$0.43")
  expect(dollars(0.00421)).toBe("$0.0042")
  expect(dollars(0)).toBe("$0.00")
  expect(dollars(12.4)).toBe("$12.40")
})

test("detail records read all four token kinds; old records without cache count 0", () => {
  const when = "2026-12-08T10:00:00.000Z"
  const lines = [
    JSON.stringify({ t: "step", turn: "t", at: when, step: { kind: "usage", ok: true, costUsd: 1, inputTokens: 10, outputTokens: 5, durationMs: 1, cacheReadTokens: 400, cacheWriteTokens: 30 } }),
    JSON.stringify({ t: "step", turn: "t", at: when, step: { kind: "usage", ok: true, costUsd: null, inputTokens: 1, outputTokens: 2, durationMs: null } }),
    JSON.stringify({ t: "step", turn: "t", at: when, step: { kind: "error", text: "x" } }),
  ]
  expect(detailRecordsOf("a", lines)).toEqual([
    { paneId: "a", at: Date.parse(when), input: 10, output: 5, cacheRead: 400, cacheWrite: 30 },
    { paneId: "a", at: Date.parse(when), input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
  ])
})

test("the lead's last turn, today's and the week's dollars; unpriced agents make it partial", () => {
  const models: Record<string, string | null> = { lead: "claude-opus-5-5", a: "claude-sonnet-5-5", gone: null }
  const out = costReadout({
    records: [rec("lead", at(8, 9), 100, 100, 1_000_000), rec("lead", at(8, 12), 1000, 2000, 500_000, 10_000), rec("a", at(8, 11), 1000, 1000), rec("gone", at(8, 11), 5, 5), rec("lead", at(3, 10), 1, 1)],
    leadPaneId: "lead",
    modelOf: (paneId) => models[paneId] ?? null,
    cacheTtl: "1h",
    mergedPrs: null,
    now: NOW,
  })
  expect(out.label).toBe("estimate")
  expect(out.leadTurn).toMatchObject({ at: at(8, 12), fresh: 3000, cacheRead: 500_000, cacheWrite: 10_000 })
  // 1000*4 + 2000*20 + 500000*0.2 + 10000*8 = 4000 + 40000 + 100000 + 80000 = 224000 per million
  expect(out.leadTurn?.usd).toBeCloseTo(0.224)
  expect(out.today.partial).toBe(true)
  expect(out.today.usd).toBeGreaterThan(0.224)
  expect(out.week.usd).toBeGreaterThan(out.today.usd ?? 0)
  expect(out.perMergedPr).toBeNull()
})

test("no lead, no records, or an unpriced lead: no turn dollars, never a made-up number", () => {
  const base = { records: [], leadPaneId: null, modelOf: () => null, cacheTtl: "5m" as const, mergedPrs: null, now: NOW }
  expect(costReadout(base)).toMatchObject({ leadTurn: null, today: { usd: null, partial: false }, week: { usd: null }, perMergedPr: null })
  const unpriced = costReadout({ ...base, records: [rec("lead", at(8), 10, 10)], leadPaneId: "lead" })
  expect(unpriced.leadTurn).toMatchObject({ fresh: 20, usd: null })
  expect(unpriced.today).toEqual({ usd: null, partial: true })
})

test("tokens per merged PR: the week's fresh tokens of every agent over the merged count; none merged is null", () => {
  const input = { records: [rec("lead", at(8), 1000, 1000), rec("a", at(7), 3000, 1000), rec("a", at(1), 99999, 1)], leadPaneId: "lead", modelOf: () => null, cacheTtl: "1h" as const, now: NOW }
  expect(costReadout({ ...input, mergedPrs: 2 }).perMergedPr).toEqual({ tokensPerPr: 3000, prs: 2, tokens: 6000 })
  expect(costReadout({ ...input, mergedPrs: 0 }).perMergedPr).toBeNull()
  expect(costReadout({ ...input, mergedPrs: null }).perMergedPr).toBeNull()
})

test("merged count: distinct branches of recently active agents that are merged; failed and unknown lookups do not count", async () => {
  const place = (branch: string) => ({ org: "o", repo: "r", branch })
  const state: Record<string, boolean | null | "throw"> = { a: true, b: false, c: null, d: "throw", e: true }
  const asked: string[] = []
  const count = await countMergedPrs(
    [
      { lastAt: 10, places: [place("a"), place("b")] },
      { lastAt: 10, places: [place("a"), place("c"), place("d")] },
      { lastAt: 1, places: [place("e")] },
    ],
    5,
    async (one) => {
      asked.push(one.branch)
      const value = state[one.branch]
      if (value === "throw") throw new Error("gh")
      return value ?? null
    },
  )
  expect(count).toBe(1)
  expect(asked.sort()).toEqual(["a", "b", "c", "d"])
})

test("merge check cache: merged is kept for good, not-merged is asked again after ten minutes", async () => {
  let clock = 0
  let calls = 0
  let merged = false
  const check = cachedMergeCheck(async () => {
    calls++
    return merged
  }, () => clock)
  const p = { org: "o", repo: "r", branch: "b" }
  expect(await check(p)).toBe(false)
  expect(await check(p)).toBe(false)
  expect(calls).toBe(1)
  clock = 11 * 60_000
  merged = true
  expect(await check(p)).toBe(true)
  expect(calls).toBe(2)
  clock = 5 * 60 * 60_000
  expect(await check(p)).toBe(true)
  expect(calls).toBe(2)
})
