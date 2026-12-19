// The 85% rule: hand over to a fresh session on its own, between turns, once per session.

export const AUTO_HANDOVER_PERCENT = 85

// Context size, in tokens, at which an agent run (not the lead) hands over, and at which Claude compacts on its own
// (--autocompact). One number for both; the compaction work builds on it.
export const AGENT_CONTEXT_TOKENS = 200_000

// How far toward the agent's own compaction point it hands over, in percent: the Settings default for handoverPercent.
export const HANDOVER_MARK_PERCENT = 60

// The percent of the window to hand over at (the reading's own percent).
// - The lead: it never compacts, and every wake re-reads its whole context, so it hands over at the mark's share of the
//   token setting (120k by default) instead of 85% of a large window. Never above the 85% rule.
// - A kind that compacts at a known point (compaction.point, in tokens): the mark's share of that point, so the handover
//   comes well before the compaction. Never above the 85% rule.
// - Otherwise the token mark for an agent, never above the 85% rule; a window of unknown size keeps 85%.
export function autoHandoverPercent(windowSize: number | null, lead: boolean, tokens: number = AGENT_CONTEXT_TOKENS, compaction?: { point: number | null; markPercent: number }): number {
  if (windowSize === null || windowSize <= 0) return AUTO_HANDOVER_PERCENT
  if (lead) return Math.min(AUTO_HANDOVER_PERCENT, ((tokens * (compaction?.markPercent ?? HANDOVER_MARK_PERCENT)) / 100 / windowSize) * 100)
  if (compaction !== undefined && compaction.point !== null && compaction.point > 0) {
    return Math.min(AUTO_HANDOVER_PERCENT, ((compaction.point * compaction.markPercent) / 100 / windowSize) * 100)
  }
  return Math.min(AUTO_HANDOVER_PERCENT, (tokens / windowSize) * 100)
}

export interface AutoHandoverFacts {
  // The space's switch; on unless the owner turned it off.
  switchOn: boolean
  canStartFresh: boolean
  sessionId: string | null
  // The session's last context reading; null for a kind that reports none.
  percent: number | null
  // Epoch ms of that reading.
  readingAt: number | null
  idle: boolean
  // Epoch ms of the newest prompt to the agent; null when none.
  lastPromptAt: number | null
  // Already tried in this session.
  tried: boolean
  handingOver: boolean
  // Open steps in the agent's own plan; null when unknown. Any open step means it is mid-task.
  openSteps?: number | null
  // Percent to hand over at; the 85% rule when absent.
  threshold?: number
  // The session compacted twice within ten minutes: it hands over at the turn end whatever the reading, and mid-task.
  thrashing?: boolean
}

export function shouldAutoHandover(facts: AutoHandoverFacts): boolean {
  if (!facts.switchOn || !facts.canStartFresh || facts.sessionId === null || facts.tried || facts.handingOver) return false
  if (facts.thrashing === true) return facts.idle
  if (facts.percent === null || facts.readingAt === null || facts.percent < (facts.threshold ?? AUTO_HANDOVER_PERCENT)) return false
  if (facts.openSteps !== undefined && facts.openSteps !== null && facts.openSteps > 0) return false
  // Never mid-turn, and not when the owner typed after the turn that passed the mark.
  return facts.idle && (facts.lastPromptAt === null || facts.lastPromptAt <= facts.readingAt)
}
