import { isOpenDecision, type Decision } from "../../shared/leadDesk.js"
import { openQuestionOf } from "../../shared/openQuestion.js"
import type { AgentSteps, Message, StepItem } from "../../shared/types.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { EngineEvents } from "../engine/engineEvents.js"
import type { RunFresh } from "../engine/freshGuard.js"
import type { SendOutcome } from "../engine/sendPath.js"

// Stall watchdog: an agent that ends a turn with open steps on its own step list and asks nothing gets one nudge;
// stalling the same way again wakes the lead instead. Real work (fewer open steps, or a new prompt) starts the count again.
// Agent-neutral: kinds that report no step list are never nudged.

type SnapshotAgent = EngineSnapshot["agents"][number]
type Reply = Extract<Message, { kind: "reply" }>

export const NUDGE_TEXT = "Continue with your next step."

export type StallAction = "nudge" | "wake" | "none"

export interface StallInput {
  idle: boolean
  // Steps not done on the agent's list; null when its kind reports none.
  openSteps: number | null
  // The last reply asks a question, or a card or permission waits on someone.
  asks: boolean
  // Nudges sent since the agent last did real work.
  nudges: number
}

export function stallAction(input: StallInput): StallAction {
  if (!input.idle || input.asks || input.openSteps === null || input.openSteps <= 0) return "none"
  if (input.nudges === 0) return "nudge"
  return input.nudges === 1 ? "wake" : "none"
}

function steps(open: number): string {
  return `${open} open step${open === 1 ? "" : "s"}`
}

export function nudgedLine(name: string, open: number): string {
  return `Nudged ${name} to continue (${steps(open)})`
}

export function stalledLine(name: string, woke: boolean): string {
  return woke ? `${name} stalled again; woke the lead` : `${name} stalled again; no lead to wake`
}

export function leadNoticeText(name: string, open: number): string {
  return `${name} stopped twice with ${steps(open)} and asks nothing; check on it.`
}

// The pane's newest message when it is a reply: its turn ended and nothing was typed since.
export function stalledReply(messages: readonly Message[], paneId: string): Reply | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.paneId !== paneId) continue
    return message.kind === "reply" ? message : null
  }
  return null
}

// A prompt to the pane since the nudge (the owner's or the lead's), other than the nudge itself.
export function promptedSince(messages: readonly Message[], paneId: string, nudge: { id: string; at: string }): boolean {
  return messages.some((message) => message.paneId === paneId && message.kind === "prompt" && message.command !== true && message.id !== nudge.id && message.at >= nudge.at)
}

// The agent waits on someone: an Allow / Deny, an open question in its replies (as the lead's question cards read
// them), an open card about it, or a question it handed the lead since its last prompt.
export function agentAsks(agent: Pick<SnapshotAgent, "paneId">, messages: readonly Message[], acknowledged: ReadonlySet<string>, decisions: readonly Decision[], pending: readonly { paneId: string }[], queuedAt: string | null): boolean {
  const { paneId } = agent
  if (pending.some((ask) => ask.paneId === paneId)) return true
  if (openQuestionOf(messages, paneId, acknowledged, queuedAt) !== null) return true
  const lastPrompt = messages.reduce((at, message) => (message.paneId === paneId && message.kind === "prompt" && message.command !== true && message.at > at ? message.at : at), "")
  return decisions.some((decision) => {
    const mine = decision.about.paneId === paneId || decision.raisedBy?.paneId === paneId
    if (isOpenDecision(decision)) return mine
    return decision.closed?.how === "to_lead" && decision.raisedBy?.paneId === paneId && decision.at > lastPrompt
  })
}

export interface OpenSteps {
  set(paneId: string, sessionId: string | null, open: number, progress?: { done: number; total: number; now?: string; items?: StepItem[] }): void
  // The agent's count in its current session; null when unknown.
  get(agent: Pick<SnapshotAgent, "paneId" | "sessionId">): number | null
  // Its step list as last written, with the size it grew from; null when unknown or empty.
  progress(agent: Pick<SnapshotAgent, "paneId" | "sessionId">): AgentSteps | null
}

// The open count is the session's own and lives in memory: after a restart it is unknown until the agent updates its list.
// The list itself (progress) is kept until the agent replaces it, across sessions, and saved when a store is given.
export interface StepsKeeping {
  initial: Readonly<Record<string, AgentSteps>>
  save: (paneId: string, steps: AgentSteps) => void
}

// No real session id looks like this, so a restored list never counts as the current session's.
const RESTORED = "\u0000restored"

export function createOpenSteps(now: () => number = Date.now, keeping?: StepsKeeping): OpenSteps {
  const counts = new Map<string, { sessionId: string | null; open: number; steps: AgentSteps | null }>()
  for (const [paneId, steps] of Object.entries(keeping?.initial ?? {})) counts.set(paneId, { sessionId: RESTORED, open: 0, steps })
  return {
    set: (paneId, sessionId, open, progress) => {
      const before = counts.get(paneId)
      const same = before !== undefined && before.sessionId === sessionId ? before.steps : null
      // An update with no list leaves the last list as it was; an empty list clears it.
      let steps: AgentSteps | null = progress === undefined ? (before?.steps ?? null) : null
      if (progress !== undefined && progress.total > 0) {
        const grew = same !== null && progress.total > same.total
        steps = { ...progress, at: now(), ...(grew ? { grewFrom: same.grewFrom ?? same.total } : same?.grewFrom === undefined ? {} : { grewFrom: same.grewFrom }) }
        keeping?.save(paneId, steps)
      }
      counts.set(paneId, { sessionId, open, steps })
    },
    get: (agent) => {
      const known = counts.get(agent.paneId)
      return known !== undefined && known.sessionId === agent.sessionId ? known.open : null
    },
    progress: (agent) => counts.get(agent.paneId)?.steps ?? null,
  }
}

