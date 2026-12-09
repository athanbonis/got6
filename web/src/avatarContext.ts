import type { AgentUsage } from "../../src/shared/types.js"
import { contextLabel, contextLevel, contextTip, type ContextLevel, type ContextLimit } from "./usage.js"

// tip is null where the card shows no hover (the lead).
export type AvatarContextTip = { known: false; text: string } | { known: true; text: string; tip: string | null; width: number; level: ContextLevel }

// The context line on an agent's info card; uses the same percent as the context bar.
export function avatarContextTip(usage: AgentUsage | null, now: number = Date.now(), limit: ContextLimit = "compact"): AvatarContextTip {
  const percent = usage?.contextPercent ?? null
  if (usage === null || percent === null || !Number.isFinite(percent)) return { known: false, text: "Context: not reported yet" }
  const text = contextLabel(percent)
  return { known: true, text, tip: limit === "none" ? null : (contextTip(usage, now, limit) ?? text), width: Math.min(100, Math.max(0, percent)), level: contextLevel(percent) }
}
