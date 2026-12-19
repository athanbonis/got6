import type { ActivityEntry } from "../../shared/activity.js"
import type { ReplyUsage } from "../../shared/replyUsage.js"
import { cacheHitPercent } from "./tokenReadout.js"

const count = (value: number | null | undefined): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0)

// One reply's measured usage: its turn's usage steps added up. null when nothing was measured (no usage step,
// or only empty ones), so the chat shows no tag rather than a zero.
export function replyUsage(entries: readonly ActivityEntry[]): ReplyUsage | null {
  let input = 0
  let output = 0
  let cacheRead = 0
  let cacheWrite = 0
  let cacheKnown = false
  let cost = 0
  let costKnown = false
  let seen = false
  for (const { step } of entries) {
    if (step.kind !== "usage") continue
    seen = true
    input += count(step.inputTokens)
    output += count(step.outputTokens)
    cacheRead += count(step.cacheReadTokens)
    cacheWrite += count(step.cacheWriteTokens)
    if (typeof step.cacheReadTokens === "number") cacheKnown = true
    if (typeof step.costUsd === "number" && Number.isFinite(step.costUsd) && step.costUsd >= 0) {
      cost += step.costUsd
      costKnown = true
    }
  }
  if (!seen || input + output + cacheRead + cacheWrite === 0) return null
  return { input, output, cacheRead, cacheWrite, hitPercent: cacheHitPercent({ read: cacheRead, write: cacheWrite, input, known: cacheKnown }), costUsd: costKnown ? cost : null }
}
