import { isRecord } from "./guards.js"

// Connections: which sources (GitHub, Jira, Slack, Calendar, Gmail) each agent can reach. Agent-neutral and pure: each agent's
// own facts come from its adapter. Status stays on this machine; only the matched source is kept, never a server's own name.

export const CONNECTION_SOURCES = ["github", "jira", "slack", "calendar", "gmail"] as const
export type ConnectionSource = (typeof CONNECTION_SOURCES)[number]
export type McpSource = Exclude<ConnectionSource, "github">

export const SOURCE_LABELS: Readonly<Record<ConnectionSource, string>> = { github: "GitHub", jira: "Jira", slack: "Slack", calendar: "Calendar", gmail: "Gmail" }

export type CellState = "available" | "needs_sign_in" | "not_available" | "unknown"
export interface Cell {
  state: CellState
  // "How to enable", or why it is not known.
  hint: string
}

export interface Row {
  // The agent kind; "<kind>:provider" for its run through a provider.
  id: string
  label: string
  cells: Record<ConnectionSource, Cell>
}
export type Matrix = Row[]

export interface Found {
  source: McpSource
  // connecting: the agent was still connecting it when it reported (Claude Code's "pending").
  state: "connected" | "needs_auth" | "connecting"
}

export type Gh = "ok" | "signed_out" | "missing" | "unknown"

// What an adapter says about its agent's connectors.
export interface ConnectionsFacts {
  label: string
  // reported: it tells its connectors at start-up. none: Got6 starts it without any. unknown: Got6 cannot see them.
  learns: "reported" | "none" | "unknown"
  // For a reporting agent: how to enable a source it lacks or must sign in to.
  enable?: (source: McpSource) => string
  // For a reporting agent before any run has reported.
  startHint?: string
  noneHint?: string
  unknownHint?: string
  // Sources it should not use, whatever it reports.
  blocked?: { sources: readonly McpSource[]; hint: string }
  // Something in Got6's own environment that keeps this kind's connectors off, said where they show; null when nothing does.
  warning?: () => string | null
  // Present when a run through an API provider has its own rules; its row is then added.
  viaProvider?: { enable: (source: McpSource) => string }
}

export interface ConnectionEntry {
  id: string
  facts: ConnectionsFacts
  // The latest run's report; null before any.
  found: readonly Found[] | null
  // The same for a run through a provider.
  providerFound: readonly Found[] | null
  // The agent can run through a provider.
  canProvider?: boolean
}

const PATTERNS: readonly (readonly [McpSource, RegExp])[] = [
  ["jira", /jira|atlassian/i],
  ["slack", /slack/i],
  ["calendar", /calendar|gcal/i],
  ["gmail", /gmail|google[ _-]?mail/i],
]

// What an agent's own report of its MCP servers says, as sources only. Unknown names, failed servers and odd entries are dropped.
// exclude: servers whose name matches are left out (an agent's own rule, given by its adapter).
// Several servers for one source: connected beats connecting, which beats needs sign-in.
const RANK: Readonly<Record<Found["state"], number>> = { needs_auth: 0, connecting: 1, connected: 2 }

export function sourcesFromServers(servers: readonly unknown[], options: { exclude?: RegExp } = {}): Found[] {
  const best = new Map<McpSource, Found["state"]>()
  for (const server of servers) {
    if (typeof server !== "object" || server === null) continue
    const { name, status } = server as { name?: unknown; status?: unknown }
    if (typeof name !== "string" || name.length > 200) continue
    if (options.exclude?.test(name) === true) continue
    const state = status === "connected" ? "connected" : status === "needs-auth" ? "needs_auth" : status === "pending" ? "connecting" : null
    if (state === null) continue
    const source = PATTERNS.find(([, pattern]) => pattern.test(name))?.[0]
    if (source === undefined) continue
    const before = best.get(source)
    if (before === undefined || RANK[state] > RANK[before]) best.set(source, state)
  }
  return PATTERNS.flatMap(([source]) => {
    const state = best.get(source)
    return state === undefined ? [] : [{ source, state }]
  })
}

function githubCell(gh: Gh): Cell {
  if (gh === "ok") return { state: "available", hint: "Uses gh." }
  if (gh === "signed_out") return { state: "needs_sign_in", hint: "Run gh auth login in a terminal, then check again." }
  if (gh === "missing") return { state: "not_available", hint: "Install the gh CLI and run gh auth login." }
  return { state: "unknown", hint: "gh could not be checked. Check again." }
}

