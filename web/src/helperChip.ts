import type { Agent } from "../../src/shared/types.js"
import { helperCount } from "./team.js"

// Agents only report running helpers, so every entry is "working" for now.
export interface HelperEntry {
  type: string
  count: number
  state: "working" | "done"
}

export interface HelperSummary {
  label: string
  // The sub-row text, e.g. "3 sub-agents · 1 working".
  rowText: string
  buttonLabel: string
  working: boolean
  entries: HelperEntry[]
}

export function helperSummary(agent: Agent): HelperSummary | null {
  if (agent.gone || agent.subagents.length === 0) return null
  const counts = new Map<string, number>()
  for (const type of agent.subagents) counts.set(type, (counts.get(type) ?? 0) + 1)
  const entries = [...counts].map(([type, count]): HelperEntry => ({ type, count, state: "working" }))
  const workingCount = entries.reduce((sum, entry) => sum + (entry.state === "working" ? entry.count : 0), 0)
  const working = workingCount > 0
  const label = helperCount(agent.subagents.length)
  const rowText = working ? `${label} · ${workingCount} working` : label
  return { label, rowText, buttonLabel: `${agent.name} has ${label}${working ? `, ${workingCount} working` : ""}`, working, entries }
}

export function helperEntryText(entry: HelperEntry): string {
  return `${entry.type}${entry.count > 1 ? ` ×${entry.count}` : ""} · ${entry.state}`
}

export function toggleOpen(open: ReadonlySet<string>, paneId: string): Set<string> {
  const next = new Set(open)
  if (next.has(paneId)) next.delete(paneId)
  else next.add(paneId)
  return next
}
