// How long the owner must be away before Lead opens on the calm view. Setting: awayMinutes.

export const AWAY_CHOICES: readonly string[] = ["15", "30", "60", "120"]
export const DEFAULT_AWAY_MINUTES = 30

export function awayMs(value: unknown): number {
  const minutes = typeof value === "string" && AWAY_CHOICES.includes(value) ? Number(value) : DEFAULT_AWAY_MINUTES
  return minutes * 60_000
}
