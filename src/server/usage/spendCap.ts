import type { CapChoice, SpendCapCard } from "../../shared/spendCap.js"
import type { EngineAgent, EngineSnapshot, EngineSpace } from "../engine/engine.js"
import { capHit, capNote, raisedCap, type CapHit, type CapLimits } from "./spendCapLogic.js"

// The spend cap: an agent at its daily token cap (or its space's) starts no new turn until the owner answers on the deck.
// The turn running now finishes (nothing is killed mid-write); only sends are refused, at the one send path. The count
// is the measured tokens of usage/spending.ts. Off by default (no cap set). Agent-neutral.
export interface SpendCapDeps {
  // Tokens the agent used today.
  used: (paneId: string, now: number) => number
  limitsOf: (space: EngineSpace) => CapLimits
  setLimit: (space: EngineSpace, kind: "agent" | "space", tokens: number) => Promise<void>
  // Ends the agent's process, keeping its session (Engine.stopRun).
  stop: (paneId: string) => Promise<void>
  // The lead: its tokens count, but it is never paused (it answers the cards).
  exempt?: (paneId: string) => boolean
  now?: () => number
}

// paused: waits for the owner. answering: a choice is being carried out. allowed: one send may pass.
// passed: that send went; the turn runs. stopped: the owner stopped it; stays paused until the cap is raised or the day rolls.
type Phase = "paused" | "answering" | "allowed" | "passed" | "stopped"
interface Entry {
  id: string
  paneId: string
  name: string
  sessionId: string | null
  space: EngineSpace
  phase: Phase
  hit: CapHit
  // Tokens used when the allowed send went; the card comes back once the turn used more.
  usedAtPass: number
  passedAt: number
}

export type CapAnswer = "ok" | "gone" | "changed" | "failed"

// What a send holds once the cap let it through; giveBack when the engine refused it, so the pass is not spent.
export interface CapPass {
  giveBack(): void
}

export interface SpendCap {
  // Looks at every agent (each poll): raises a card for one at its cap, drops it when the cap is gone.
  sync(snapshot: EngineSnapshot): void
  cards(): SpendCapCard[]
  // For a send to this agent: null when it is paused. An "allow once" is spent here, once.
  pass(agent: EngineAgent): CapPass | null
  // The owner's choice, decided on a fresh snapshot: the same agent (pane, session, space), or nothing happens.
  answer(id: string, choice: CapChoice, fresh: EngineSnapshot): Promise<CapAnswer>
}

// An allowed send that never shows as working or spending: the card comes back after this long, in ms.
const PASS_WAIT = 30_000
const NO_PASS: CapPass = { giveBack: () => undefined }

export function createSpendCap(deps: SpendCapDeps): SpendCap {
  const now = deps.now ?? Date.now
  const entries = new Map<string, Entry>()
  let seq = 0
  let agents: readonly EngineAgent[] = []
  let spaces: readonly EngineSpace[] = []

  const spaceOf = (id: string): EngineSpace => spaces.find((space) => space.id === id) ?? { id, label: id }
  const spaceUsed = (workspaceId: string): number => {
    const at = now()
    return agents.filter((agent) => agent.workspaceId === workspaceId).reduce((sum, agent) => sum + deps.used(agent.paneId, at), 0)
  }
  const hitOf = (agent: EngineAgent): CapHit | null => capHit(deps.used(agent.paneId, now()), spaceUsed(agent.workspaceId), deps.limitsOf(spaceOf(agent.workspaceId)))
  // A space's cap is raised on the agents that used tokens today only, so an idle bystander gets no card.
  const worthACard = (agent: EngineAgent, hit: CapHit): boolean => hit.kind === "agent" || deps.used(agent.paneId, now()) > 0
  const fresh = (agent: EngineAgent, hit: CapHit): Entry => ({ id: `cap-${agent.paneId}-${++seq}`, paneId: agent.paneId, name: agent.name, sessionId: agent.sessionId, space: spaceOf(agent.workspaceId), phase: "paused", hit, usedAtPass: 0, passedAt: 0 })

  const look = (agent: EngineAgent): Entry | null => {
    if (deps.exempt?.(agent.paneId) === true) {
      entries.delete(agent.paneId)
      return null
    }
    let entry = entries.get(agent.paneId)
    // The pane now holds another session: the old answer does not carry over.
    if (entry !== undefined && entry.sessionId !== agent.sessionId) {
      entries.delete(agent.paneId)
      entry = undefined
    }
    const hit = hitOf(agent)
    if (hit === null || !worthACard(agent, hit)) {
      entries.delete(agent.paneId)
      return null
    }
    if (entry === undefined) {
      entry = fresh(agent, hit)
      entries.set(agent.paneId, entry)
      return entry
    }
    entry.hit = hit
    entry.name = agent.name
    entry.space = spaceOf(agent.workspaceId)
    // The allowed turn ended (it spent more, or a while went by with nothing): capped again, with a new card.
    if (entry.phase === "passed" && agent.status !== "working" && (hit.used > entry.usedAtPass || now() - entry.passedAt > PASS_WAIT)) {
      entry = fresh(agent, hit)
      entries.set(agent.paneId, entry)
    }
    return entry
  }

  return {
    sync(snapshot) {
      agents = snapshot.agents
      spaces = snapshot.spaces
      const here = new Set(snapshot.agents.map((agent) => agent.paneId))
      for (const paneId of [...entries.keys()]) if (!here.has(paneId)) entries.delete(paneId)
      for (const agent of snapshot.agents) look(agent)
    },
    cards() {
      return [...entries.values()]
        .filter((entry) => entry.phase === "paused")
        .map((entry) => ({ id: entry.id, paneId: entry.paneId, task: entry.name, capTokens: entry.hit.cap, space: entry.space.label, note: capNote(entry.hit, entry.space.label) }))
    },
    pass(agent) {
      const entry = look(agent)
      if (entry === null) return NO_PASS
      if (entry.phase !== "allowed") return null
      entry.phase = "passed"
      entry.usedAtPass = entry.hit.used
      entry.passedAt = now()
      return {
        giveBack: () => {
          if (entries.get(agent.paneId) === entry && entry.phase === "passed") entry.phase = "allowed"
        },
      }
    },
    async answer(id, choice, snapshot) {
      const entry = [...entries.values()].find((candidate) => candidate.id === id)
      if (entry === undefined || entry.phase !== "paused") return "gone"
      const agent = snapshot.agents.find((candidate) => candidate.paneId === entry.paneId)
      if (agent === undefined || agent.sessionId !== entry.sessionId || agent.workspaceId !== entry.space.id) {
        entries.delete(entry.paneId)
        return "changed"
      }
      // Marked before the first await, so a second tap does nothing.
      entry.phase = "answering"
      const hit = hitOf(agent)
      if (hit === null) {
        entries.delete(entry.paneId)
        return "ok"
      }
      try {
        if (choice === "raise") {
          await deps.setLimit(spaceOf(agent.workspaceId), hit.kind, raisedCap(hit))
          entries.delete(entry.paneId)
        } else if (choice === "stop") {
          await deps.stop(agent.paneId)
          entry.phase = "stopped"
        } else entry.phase = "allowed"
      } catch {
        entry.phase = "paused"
        return "failed"
      }
      return "ok"
    },
  }
}
