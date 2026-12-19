import { stepOfLine } from "../messages/activityLog.js"

// Spending warning: tokens used today per agent and per space, and one heads-up for the lead at 80% and at 100% of a limit.
// Counted in memory, started at app start from today's activity logs (seed), so a restart neither resets the
// count nor repeats a heads-up. This only warns; the cap that pauses is spendCap.ts. Agent-neutral.
export const NEAR_PERCENT = 80

export interface SpendingLimits {
  on: boolean
  // 0 means no limit.
  perAgent: number
  perSpace: number
  // A space's own limit; null or absent uses perSpace.
  spaceLimitOf?: (workspaceId: string) => number | null
}
export interface SpendingAgent {
  paneId: string
  name: string
  workspaceId: string
  spaceLabel: string
}
export interface Spending {
  add(paneId: string, tokens: number, now: number): void
  // Today's tokens from before the app started, per agent. Limits already reached then count as told.
  seed(used: ReadonlyMap<string, number>, now: number): void
  // Every agent's tokens today; shown on the Settings page.
  today(now: number): number
  // One agent's tokens today; the spend cap reads this.
  agentToday(paneId: string, now: number): number
  // New heads-up lines for the lead, each given once per agent or space per day.
  check(agents: readonly SpendingAgent[], limits: SpendingLimits, now: number): string[]
}

const count = (tokens: number): string => tokens.toLocaleString("en-US")

export function spendingNotice(kind: "agent" | "space", name: string, used: number, limit: number, level: "near" | "over"): string {
  const what = kind === "agent" ? `Agent ${name}` : `Space ${name}`
  const state = level === "near" ? `is near its daily token budget (${NEAR_PERCENT}%)` : "is over its daily token budget"
  return `${what} ${state}: ${count(used)} of ${count(limit)} tokens used today. Tell the owner. Nothing is stopped.`
}

const dayOf = (now: number): string => {
  const d = new Date(now)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

export function createSpending(): Spending {
  let day = ""
  let used = new Map<string, number>()
  let told = new Set<string>()
  // Set by seed: the next check marks limits already reached as told, without notes.
  let quiet = false
  const roll = (now: number): void => {
    const key = dayOf(now)
    if (key === day) return
    day = key
    used = new Map()
    told = new Set()
  }
  const judge = (kind: "agent" | "space", id: string, name: string, total: number, limit: number, out: string[]): void => {
    if (limit <= 0) return
    const level = total >= limit ? "over" : total * 100 >= limit * NEAR_PERCENT ? "near" : null
    if (level === null) return
    const key = `${kind}:${id}:${level}`
    if (told.has(key)) return
    told.add(key)
    // Jumping straight past 100% counts the 80% note as given.
    if (level === "over") told.add(`${kind}:${id}:near`)
    if (quiet) return
    out.push(spendingNotice(kind, name, total, limit, level))
  }
  return {
    add(paneId, tokens, now) {
      if (!Number.isFinite(tokens) || tokens <= 0) return
      roll(now)
      used.set(paneId, (used.get(paneId) ?? 0) + Math.round(tokens))
    },
    seed(seeded, now) {
      roll(now)
      for (const [paneId, tokens] of seeded) {
        if (Number.isFinite(tokens) && tokens > 0) used.set(paneId, (used.get(paneId) ?? 0) + Math.round(tokens))
      }
      quiet = true
    },
    today(now) {
      roll(now)
      let total = 0
      for (const tokens of used.values()) total += tokens
      return total
    },
    agentToday(paneId, now) {
      roll(now)
      return used.get(paneId) ?? 0
    },
    check(agents, limits, now) {
      roll(now)
      // A heads-up given before a restart is not given again. With spending off at start, nothing counts as told.
      if (!limits.on) {
        quiet = false
        return []
      }
      const out: string[] = []
      const spaces = new Map<string, { name: string; total: number }>()
      for (const agent of agents) {
        const total = used.get(agent.paneId) ?? 0
        judge("agent", agent.paneId, agent.name, total, limits.perAgent, out)
        const space = spaces.get(agent.workspaceId) ?? { name: agent.spaceLabel, total: 0 }
        space.total += total
        spaces.set(agent.workspaceId, space)
      }
      for (const [id, space] of spaces) judge("space", id, space.name, space.total, limits.spaceLimitOf?.(id) ?? limits.perSpace, out)
      quiet = false
      return out
    },
  }
}

export function spendingAgents(snapshot: { spaces: readonly { id: string; label: string }[]; agents: readonly { paneId: string; name: string; workspaceId: string }[] }): SpendingAgent[] {
  return snapshot.agents.map((agent) => ({ paneId: agent.paneId, name: agent.name, workspaceId: agent.workspaceId, spaceLabel: snapshot.spaces.find((space) => space.id === agent.workspaceId)?.label ?? agent.workspaceId }))
}

// One agent's tokens today before a moment, from its activity log: the same count as a turn's spentTokens (input,
// output and cache writes). Only turns that report cache writes count, as only those engines report spentTokens.
export function spentFromLog(lines: readonly string[], from: number, before: number): number {
  let total = 0
  for (const raw of lines) {
    if (!raw.includes('"usage"')) continue
    const line = stepOfLine(raw)
    if (line === null || line.step.kind !== "usage" || typeof line.step.cacheWriteTokens !== "number") continue
    const at = Date.parse(line.at)
    if (!Number.isFinite(at) || at < from || at >= before) continue
    total += count0(line.step.inputTokens) + count0(line.step.outputTokens) + count0(line.step.cacheWriteTokens)
  }
  return total
}

const count0 = (value: number | null | undefined): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0)

// Each agent's tokens today before a moment, from all activity logs; for seed at app start.
export async function spentTodayFromLogs(log: { summaries(): Promise<readonly { paneId: string }[]>; lines(paneId: string): Promise<string[]> }, before: number): Promise<Map<string, number>> {
  const d = new Date(before)
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const out = new Map<string, number>()
  for (const { paneId } of await log.summaries()) {
    const tokens = spentFromLog(await log.lines(paneId), from, before)
    if (tokens > 0) out.set(paneId, tokens)
  }
  return out
}
