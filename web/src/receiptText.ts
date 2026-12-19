import { spentTokens, type ReplyUsage } from "../../src/shared/replyUsage.js"

// The quiet "spent · saved" tag under a lead reply and its receipt. Saved shows only when a baseline was measured.

// 850, 1.2k, 18k, 1.2M.
export function compactTokens(tokens: number): string {
  if (tokens < 1000) return String(Math.max(0, Math.round(tokens)))
  const unit = tokens < 1_000_000 ? "k" : "M"
  const value = tokens / (unit === "k" ? 1000 : 1_000_000)
  const text = value < 10 ? value.toFixed(1).replace(/\.0$/, "") : String(Math.round(value))
  // 999.6k rounds up to 1000k: say 1M.
  return text === "1000" && unit === "k" ? "1M" : `${text}${unit}`
}

// "spent 3.4k tok", with " · saved 1.2k tok" only when a saved figure exists.
export function tagText(usage: ReplyUsage, spent = "spent"): string {
  const saved = usage.saved === undefined ? "" : ` · saved ${compactTokens(usage.saved)} tok`
  return `${spent} ${compactTokens(spentTokens(usage))} tok${saved}`
}

export interface ReceiptRow {
  label: string
  value: string
  // A quieter word after the value.
  note?: string
  strong?: boolean
  muted?: boolean
}

const tokens = (count: number): string => `${count.toLocaleString("en-US")} tok`

export function receiptRows(usage: ReplyUsage): ReceiptRow[] {
  return [
    { label: "In", value: tokens(usage.input) },
    { label: "Out", value: tokens(usage.output) },
    { label: "Cache read", value: tokens(usage.cacheRead), ...(usage.hitPercent === null ? {} : { note: `(${usage.hitPercent}% hit)` }) },
    { label: "Spent", value: `${compactTokens(spentTokens(usage))} tok`, strong: true, ...(usage.costUsd === null ? {} : { note: `$${usage.costUsd.toFixed(2)}` }) },
    ...(usage.saved === undefined ? [] : [{ label: "Saved", value: `${compactTokens(usage.saved)} tok` }]),
  ]
}
