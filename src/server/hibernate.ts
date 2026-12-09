import type { EngineSnapshot } from "./engine.js"
import type { RunFresh } from "./freshGuard.js"

// Hibernate: an agent left idle for a while has its process stopped; its session stays and its next message resumes it.
// Agent-neutral. The process work is the engine's (Engine.hibernate); this decides who and when.

// 60: the 1h prompt cache lifetime, so a sleeping agent never wakes to a cold cache (owner, 8 Dec).
export const HIBERNATE_DEFAULT_MINUTES = 60

type SnapshotAgent = EngineSnapshot["agents"][number]

export interface HibernateFacts {
  // The Settings switch, and the minutes of idle time; 0 or less is off.
  switchOn: boolean
  minutes: number
  // The engine can stop and resume it (it offers hibernate, and the kind resumes a session).
  canStop: boolean
  resumes: boolean
  sessionId: string | null
  // Already sleeping.
  sleeping: boolean
  status: string
  // Background helpers or subagents running.
  helpers: number
  // An Allow / Deny waits for it.
  asking: boolean
  handingOver: boolean
  // A model or session switch, or a fresh start, is changing it.
  switching: boolean
  // A message is being written to it now.
  pendingWrite: boolean
  // The lead's message waits for it.
  queued: boolean
  // Marked "mine" by the owner.
  mine: boolean
  // The Lead desk's lead: never put to sleep (its wake path is its own).
  lead: boolean
  // Epoch ms since it was last busy or last talked to; null when not known.
  idleSince: number | null
  now: number
}

export function isBusy(facts: Pick<HibernateFacts, "status" | "helpers" | "asking" | "handingOver" | "switching" | "pendingWrite" | "queued">): boolean {
  return facts.status !== "idle" || facts.helpers > 0 || facts.asking || facts.handingOver || facts.switching || facts.pendingWrite || facts.queued
}

export function canHibernate(facts: HibernateFacts): boolean {
  if (!facts.switchOn || facts.minutes <= 0) return false
  if (!facts.canStop || !facts.resumes || facts.sessionId === null || facts.sleeping) return false
  if (facts.mine || facts.lead || isBusy(facts)) return false
  return facts.idleSince !== null && facts.now - facts.idleSince >= facts.minutes * 60_000
}

// When each agent last was busy; the clock starts when Got6 first sees it idle, and starts again for a new session.
export interface IdleClock {
  // Records this look and returns the epoch ms it has been idle since.
  observe(paneId: string, sessionId: string | null, busy: boolean, now: number): number
  peek(paneId: string, sessionId: string | null): number | null
  keep(paneIds: ReadonlySet<string>): void
}

export function createIdleClock(): IdleClock {
  const since = new Map<string, { sessionId: string | null; at: number }>()
  return {
    observe(paneId, sessionId, busy, now) {
      const known = since.get(paneId)
      if (busy || known === undefined || known.sessionId !== sessionId) since.set(paneId, { sessionId, at: now })
      return since.get(paneId)!.at
    },
    peek(paneId, sessionId) {
      const known = since.get(paneId)
      return known !== undefined && known.sessionId === sessionId ? known.at : null
    },
    keep(paneIds) {
      for (const paneId of [...since.keys()]) if (!paneIds.has(paneId)) since.delete(paneId)
    },
  }
}

// The prompt cache lifetime, in minutes, for the Settings value ("5m" or "1h"); anything else counts as the short one.
export function cacheTtlMinutes(cacheTtl: string | undefined): number {
  return cacheTtl === "1h" ? 60 : 5
}

// Sleeping before the cache expires only throws it away: the wake then re-writes the whole context. So the delay is the
// Settings minutes or the cache lifetime, whichever is longer. 0 or less stays off.
export function hibernateDelay(settingMinutes: number, cacheTtl: string | undefined): number {
  if (!Number.isFinite(settingMinutes) || settingMinutes <= 0) return 0
  return Math.max(settingMinutes, cacheTtlMinutes(cacheTtl))
}

// The activity-log step for one sleep: when it slept, when it woke, the memory freed.
export function sleepStep(sleptAt: number, wokeAt: number, savedBytes: number | null): { kind: "sleep"; sleptAt: string; wokeAt: string; savedBytes: number | null } {
  return { kind: "sleep", sleptAt: new Date(sleptAt).toISOString(), wokeAt: new Date(wokeAt).toISOString(), savedBytes }
}

export type HibernateOutcome = { ok: true; savedBytes: number | null } | { ok: false }

export type AgentFacts = Pick<HibernateFacts, "canStop" | "resumes" | "helpers" | "asking" | "handingOver" | "switching" | "pendingWrite" | "queued" | "mine" | "lead">

export interface HibernatorDeps {
  // The shared guard with a fresh snapshot.
  run: RunFresh
  // Stops the agent's process, keeping its session; refuses when it is not the same agent (session) or no longer idle.
  hibernate: (paneId: string, sessionId: string, afterMinutes: number) => Promise<HibernateOutcome>
  settings: () => { on: boolean; minutes: number }
  // What Got6 knows about the agent now.
  facts: (agent: SnapshotAgent) => AgentFacts
  // When the owner or the agent last wrote in this pane (epoch ms); null when never.
  lastActivityAt: (agent: SnapshotAgent) => number | null
  now: () => number
}

export interface Hibernator {
  // Each poll: finds agents idle long enough, then decides again on a fresh snapshot under the guard.
  check(snapshot: EngineSnapshot): Promise<void>
}

export function createHibernator(deps: HibernatorDeps): Hibernator {
  const clock = createIdleClock()
  let checking = false

  const factsOf = (agent: SnapshotAgent, idleSince: number | null, now: number): HibernateFacts => {
    const { on, minutes } = deps.settings()
    return { switchOn: on, minutes, sessionId: agent.sessionId, sleeping: agent.sleeping !== undefined, status: agent.status, ...deps.facts(agent), idleSince, now }
  }

  return {
    async check(snapshot) {
      if (checking) return
      checking = true
      try {
        const now = deps.now()
        const due: SnapshotAgent[] = []
        for (const agent of snapshot.agents) {
          const probe = factsOf(agent, null, now)
          const since = clock.observe(agent.paneId, agent.sessionId, isBusy(probe), now)
          if (!canHibernate({ ...probe, idleSince: since })) continue
          // Only once the clock says so: a message since then counts as activity too.
          const activity = deps.lastActivityAt(agent)
          if (canHibernate({ ...probe, idleSince: Math.max(since, activity ?? 0) })) due.push(agent)
        }
        clock.keep(new Set(snapshot.agents.map((agent) => agent.paneId)))
        if (due.length === 0) return
        await deps.run(async (fresh) => {
          for (const seen of due) {
            const agent = fresh.agents.find((candidate) => candidate.paneId === seen.paneId)
            // The same agent: its pane, session, name and space.
            if (!agent || agent.sessionId !== seen.sessionId || agent.name !== seen.name || agent.workspaceId !== seen.workspaceId || agent.sessionId === null) continue
            const since = clock.peek(agent.paneId, agent.sessionId)
            const later = Math.max(since ?? Number.POSITIVE_INFINITY, deps.lastActivityAt(agent) ?? 0)
            if (!canHibernate(factsOf(agent, later, deps.now()))) continue
            await deps.hibernate(agent.paneId, agent.sessionId, deps.settings().minutes).catch((): HibernateOutcome => ({ ok: false }))
          }
        })
      } finally {
        checking = false
      }
    },
  }
}
