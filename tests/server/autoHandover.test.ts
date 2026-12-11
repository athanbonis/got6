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

test("an agent hands over at 200k tokens, whatever the window; the lead and unknown windows keep 85%", () => {
  expect(AGENT_CONTEXT_TOKENS).toBe(200_000)
  expect(autoHandoverPercent(1_000_000, false)).toBe(20)
  expect(autoHandoverPercent(200_000, false)).toBe(85)
  expect(autoHandoverPercent(1_000_000, true)).toBe(85)
  expect(autoHandoverPercent(null, false)).toBe(85)
  expect(shouldAutoHandover({ ...READY, percent: 21, threshold: 20 })).toBe(true)
  expect(shouldAutoHandover({ ...READY, percent: 19, threshold: 20 })).toBe(false)
})
