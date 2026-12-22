// One layer per space, most active first; the rest fold into one quiet layer. Pure.

export const MAX_LAYERS = 8
// Fewer layers than this get quiet unnamed ones, so the drawing keeps its depth.
export const MIN_LAYERS = 5

export interface SpaceActivity {
  id: string
  name: string
  agents: number
  working: number
  needs: boolean
  // What the owner is asked ("Permission", "Decision"), when needs.
  ask?: string
}

export interface ShellLayer {
  id: string
  // Null for a quiet unnamed filler.
  label: string | null
  sub: string
  // 0..1, how busy.
  busy: number
  hot: boolean
  // Agents are working here and nothing waits on the owner: the layer takes the working tint. Hot wins, so never both.
  working: boolean
  faint: boolean
}

function score(space: SpaceActivity): number {
  return (space.needs ? 1000 : 0) + space.working * 10 + space.agents
}

function subOf(space: SpaceActivity): string {
  if (space.needs) return space.ask === undefined ? "needs you" : `${space.ask.toLowerCase()} waits`
  if (space.working > 0) return `${space.working} of ${space.agents} working`
  return space.agents === 0 ? "no agents" : `${space.agents} agent${space.agents === 1 ? "" : "s"} · idle`
}

export function layerOf(space: SpaceActivity): ShellLayer {
  const busy = space.agents === 0 ? 0 : Math.min(1, space.working / space.agents)
  return { id: space.id, label: space.name, sub: subOf(space), busy: space.needs ? Math.max(busy, 0.6) : busy, hot: space.needs, working: !space.needs && space.working > 0, faint: false }
}

// At most MAX_LAYERS spaces get a layer each (the most active, kept in their own order); the others merge into one faint layer.
export function chooseLayers(spaces: readonly SpaceActivity[]): ShellLayer[] {
  let chosen = spaces.slice()
  let rest: SpaceActivity[] = []
  if (spaces.length > MAX_LAYERS) {
    const ranked = spaces.map((space, index) => ({ space, index })).sort((a, b) => score(b.space) - score(a.space) || a.index - b.index)
    const keep = new Set(ranked.slice(0, MAX_LAYERS).map((item) => item.index))
    chosen = spaces.filter((_, index) => keep.has(index))
    rest = spaces.filter((_, index) => !keep.has(index))
  }
  const layers = chosen.map(layerOf)
  if (rest.length > 0) {
    const shown = rest.slice(0, 3).map((space) => space.name).join(", ")
    layers.push({ id: "more", label: `${rest.length} more`, sub: rest.length > 3 ? `${shown} …` : shown, busy: 0, hot: false, working: false, faint: true })
  }
  for (let i = layers.length; i < MIN_LAYERS; i++) layers.push({ id: `quiet-${i}`, label: null, sub: "", busy: 0, hot: false, working: false, faint: true })
  return layers
}

// An ask no space layer shows (the lead's own Allow/Deny): the whole shell, which is the lead, turns orange.
export function withAsks(layers: readonly ShellLayer[], asks: number): readonly ShellLayer[] {
  if (asks === 0 || layers.some((layer) => layer.hot)) return layers
  return layers.map((layer) => ({ ...layer, hot: true, working: false }))
}

// The layers a shell draws when it has no spaces of its own: the graph's empty stack while idle; while it works, every other layer is busy (and takes the working tint, though faint) and one asks.
const QUIET = chooseLayers([])
const ACTIVE: readonly ShellLayer[] = QUIET.map((layer, i) => ({ ...layer, faint: i !== 1, busy: i % 2 === 0 ? 1 : 0.5, hot: i === 1, working: i % 2 === 0 }))
export function defaultLayers(state: string): readonly ShellLayer[] {
  return state === "idle" ? QUIET : ACTIVE
}

export type Overall = "idle" | "working" | "needs"

// The shell's overall state from the spaces. asks: every Allow/Deny waiting, the lead's own too, as the Spaces header counts them.
export function overallState(spaces: readonly SpaceActivity[], asks = 0): Overall {
  if (asks > 0 || spaces.some((space) => space.needs)) return "needs"
  return spaces.some((space) => space.working > 0) ? "working" : "idle"
}

// One line for screen readers: what the shell says.
export function shellSummary(spaces: readonly SpaceActivity[], asks = 0): string {
  const needs = spaces.filter((space) => space.needs).length
  const working = spaces.reduce((sum, space) => sum + space.working, 0)
  if (needs > 0) return `${needs} ${needs === 1 ? "project needs" : "projects need"} you`
  if (asks > 0) return `${asks} ${asks === 1 ? "ask waits" : "asks wait"} for you`
  if (working > 0) return `${working} ${working === 1 ? "agent" : "agents"} working across ${spaces.length} ${spaces.length === 1 ? "project" : "projects"}`
  return `${spaces.length} ${spaces.length === 1 ? "project" : "projects"} · all quiet`
}

// Working counts come from workingBySpace (shellSpaceRows), the rule the Spaces header uses.

// Working that just ended reads as finished for a moment.
export function settled(previous: Overall, next: Overall): boolean {
  return previous === "working" && next === "idle"
}

export interface LineLike {
  id: string
  name: string
  tone: "needs" | "ok" | "idle"
  state: string
}

// One activity row per space line, with its agents counted from the agent list.
// A blocked agent needs the owner too, as in the Spaces rows (spaceRows).
export function spaceActivities(lines: readonly LineLike[], agents: readonly { workspaceId: string; gone: boolean; status?: string; deskLead?: boolean }[], working: ReadonlyMap<string, number>): SpaceActivity[] {
  return lines.map((line) => {
    const mine = agents.filter((agent) => agent.workspaceId === line.id && !agent.gone)
    const blocked = mine.some((agent) => agent.status === "blocked" && agent.deskLead !== true)
    const needs = line.tone === "needs" || blocked
    return { id: line.id, name: line.name, agents: mine.length, working: working.get(line.id) ?? 0, needs, ask: line.tone === "needs" ? line.state : blocked ? "Permission" : undefined }
  })
}
