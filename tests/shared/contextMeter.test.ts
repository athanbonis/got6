import { expect, test } from "vitest"
import { reportedMeter, type ContextReading } from "../../src/shared/contextMeter.js"

const READING: ContextReading = { size: 1_000_000, usedPercentage: 55, inputTokens: 550_000, outputTokens: 2_000, compactWindow: 800_000 }

test("by default the meter is the percent the agent reported, with no compaction point", () => {
  expect(reportedMeter(READING)).toEqual({ percent: 55, compactAtPercent: null })
  expect(reportedMeter({ ...READING, usedPercentage: null })).toEqual({ percent: null, compactAtPercent: null })
})
