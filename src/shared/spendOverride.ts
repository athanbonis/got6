// A space's own daily token limit for the spending warning. null means "use the global value".
export const SPEND_OVERRIDE_MAX = 1_000_000_000

// The value to store (a positive whole number, or null to clear), or undefined when it is not valid.
export function checkSpendOverride(value: unknown): number | null | undefined {
  if (value === null) return null
  if (typeof value !== "number" || !Number.isInteger(value)) return undefined
  return value > 0 && value <= SPEND_OVERRIDE_MAX ? value : undefined
}
