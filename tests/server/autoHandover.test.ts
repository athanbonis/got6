import { expect, test } from "vitest"
import { AGENT_CONTEXT_TOKENS, autoHandoverPercent, AUTO_HANDOVER_PERCENT, shouldAutoHandover, type AutoHandoverFacts } from "../../src/server/handover/autoHandover.js"

const READY: AutoHandoverFacts = { switchOn: true, canStartFresh: true, sessionId: "s1", percent: 86, readingAt: 2000, idle: true, lastPromptAt: 1000, tried: false, handingOver: false }

test("an idle agent past 85% with nothing typed since hands over", () => {
  expect(shouldAutoHandover(READY)).toBe(true)
  expect(shouldAutoHandover({ ...READY, percent: AUTO_HANDOVER_PERCENT })).toBe(true)
  expect(shouldAutoHandover({ ...READY, lastPromptAt: null })).toBe(true)
})

test("not below 85%, mid-turn, after the owner typed, or for a kind that reports no context", () => {
  expect(shouldAutoHandover({ ...READY, percent: 84.9 })).toBe(false)
  expect(shouldAutoHandover({ ...READY, idle: false })).toBe(false)
  expect(shouldAutoHandover({ ...READY, lastPromptAt: 2001 })).toBe(false)
  expect(shouldAutoHandover({ ...READY, percent: null, readingAt: null })).toBe(false)
})

test("not with the space's switch off, once per session, nor while one runs or without a fresh start", () => {
  expect(shouldAutoHandover({ ...READY, switchOn: false })).toBe(false)
  expect(shouldAutoHandover({ ...READY, tried: true })).toBe(false)
  expect(shouldAutoHandover({ ...READY, handingOver: true })).toBe(false)
  expect(shouldAutoHandover({ ...READY, canStartFresh: false })).toBe(false)
  expect(shouldAutoHandover({ ...READY, sessionId: null })).toBe(false)
})

test("an agent hands over at 200k tokens, whatever the window; unknown windows keep 85%", () => {
  expect(AGENT_CONTEXT_TOKENS).toBe(200_000)
  expect(autoHandoverPercent(1_000_000, false)).toBe(20)
  expect(autoHandoverPercent(200_000, false)).toBe(85)
  expect(autoHandoverPercent(null, false)).toBe(85)
  expect(autoHandoverPercent(null, true)).toBe(85)
  expect(shouldAutoHandover({ ...READY, percent: 21, threshold: 20 })).toBe(true)
  expect(shouldAutoHandover({ ...READY, percent: 19, threshold: 20 })).toBe(false)
})

test("the lead hands over at the mark's share of the token setting, not 85% of a large window", () => {
  // Defaults: 60% of 200k is 120k tokens.
  expect(autoHandoverPercent(1_000_000, true)).toBeCloseTo(12)
  expect(autoHandoverPercent(200_000, true)).toBeCloseTo(60)
  // The owner's settings move it; a compaction point does not, since the lead never compacts.
  expect(autoHandoverPercent(1_000_000, true, 400_000, { point: null, markPercent: 50 })).toBeCloseTo(20)
  expect(autoHandoverPercent(1_000_000, true, 200_000, { point: 167_000, markPercent: 60 })).toBeCloseTo(12)
  // Never above the 85% rule.
  expect(autoHandoverPercent(100_000, true, 1_000_000, { point: null, markPercent: 85 })).toBe(85)
})
