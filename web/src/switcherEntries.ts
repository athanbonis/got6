import type { Agent, Space } from "../../src/shared/types.js"

export type SwitcherEntry =
  | { kind: "activity" }
  | { kind: "space"; id: string; label: string }
  | { kind: "agent"; name: string; spaceId: string; spaceLabel: string }

const ACTIVITY_LABEL = "Activity"

export function entryLabel(entry: SwitcherEntry): string {
  switch (entry.kind) {
    case "activity":
      return ACTIVITY_LABEL
    case "space":
      return entry.label
    case "agent":
      return `${entry.name} · ${entry.spaceLabel}`
    default:
      entry satisfies never
      return ""
  }
}

export function switcherEntries(query: string, spaces: Space[], agents: Agent[]): SwitcherEntry[] {
  const needle = query.trim().toLowerCase()
  const matches = (text: string): boolean => text.toLowerCase().includes(needle)
  const labels = new Map(spaces.map((space) => [space.id, space.label]))
  const entries: SwitcherEntry[] = []
  if (matches(ACTIVITY_LABEL)) entries.push({ kind: "activity" })
  for (const space of spaces) {
    if (matches(space.label)) entries.push({ kind: "space", id: space.id, label: space.label })
  }
  for (const agent of agents) {
    const spaceLabel = labels.get(agent.workspaceId)
    if (spaceLabel === undefined || agent.gone || !matches(agent.name)) continue
    entries.push({ kind: "agent", name: agent.name, spaceId: agent.workspaceId, spaceLabel })
  }
  return entries
}
