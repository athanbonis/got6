import { checkSpendOverride } from "../../src/shared/spendOverride.js"

// The field is in thousands of tokens, like the global rows in Settings.
export type SpendDraft = { ok: true; tokens: number | null } | { ok: false }

export function parseSpendDraft(text: string): SpendDraft {
  const trimmed = text.trim()
  if (trimmed === "") return { ok: true, tokens: null }
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return { ok: false }
  const tokens = checkSpendOverride(Math.round(Number(trimmed) * 1000))
  return typeof tokens === "number" ? { ok: true, tokens } : { ok: false }
}

export function spendDraftOf(tokens: number | null): string {
  return tokens === null ? "" : String(tokens / 1000)
}

export function spendPlaceholder(globalTokens: number): string {
  return `Uses global: ${(globalTokens / 1000).toLocaleString("en-US")}k tokens`
}
