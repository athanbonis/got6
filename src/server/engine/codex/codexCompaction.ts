import { isRecord } from "../../../shared/guards.js"

// When Codex compacts on its own, as far as Got6 knows (checked with codex 0.178.0): at the owner's
// model_auto_compact_token_limit, which Codex itself caps at 90% of the model's window, and at 90% when none is set.
export const CODEX_COMPACT_PERCENT = 90

export function codexCompactAt(limit: number | null, window: number): number {
  const cap = Math.floor((window * CODEX_COMPACT_PERCENT) / 100)
  return limit === null ? cap : Math.min(limit, cap)
}

// The owner's model_auto_compact_token_limit from config/read; null when none.
export function compactLimitOf(config: unknown): number | null {
  const value = isRecord(config) ? config.model_auto_compact_token_limit : undefined
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null
}

// Codex reports a compaction as an item of this type, started and then completed.
export function isCompactionItem(item: Record<string, unknown>): boolean {
  return item.type === "contextCompaction"
}
