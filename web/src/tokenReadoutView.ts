import { isRecord } from "../../src/shared/guards.js"
import type { ReadoutAgent, ReadoutPeriod, TokenReadout } from "../../src/server/usage/tokenReadout.js"
import type { CostPeriod, CostReadout } from "../../src/server/usage/costReadout.js"
import { dollars } from "../../src/shared/prices.js"

export type { ReadoutAgent, ReadoutPeriod, TokenReadout }

function isAccount(value: unknown): boolean {
  return isRecord(value) && typeof value.label === "string" && typeof value.folder === "string" && typeof value.isDefault === "boolean" && typeof value.differs === "boolean" && (value.expected === null || typeof value.expected === "string")
}

export function isReadoutAgent(value: unknown): value is ReadoutAgent {
  return isRecord(value) && (value.account === undefined || isAccount(value.account)) && typeof value.paneId === "string" && typeof value.label === "string" && typeof value.tokens === "number" && typeof value.percent === "number" && typeof value.lead === "boolean" && (value.cachePercent === undefined || value.cachePercent === null || typeof value.cachePercent === "number")
}

function isPeriod(value: unknown): value is ReadoutPeriod {
  if (!isRecord(value) || typeof value.total !== "number" || typeof value.cacheReads !== "number") return false
  const lead = value.lead
  const leadOk = lead === null || (isRecord(lead) && typeof lead.tokens === "number" && typeof lead.percent === "number")
  return leadOk && Array.isArray(value.agents) && value.agents.every(isReadoutAgent)
}

export function readTokenReadout(value: unknown): TokenReadout | null {
  return isRecord(value) && isPeriod(value.today) && isPeriod(value.week) ? { today: value.today, week: value.week } : null
}

// "Usual login · ~/.claude", with "(default)" on the account new starts use; null when accounts are off.
export function accountText(agent: ReadoutAgent): string | null {
  const account = agent.account
  return account === undefined ? null : `${account.label}${account.isDefault ? " (default)" : ""} · ${account.folder}`
}

// The warning when the agent's real account is not the one its space is set to; null otherwise.
export function accountWarning(agent: ReadoutAgent): string | null {
  const account = agent.account
  if (account === undefined || !account.differs) return null
  return `Running on ${account.label}, but its space is set to ${account.expected ?? "another account"}.`
}

export const tokens = (n: number): string => n.toLocaleString("en-US")

// "Lead: 25% of today's tokens"; null when nothing was used or there is no lead.
export function leadHeadline(period: ReadoutPeriod, range: "today" | "week"): string | null {
  if (period.total === 0 || period.lead === null) return null
  return `Lead: ${period.lead.percent}% of ${range === "today" ? "today's" : "the last 7 days'"} tokens`
}

function isCostPeriod(value: unknown): value is CostPeriod {
  return isRecord(value) && (value.usd === null || typeof value.usd === "number") && typeof value.partial === "boolean"
}

// The dollar side of the readout; null when it is missing or broken.
export function readCostReadout(value: unknown): CostReadout | null {
  const cost = isRecord(value) ? value.cost : null
  if (!isRecord(cost) || cost.label !== "estimate" || !isCostPeriod(cost.today) || !isCostPeriod(cost.week)) return null
  const turn = cost.leadTurn
  const turnOk = turn === null || (isRecord(turn) && typeof turn.at === "number" && typeof turn.fresh === "number" && typeof turn.cacheRead === "number" && typeof turn.cacheWrite === "number" && (turn.usd === null || typeof turn.usd === "number"))
  const pr = cost.perMergedPr
  const prOk = pr === null || (isRecord(pr) && typeof pr.tokensPerPr === "number" && typeof pr.prs === "number" && typeof pr.tokens === "number")
  return turnOk && prOk ? (cost as unknown as CostReadout) : null
}

// "about $1.50 (estimate)"; null when no agent has a price.
export function costOfPeriod(period: CostPeriod): string | null {
  if (period.usd === null) return null
  return `about ${dollars(period.usd)} (${period.partial ? "estimate, some agents not priced" : "estimate"})`
}

// "Lead, last turn: 3,000 tokens · about $0.22 (estimate)"; null when the lead has had no turn.
export function leadTurnLine(cost: CostReadout): string | null {
  const turn = cost.leadTurn
  if (turn === null) return null
  const money = turn.usd === null ? "no price for its model" : `about ${dollars(turn.usd)} (estimate)`
  return `Lead, last turn: ${tokens(turn.fresh)} tokens · ${money}`
}

// "Per merged PR (7 days): 41,234 tokens, 3 merged"; null when none is known to be merged.
export function mergedPrLine(cost: CostReadout): string | null {
  const pr = cost.perMergedPr
  return pr === null ? null : `Per merged PR (7 days): ${tokens(pr.tokensPerPr)} tokens, ${pr.prs} merged`
}

// "cache 92%": the share of the agent's input read from the prompt cache; null when its engine reports none.
export function cacheLabel(agent: ReadoutAgent): string | null {
  return typeof agent.cachePercent === "number" ? `cache ${agent.cachePercent}%` : null
}

// The "lead" pill next to the lead's row, unless its name already says Lead.
export function leadPill(agent: ReadoutAgent): boolean {
  return agent.lead && agent.label.trim().toLowerCase() !== "lead"
}
