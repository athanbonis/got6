import { isRecord } from "./guards.js"
import { foundProjectsFrom, foundNotesFrom, SOURCE_ORDER, type FoundProject, type SourceId } from "./foundProjects.js"

// Setup's "Your projects" while it looks: every source answers on its own, so the server sends a snapshot as each one
// finishes (one JSON line each). found: how many rows sit under that source; not_running: installed, no answer.
export type SourceState = { kind: "searching" } | { kind: "found"; count: number } | { kind: "not_running" } | { kind: "not_installed" }
export type SourceStates = Record<SourceId, SourceState>

export interface FoundSnapshot {
  sources: SourceStates
  projects: FoundProject[]
  notes: string[]
  // Every source has answered (or timed out).
  done: boolean
}

export const searchingSources = (): SourceStates => ({ herdr: { kind: "searching" }, orca: { kind: "searching" }, tmux: { kind: "searching" }, git: { kind: "searching" }, history: { kind: "searching" } })

function stateFrom(value: unknown): SourceState | null {
  if (!isRecord(value)) return null
  if (value.kind === "found") return typeof value.count === "number" && Number.isFinite(value.count) && value.count >= 0 ? { kind: "found", count: Math.floor(value.count) } : null
  return value.kind === "searching" || value.kind === "not_running" || value.kind === "not_installed" ? { kind: value.kind } : null
}

// One line of the stream; null when it is not a snapshot.
export function snapshotFrom(line: string): FoundSnapshot | null {
  let body: unknown
  try {
    body = JSON.parse(line)
  } catch {
    return null
  }
  const projects = foundProjectsFrom(body)
  if (!isRecord(body) || projects === null || !isRecord(body.sources) || typeof body.done !== "boolean") return null
  const sources = searchingSources()
  for (const id of SOURCE_ORDER) {
    const state = stateFrom(body.sources[id])
    if (state === null) return null
    sources[id] = state
  }
  return { sources, projects, notes: foundNotesFrom(body), done: body.done }
}

// The stream's text as whole lines: what is complete, and the unfinished rest to keep for the next chunk.
export function splitLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split("\n")
  const rest = parts.pop() ?? ""
  return { lines: parts.filter((part) => part.trim() !== ""), rest }
}
