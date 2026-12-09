import type { AccountUsage, UsageLimits } from "../../src/shared/types.js"
import { type ContextLevel, contextLevel, limitParts, usageHeading } from "./usage.js"

export interface UsageBar {
  label: string
  name: string
  meterLabel: string
  percent: number
  fill: number
  level: ContextLevel
  left: string
  valueText: string
}

export interface UsageBars {
  bars: UsageBar[]
  stale: string | null
  // Whose plan the limits are; null when unknown.
  owner: string | null
  heading: string
  label: string
}

export function fillFraction(percent: number): number {
  if (!Number.isFinite(percent)) return 0
  return Math.min(1, Math.max(0, percent / 100))
}

// Null when nothing current is known, so the bars stay hidden.
export function usageBars(limits: UsageLimits | null, now: number): UsageBars | null {
  const parts = limitParts(limits, now)
  if (limits === null || parts === null) return null
  const { owner } = limits
  const bars = parts.windows.map(({ label, name, percent, resets, left }) => ({
    label,
    name,
    meterLabel: owner ? `${owner} ${name} usage` : `${name} usage`,
    percent,
    fill: fillFraction(percent),
    level: contextLevel(percent),
    left,
    valueText: `${percent}% used, ${resets}`,
  }))
  const heading = usageHeading(owner)
  const label = `${heading} ${bars.map((bar) => `${bar.name} ${bar.percent}%`).join(", ")}${parts.stale ? `, ${parts.stale}` : ""}`
  return { bars, stale: parts.stale, owner, heading, label }
}

export interface AccountBars {
  key: string
  owner: string | null
  // Null when no current window is known for the account.
  usage: UsageBars | null
  problem: string | null
  label: string
}

// One group per account that has something to show, in the server's order.
export function accountBars(accounts: readonly AccountUsage[], now: number): AccountBars[] {
  return accounts.flatMap((account, index) => {
    const usage = usageBars(account, now)
    const { owner, problem } = account
    if (usage === null && problem === null) return []
    const heading = usageHeading(owner)
    const label = [usage?.label, problem === null ? null : `${usage === null ? `${heading}: ` : ""}${problem}`].filter((part) => part).join(". ")
    return [{ key: owner ?? `account-${index}`, owner, usage, problem, label }]
  })
}

// The spoken summary of every account; null when nothing is known.
export function accountsLabel(groups: readonly AccountBars[]): string | null {
  return groups.length === 0 ? null : groups.map((group) => group.label).join("; ")
}