// Keeps each agent's open step count the engine pushes. Returns unsubscribe.
export function trackEngineTodos(events: Pick<EngineEvents, "subscribe">, steps: Pick<OpenSteps, "set">): () => void {
  return events.subscribe((event) => {
    if (event.kind === "todos") steps.set(event.paneId, event.sessionId, event.open, event.total === undefined ? undefined : { done: event.done ?? 0, total: event.total, ...(event.now === undefined ? {} : { now: event.now }), ...(event.items === undefined ? {} : { items: event.items }) })
  })
}

export interface StallWatchDeps {
  run: RunFresh
  messages: () => readonly Message[]
  openSteps: (agent: SnapshotAgent) => number | null
  // Not the lead, nor an agent the owner keeps for themselves.
  watched: (agent: SnapshotAgent) => boolean
  // Turn over, no helpers, nothing being typed.
  isIdle: (agent: SnapshotAgent) => boolean
  // A queued or held message waits for it.
  waiting: (agent: SnapshotAgent) => boolean
  asks: (agent: SnapshotAgent) => boolean
  send: (agent: SnapshotAgent, text: string) => Promise<SendOutcome>
  // Tells the lead; false when there is no lead to tell.
  wakeLead: (agent: SnapshotAgent, open: number) => boolean
  record: (agent: SnapshotAgent, summary: string, result: string) => Promise<void>
}

export interface StallWatch {
  check(snapshot: EngineSnapshot): Promise<void>
}

interface Memory {
  sessionId: string | null
  // The reply last looked at; each stall is decided once.
  handled: string
  nudges: number
  nudge: { id: string; at: string } | null
  openAtNudge: number
}

export function createStallWatch(deps: StallWatchDeps): StallWatch {
  const memory = new Map<string, Memory>()
  let checking = false

  const sameAgent = (a: SnapshotAgent, b: SnapshotAgent): boolean => a.paneId === b.paneId && a.workspaceId === b.workspaceId && a.sessionId === b.sessionId

  // What it is now: null when it is not a fresh stall to decide.
  const stallOf = (agent: SnapshotAgent): { reply: Reply; open: number; nudges: number } | null => {
    if (!deps.watched(agent) || agent.status !== "idle" || !deps.isIdle(agent) || deps.waiting(agent)) return null
    const open = deps.openSteps(agent)
    if (open === null || open <= 0) return null
    const messages = deps.messages()
    const reply = stalledReply(messages, agent.paneId)
    if (reply === null) return null
    const known = memory.get(agent.paneId)
    const memo = known?.sessionId === agent.sessionId ? known : undefined
    if (memo?.handled === reply.id) return null
    const worked = memo !== undefined && (open < memo.openAtNudge || (memo.nudge !== null && promptedSince(messages, agent.paneId, memo.nudge)))
    return { reply, open, nudges: memo === undefined || worked ? 0 : memo.nudges }
  }

  const decide = async (seen: SnapshotAgent): Promise<void> => {
    await deps.run(async (fresh) => {
      const agent = fresh.agents.find((candidate) => sameAgent(candidate, seen))
      if (!agent) return
      const stall = stallOf(agent)
      if (stall === null) return
      const action = stallAction({ idle: true, openSteps: stall.open, asks: deps.asks(agent), nudges: stall.nudges })
      const previous = memory.get(agent.paneId)
      // Marked before sending, so the same stall is never nudged twice.
      const memo: Memory = { sessionId: agent.sessionId, handled: stall.reply.id, nudges: stall.nudges, nudge: stall.nudges === 0 ? null : (previous?.nudge ?? null), openAtNudge: stall.nudges === 0 ? stall.open : (previous?.openAtNudge ?? stall.open) }
      memory.set(agent.paneId, memo)
      if (action === "nudge") {
        memo.nudges = 1
        memo.openAtNudge = stall.open
        const sent = await deps.send(agent, NUDGE_TEXT)
        // A 502 may have reached the agent, so it counts; any other failure surely didn't.
        if (sent.ok) memo.nudge = { id: sent.message.id, at: sent.message.at }
        else if (sent.status !== 502) {
          memo.nudges = 0
          return
        }
        await deps.record(agent, nudgedLine(agent.name, stall.open), "sent")
      } else if (action === "wake") {
        memo.nudges = 2
        const woke = deps.wakeLead(agent, stall.open)
        await deps.record(agent, stalledLine(agent.name, woke), woke ? "woke" : "skipped")
      }
    })
  }

  return {
    check: async (snapshot) => {
      if (checking) return
      checking = true
      try {
        const live = new Set(snapshot.agents.map((agent) => agent.paneId))
        for (const paneId of memory.keys()) if (!live.has(paneId)) memory.delete(paneId)
        for (const agent of snapshot.agents) if (stallOf(agent) !== null) await decide(agent)
      } finally {
        checking = false
      }
    },
  }
}
