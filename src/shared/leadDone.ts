import { isRecord } from "./guards.js"

// Lead desk: the Done feed, one entry per thing the lead (or Got6 for it) changed. Shared by the server and the page.

export const MAX_DONE_SUMMARY = 200
// Kept 30 days or 5000 lines, whichever is less; trimmed when Got6 starts.
export const DONE_KEEP_MS = 30 * 24 * 60 * 60_000
export const DONE_KEEP_LINES = 5_000
// Shown in the desk.
export const DONE_SHOWN = 20

export type DoneTargetKind = "agent" | "space" | "card"

// What it touched; workspaceId is where the page opens it.
export interface DoneTarget {
  kind: DoneTargetKind
  id: string
  name: string
  workspaceId: string | null
}

export interface DoneEntry {
  at: string
  tool: string
  targets: DoneTarget[]
  summary: string
  // sent, queued, started, ended, added, …
  result: string
  // How to undo it, when it can be.
  undo?: string
}

export type NewDoneEntry = Omit<DoneEntry, "at">

const KINDS: readonly DoneTargetKind[] = ["agent", "space", "card"]

export function agentTarget(agent: { paneId: string; name: string; workspaceId: string }): DoneTarget {
  return { kind: "agent", id: agent.paneId, name: agent.name, workspaceId: agent.workspaceId }
}

export function cardTarget(card: { id: string; title: string; about: { workspaceId: string | null } }): DoneTarget {
  return { kind: "card", id: card.id, name: card.title, workspaceId: card.about.workspaceId }
}

// The card and the agent it is about, when it names one.
export function cardTargets(card: { id: string; title: string; about: { workspaceId: string | null; paneId: string | null; agent: string | null } }): DoneTarget[] {
  const { about } = card
  const agent = about.paneId !== null && about.workspaceId !== null ? [agentTarget({ paneId: about.paneId, name: about.agent ?? about.paneId, workspaceId: about.workspaceId })] : []
  return [cardTarget(card), ...agent]
}

// One line, no longer than the cap.
export function doneSummary(text: string): string {
  const line = text.replace(/\s+/g, " ").trim()
  return line.length > MAX_DONE_SUMMARY ? `${line.slice(0, MAX_DONE_SUMMARY - 1)}…` : line
}

function parseTarget(value: unknown): DoneTarget | null {
  if (!isRecord(value)) return null
  const kind = KINDS.find((candidate) => candidate === value.kind)
  if (kind === undefined || typeof value.id !== "string" || typeof value.name !== "string") return null
  return { kind, id: value.id, name: value.name, workspaceId: typeof value.workspaceId === "string" ? value.workspaceId : null }
}

export function parseDoneEntry(value: unknown): DoneEntry | null {
  if (!isRecord(value)) return null
  const { at, tool, summary, result } = value
  if (typeof at !== "string" || typeof tool !== "string" || typeof summary !== "string" || typeof result !== "string" || !Array.isArray(value.targets)) return null
  const targets = value.targets.flatMap((target) => parseTarget(target) ?? [])
  return { at, tool, targets, summary, result, ...(typeof value.undo === "string" ? { undo: value.undo } : {}) }
}

export function parseDoneLine(line: string): DoneEntry | null {
  try {
    return parseDoneEntry(JSON.parse(line))
  } catch {
    return null
  }
}

// The newest entries within the keep window, oldest first.
export function keptDone(entries: readonly DoneEntry[], now: number, keepMs = DONE_KEEP_MS, keepLines = DONE_KEEP_LINES): DoneEntry[] {
  const kept = entries.filter((entry) => {
    const at = Date.parse(entry.at)
    return Number.isFinite(at) && now - at <= keepMs
  })
  return kept.slice(Math.max(0, kept.length - keepLines))
}

// The newest first, at most count.
export function recentDone(entries: readonly DoneEntry[], count = DONE_SHOWN): DoneEntry[] {
  return entries.slice(Math.max(0, entries.length - count)).reverse()
}
