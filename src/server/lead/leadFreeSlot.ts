// Lead desk: which agent the lead started may be ended to free a slot when start_agent hits the cap. Pure; agent-neutral.
// A worktree no longer keeps an agent: ending saves it to a kept ref and removes it (worktrees/worktreeCleanup.ts).

import { isOpenDecision, type Decision } from "../../shared/leadDesk.js"
import { latestByPane, ownerWait } from "../../shared/needsYou.js"
import type { Message } from "../../shared/types.js"
import { agentAsks } from "../agentTools/stallWatch.js"

// Idle at least this long, so a reply just in is read before its agent goes.
export const FREE_MIN_IDLE_MS = 30 * 60_000

export interface FreeFacts {
  name: string
  mine: boolean
  sharesTab: boolean
  // Not in a turn and no helpers running.
  idle: boolean
  // Why it waits on the owner (needsYou.ts), or null.
  needsOwner: string | null
  // An open Decision card about it or raised by it, or an answer still on its way to it.
  card: boolean
  queued: boolean
  // Its last message or its start, whichever is newer; null when not known.
  idleSince: number | null
  // It finished its last task: nothing more is expected of it, so it needs no idle wait. Treated as false when left out.
  finished?: boolean
  // A research agent whose notes the builder does not have yet (leadResearch.ts holds).
  researching?: boolean
}

// Why it is kept, or null when it may be freed (still subject to the worktree check).
export function keepReason(facts: FreeFacts, now: number): string | null {
  if (facts.mine) return "marked mine"
  if (facts.researching === true) return "researching; the builder doesn't have its notes yet"
  if (facts.sharesTab) return "shares its tab"
  if (!facts.idle) return "working"
  if (facts.needsOwner !== null) return `needs the owner (${facts.needsOwner})`
  if (facts.card) return "has an open Decision card"
  if (facts.queued) return "has a queued message"
  if (facts.finished === true) return null
  if (facts.idleSince === null) return "idle time not known"
  if (now - facts.idleSince < FREE_MIN_IDLE_MS) return `idle only since ${clock(facts.idleSince)}`
  return null
}

// Finished agents first, then the most idle; the rest keep their reasons.
export function freeOrder<T extends FreeFacts>(all: readonly T[], now: number): { candidates: T[]; kept: { facts: T; reason: string }[] } {
  const candidates: T[] = []
  const kept: { facts: T; reason: string }[] = []
  for (const facts of all) {
    const reason = keepReason(facts, now)
    if (reason === null) candidates.push(facts)
    else kept.push({ facts, reason })
  }
  candidates.sort((a, b) => Number(b.finished === true) - Number(a.finished === true) || (a.idleSince ?? 0) - (b.idleSince ?? 0))
  return { candidates, kept }
}

// "23:46", in the same time status shows for last replies.
export function clock(at: number): string {
  return new Date(at).toISOString().slice(11, 16)
}

export function keptLines(kept: readonly { facts: FreeFacts; reason: string }[]): string {
  return kept.map((entry) => `- ${entry.facts.name}: ${entry.reason}`).join("\n")
}

export interface WaitInput {
  messages: readonly Message[]
  acknowledged: ReadonlySet<string>
  decisions: readonly Decision[]
  // Allow / Deny cards waiting, with their pane.
  pending: readonly { paneId: string }[]
  // When the lead's message for it was queued; null when none is.
  queuedAt: string | null
  // A card's answer still on its way to it.
  answerWaiting: boolean
}

// What keeps an agent for the owner or the lead (the page's "Needs you" rule, its cards, its queue), and its last message.
export function waitFacts(agent: { paneId: string; status: string }, input: WaitInput): { needsOwner: string | null; card: boolean; queued: boolean; lastAt: number | null } {
  const latest = latestByPane(input.messages).get(agent.paneId)
  const asks = input.pending.filter((ask) => ask.paneId === agent.paneId).length
  const wait = ownerWait(agent.status, latest, input.acknowledged, asks, input.queuedAt)
  const card = input.answerWaiting || input.decisions.some((decision) => isOpenDecision(decision) && (decision.about.paneId === agent.paneId || decision.raisedBy?.paneId === agent.paneId))
  const other = !card && agentAsks(agent, input.messages, input.acknowledged, input.decisions, input.pending, input.queuedAt)
  const needsOwner = wait === null ? (other ? "a question still open" : null) : wait.kind === "asks" ? `${wait.count} Allow / Deny waiting` : wait.kind === "blocked" ? "blocked" : "a question in its last reply"
  const lastAt = latest === undefined ? null : Date.parse(latest.at)
  return { needsOwner, card, queued: input.queuedAt !== null, lastAt: lastAt === null || !Number.isFinite(lastAt) ? null : lastAt }
}
