import { isRecord } from "./guards.js"

// What one reply cost, measured: the usage steps of its turn added up. Agent-neutral.
export interface ReplyUsage {
  // Uncached input and output tokens; "spent" is their sum, like the Usage page's fresh tokens.
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  // Cache reads over all input, whole percent; null when the engine reported no cache figures.
  hitPercent: number | null
  // Dollars the engine reported, when it did.
  costUsd: number | null
  // Tokens saved against a measured baseline run of the same turn; absent until one is measured.
  saved?: number
}

export function spentTokens(usage: Pick<ReplyUsage, "input" | "output">): number {
  return usage.input + usage.output
}

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0

export function isReplyUsage(value: unknown): value is ReplyUsage {
  return (
    isRecord(value) &&
    isCount(value.input) &&
    isCount(value.output) &&
    isCount(value.cacheRead) &&
    isCount(value.cacheWrite) &&
    (value.hitPercent === null || isCount(value.hitPercent)) &&
    (value.costUsd === null || (typeof value.costUsd === "number" && Number.isFinite(value.costUsd) && value.costUsd >= 0)) &&
    (value.saved === undefined || isCount(value.saved))
  )
}
