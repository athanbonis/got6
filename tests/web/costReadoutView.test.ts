import { expect, test } from "vitest"
import { costOfPeriod, leadTurnLine, mergedPrLine, readCostReadout } from "../../web/src/tokenReadoutView.js"

const cost = {
  label: "estimate" as const,
  leadTurn: { at: 1, fresh: 3000, cacheRead: 500_000, cacheWrite: 10_000, usd: 0.224 },
  today: { usd: 1.5, partial: false },
  week: { usd: 9.876, partial: true },
  perMergedPr: { tokensPerPr: 41_234, prs: 3, tokens: 123_702 },
}

test("a good cost reading is kept; a broken one or none is null", () => {
  expect(readCostReadout({ today: {}, week: {}, cost })).toEqual(cost)
  expect(readCostReadout({ cost: { ...cost, label: "exact" } })).toBeNull()
  expect(readCostReadout({ cost: { ...cost, today: { usd: "1" } } })).toBeNull()
  expect(readCostReadout({})).toBeNull()
})

test("dollars next to tokens, always labelled estimate; partial says so; no price shows nothing made up", () => {
  expect(costOfPeriod(cost.today)).toBe("about $1.50 (estimate)")
  expect(costOfPeriod(cost.week)).toBe("about $9.88 (estimate, some agents not priced)")
  expect(costOfPeriod({ usd: null, partial: true })).toBeNull()
  expect(costOfPeriod({ usd: null, partial: false })).toBeNull()
})

test("the lead's last turn line: tokens, and dollars when the model has a price", () => {
  expect(leadTurnLine(cost)).toBe("Lead, last turn: 3,000 tokens · about $0.22 (estimate)")
  expect(leadTurnLine({ ...cost, leadTurn: { ...cost.leadTurn, usd: null } })).toBe("Lead, last turn: 3,000 tokens · no price for its model")
  expect(leadTurnLine({ ...cost, leadTurn: null })).toBeNull()
})

test("tokens per merged PR line; none merged gives none", () => {
  expect(mergedPrLine(cost)).toBe("Per merged PR (7 days): 41,234 tokens, 3 merged")
  expect(mergedPrLine({ ...cost, perMergedPr: null })).toBeNull()
})
