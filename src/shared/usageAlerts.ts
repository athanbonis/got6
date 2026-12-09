export const ALERT_THRESHOLDS: readonly number[] = [80, 95]

// Edge-triggered: a threshold fires once on the way up and re-arms when the value drops below it.
export function crossing(fired: readonly number[], percent: number, thresholds: readonly number[]): { alert: number | null; fired: number[] } {
  const passed = thresholds.filter((threshold) => percent >= threshold)
  const fresh = passed.filter((threshold) => !fired.includes(threshold))
  return { alert: fresh.length > 0 ? Math.max(...fresh) : null, fired: passed }
}
