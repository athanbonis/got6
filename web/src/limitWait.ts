import { createContext } from "react"
import { apiFetch } from "./apiFetch.js"
import { formatClock } from "./format.js"
import type { Agent } from "../../src/shared/types.js"

// Agents stopped at their plan's usage limit: the status words and the chat line's Cancel.

// The waits still there in this chat; only their lines offer Cancel.
export const LimitWaitsContext = createContext<ReadonlySet<string>>(new Set())

export function limitWaitIds(agents: readonly Pick<Agent, "limitWait">[]): ReadonlySet<string> {
  return new Set(agents.flatMap((agent) => (agent.limitWait === undefined ? [] : [agent.limitWait.id])))
}

export function limitWaitText(wait: NonNullable<Agent["limitWait"]>, now: number): string {
  if (wait.at === null) return "usage limit reached, waits for the reset"
  const at = new Date(wait.at)
  const day = at.toDateString() === new Date(now).toDateString() ? "" : `${at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} `
  return `usage limit reached, goes on ${day}${formatClock(wait.at)}`
}

// null when done; else what to show.
export async function cancelLimitWait(id: string): Promise<string | null> {
  try {
    const response = await apiFetch(`/api/limit-waits/${encodeURIComponent(id)}`, { method: "DELETE" })
    // 404: it has gone on or was cancelled already.
    return response.ok || response.status === 404 ? null : "Could not cancel."
  } catch {
    return "Could not reach Got6."
  }
}