function reported(found: readonly Found[], source: McpSource, enable: string, warning: string | null): Cell {
  const hit = found.find((item) => item.source === source)
  if (hit?.state === "connected") return { state: "available", hint: "Connected." }
  if (hit?.state === "connecting") return { state: "unknown", hint: "Still connecting when last checked. Check again." }
  if (hit?.state === "needs_auth") return { state: "needs_sign_in", hint: enable }
  return { state: "not_available", hint: warning ?? enable }
}

// found: the report to follow; provider: the row for a run through a provider, which is not available until its own run reports.
function mcpCell(facts: ConnectionsFacts, found: readonly Found[] | null, provider: boolean, source: McpSource): Cell {
  if (facts.blocked?.sources.includes(source) === true) return { state: "not_available", hint: facts.blocked.hint }
  if (facts.learns === "none") return { state: "not_available", hint: facts.noneHint ?? "Got6 starts it without connectors." }
  if (facts.learns === "unknown") return { state: "unknown", hint: facts.unknownHint ?? "Unknown. Check again." }
  const enable = (provider ? facts.viaProvider?.enable : facts.enable)?.(source) ?? "Not connected."
  if (found === null) return provider ? { state: "not_available", hint: enable } : { state: "unknown", hint: facts.startHint ?? "Not known yet. Start one, then check again." }
  return reported(found, source, enable, facts.warning?.() ?? null)
}

function row(id: string, label: string, gh: Gh, facts: ConnectionsFacts, found: readonly Found[] | null, provider: boolean): Row {
  const cells = { github: githubCell(gh) } as Record<ConnectionSource, Cell>
  for (const [source] of PATTERNS) cells[source] = mcpCell(facts, found, provider, source)
  return { id, label, cells }
}

export function connectionMatrix(gh: Gh, entries: readonly ConnectionEntry[]): Matrix {
  return entries.flatMap((entry) => [
    row(entry.id, entry.facts.label, gh, entry.facts, entry.found, false),
    ...(entry.canProvider === true && entry.facts.viaProvider !== undefined ? [row(`${entry.id}:provider`, `${entry.facts.label} via a provider`, gh, entry.facts, entry.providerFound, true)] : []),
  ])
}

export const CELL_LABELS: Readonly<Record<CellState, string>> = { available: "Available", needs_sign_in: "Needs sign-in", not_available: "Not available", unknown: "Unknown" }

export const CONNECTIONS_NOTE = "Where your day comes from. An agent without a source still works; the brief just skips it. Got6 only looks, and keeps nothing off this machine."

const STATES: readonly string[] = ["available", "needs_sign_in", "not_available", "unknown"]

// A matrix from the server, or null when any row or cell is missing or odd.
export function parseMatrix(value: unknown): Matrix | null {
  if (!Array.isArray(value)) return null
  const matrix: Matrix = []
  for (const item of value as unknown[]) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.label !== "string" || !isRecord(item.cells)) return null
    const cells = {} as Record<ConnectionSource, Cell>
    for (const source of CONNECTION_SOURCES) {
      const cell = item.cells[source]
      if (!isRecord(cell) || typeof cell.state !== "string" || !STATES.includes(cell.state) || typeof cell.hint !== "string") return null
      cells[source] = { state: cell.state as CellState, hint: cell.hint }
    }
    matrix.push({ id: item.id, label: item.label, cells })
  }
  return matrix
}

// The sources a row's brief may read: only the ones that are available.
export function briefSources(matrix: Matrix, id: string): ConnectionSource[] {
  const cells = matrix.find((item) => item.id === id)?.cells
  return cells === undefined ? [] : CONNECTION_SOURCES.filter((source) => cells[source].state === "available")
}

// One quiet line for the brief about what it skipped; null when nothing was. Unknown ones are skipped but not called missing.
export function briefSkipNote(matrix: Matrix, id: string): string | null {
  const cells = matrix.find((item) => item.id === id)?.cells
  if (cells === undefined) return null
  const names = (states: readonly CellState[]): string =>
    CONNECTION_SOURCES.filter((source) => states.includes(cells[source].state))
      .map((source) => SOURCE_LABELS[source])
      .join(", ")
  const missing = names(["not_available", "needs_sign_in"])
  const unknown = names(["unknown"])
  const parts = [missing === "" ? null : `Skipped, not connected: ${missing}.`, unknown === "" ? null : `Skipped, not checked yet: ${unknown}.`].filter((part) => part !== null)
  return parts.join(" ") || null
}
