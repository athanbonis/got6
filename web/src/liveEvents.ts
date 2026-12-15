import { isQuietReply } from "../../src/shared/quietReply.js"
import type { Agent, Message } from "../../src/shared/types.js"

// What changed between two polls of the state, as dots on the lines and a line of text for the pill.

export interface LiveSnapshot {
  agents: ReadonlyMap<string, { name: string; status: Agent["status"]; queued: boolean; helpers: number }>
  // Newest agent reply and newest lead message per pane, in ms.
  lastReply: ReadonlyMap<string, number>
  lastLead: ReadonlyMap<string, number>
  // Open asks and cards.
  needs: number
}

export type FlowKind = "out" | "in" | "helpers"
export interface Flow {
  paneId: string
  kind: FlowKind
}
export interface LiveEvent {
  text: string
  at: number
}
export interface LiveDiff {
  flows: Flow[]
  events: LiveEvent[]
}

function newest(messages: readonly Message[], wanted: (message: Message) => boolean): Map<string, number> {
  const latest = new Map<string, number>()
  for (const message of messages) {
    if (!wanted(message)) continue
    const at = Date.parse(message.at)
    if (Number.isFinite(at) && at > (latest.get(message.paneId) ?? 0)) latest.set(message.paneId, at)
  }
  return latest
}

export function snapshotOf(agents: readonly Agent[], messages: readonly Message[], needs: number): LiveSnapshot {
  const known = new Map(agents.map((agent) => [agent.paneId, { name: agent.name, status: agent.status, queued: agent.leadQueued !== undefined, helpers: agent.subagents.length }]))
  return {
    agents: known,
    lastReply: newest(messages, (message) => message.kind === "reply" && !isQuietReply(message)),
    lastLead: newest(messages, (message) => message.kind === "prompt" && message.lead !== undefined),
    needs,
  }
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`

// The first snapshot has nothing before it, so nothing moves.
export function diffSnapshots(before: LiveSnapshot | null, after: LiveSnapshot, now: number): LiveDiff {
  const flows: Flow[] = []
  const events: LiveEvent[] = []
  // A poll before the agents loaded is no "before" either.
  if (before === null || before.agents.size === 0) return { flows, events }
  for (const [paneId, agent] of after.agents) {
    const old = before.agents.get(paneId)
    if (old === undefined) {
      events.push({ text: `${agent.name} joined`, at: now })
      continue
    }
    const sent = (after.lastLead.get(paneId) ?? 0) > (before.lastLead.get(paneId) ?? 0) || (agent.queued && !old.queued)
    if (sent) {
      flows.push({ paneId, kind: "out" })
      events.push({ text: `lead sent a message to ${agent.name}`, at: now })
    } else if (agent.status === "working" && old.status !== "working") {
      events.push({ text: `${agent.name} started work`, at: now })
    }
    if (agent.status === "blocked" && old.status !== "blocked") events.push({ text: `${agent.name} is waiting on you`, at: now })
    if (agent.helpers > old.helpers) {
      flows.push({ paneId, kind: "helpers" })
      events.push({ text: `${agent.name} started ${plural(agent.helpers - old.helpers, "helper")}`, at: now })
    }
    if ((after.lastReply.get(paneId) ?? 0) > (before.lastReply.get(paneId) ?? 0)) {
      flows.push({ paneId, kind: "in" })
      events.push({ text: `${agent.name} replied`, at: now })
    }
  }
  if (after.needs > before.needs) events.push({ text: "something needs you", at: now })
  return { flows, events }
}

// The newest message, for a pill before any event has happened in this view.
export function startEvent(agents: readonly Agent[], messages: readonly Message[]): LiveEvent | null {
  const names = new Map(agents.map((agent) => [agent.paneId, agent.name]))
  let best: Message | null = null
  for (const message of messages) {
    if (message.kind !== "reply" || isQuietReply(message)) continue
    if (best === null || message.at > best.at) best = message
  }
  if (best === null) return null
  const at = Date.parse(best.at)
  return Number.isFinite(at) ? { text: `${names.get(best.paneId) ?? best.agentName} replied`, at } : null
}

export function agoText(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} s ago`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`
}

export function pillText(event: LiveEvent | null, now: number): string {
  return event === null ? "no events yet" : `${event.text} · ${agoText(now - event.at)}`
}
