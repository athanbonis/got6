// What an agent's status report says about its context; token counts and compactWindow are null when not sent.
export interface ContextReading {
  size: number | null
  usedPercentage: number | null
  inputTokens: number | null
  outputTokens: number | null
  compactWindow: number | null
}

// What the app shows: the percent as the agent itself shows it, and where it compacts when known (percent of the same window).
export interface ContextMeter {
  percent: number | null
  compactAtPercent: number | null
}

// For agents without their own meter: the reported percent as is.
export function reportedMeter(reading: ContextReading): ContextMeter {
  return { percent: reading.usedPercentage, compactAtPercent: null }
}
