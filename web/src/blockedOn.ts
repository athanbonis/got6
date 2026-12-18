import { isOpenDecision, type Decision } from "../../src/shared/leadDesk.js"
import { openQuestionOf } from "../../src/shared/openQuestion.js"
import type { Agent, Message, PendingPermission } from "../../src/shared/types.js"

// Where a tap on "Blocked, waiting for you" goes: to what the agent waits on.
export type BlockedOn = { kind: "element"; id: string } | { kind: "cards" } | { kind: "message"; id: string }

export function askDomId(id: string): string {
  return `ask-${id}`
}

export function handoverDomId(paneId: string): string {
  return `handover-${paneId}`
}

export interface BlockedInput {
  agent: Agent | undefined
  // The asks this chat lists under its messages.
  asks: readonly PendingPermission[]
  decisions: readonly Decision[]
  messages: readonly Message[]
  acknowledged: ReadonlySet<string>
}

// Null when nothing on the page says what it is.
export function blockedOn(paneId: string, { agent, asks, decisions, messages, acknowledged }: BlockedInput): BlockedOn | null {
  const ask = asks.find((candidate) => candidate.paneId === paneId)
  if (ask !== undefined) return { kind: "element", id: askDomId(ask.id) }
  if (agent?.handover?.phase === "choose") return { kind: "element", id: handoverDomId(paneId) }
  if (decisions.some((decision) => isOpenDecision(decision) && (decision.about.paneId === paneId || decision.raisedBy?.paneId === paneId))) return { kind: "cards" }
  const question = openQuestionOf(messages, paneId, acknowledged)
  return question === null ? null : { kind: "message", id: question.messageId }
}

// The notices that still hold: the newest one of an agent that is still blocked. Any other was answered since, even when
// the agent wrote nothing after it (an ask answered mid-turn).
export function liveBlockedIds(messages: readonly Message[], agents: ReadonlyMap<string, Agent>): Set<string> {
  const newest = new Map<string, Message>()
  for (const message of messages) {
    const agent = agents.get(message.paneId)
    if (agent === undefined || agent.gone || agent.status !== "blocked") continue
    // Still blocked, whatever was written to it since.
    if (message.kind !== "blocked") continue
    newest.set(message.paneId, message)
  }
  return new Set([...newest.values()].filter((message) => message.kind === "blocked").map((message) => message.id))
}
