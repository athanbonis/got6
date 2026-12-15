import type { ToolReader } from "../core/readTool.js"
import { plural, suggestedName, type SourceItem } from "../../shared/foundProjects.js"
import { isRecord } from "../../shared/guards.js"

// Setup's "Your projects", from herdr: its workspaces, read with two list commands only (`herdr workspace list`,
// `herdr pane list`, both JSON). A workspace's folder is the one most of its panes sit in. Nothing is sent to herdr.

function list(text: string | null, key: string): Record<string, unknown>[] {
  if (text === null) return []
  try {
    const parsed: unknown = JSON.parse(text)
    const result = isRecord(parsed) ? parsed.result : null
    const items = isRecord(result) ? result[key] : null
    return Array.isArray(items) ? items.filter(isRecord) : []
  } catch {
    return []
  }
}

const str = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null)

function top(counts: Map<string, number>): string | null {
  let best: string | null = null
  for (const [key, count] of counts) if (best === null || count > (counts.get(best) ?? 0)) best = key
  return best
}

const label = (agent: string): string => agent.charAt(0).toUpperCase() + agent.slice(1)

// Pure: the two outputs and the time, as items. A workspace with no pane folder is left out.
export function parseHerdr(workspaces: string | null, panes: string | null, now: number): SourceItem[] {
  const paneList = list(panes, "panes")
  const items: SourceItem[] = []
  for (const workspace of list(workspaces, "workspaces")) {
    const id = str(workspace.workspace_id)
    const name = str(workspace.label)
    if (id === null || name === null) continue
    const mine = paneList.filter((pane) => pane.workspace_id === id)
    const folders = new Map<string, number>()
    const agents = new Map<string, number>()
    for (const pane of mine) {
      const cwd = str(pane.foreground_cwd) ?? str(pane.cwd)
      if (cwd !== null && cwd.startsWith("/")) folders.set(cwd, (folders.get(cwd) ?? 0) + 1)
      const agent = str(pane.agent)
      if (agent !== null) agents.set(agent, (agents.get(agent) ?? 0) + 1)
    }
    const folder = top(folders)
    if (folder === null) continue
    const tabs = typeof workspace.tab_count === "number" ? workspace.tab_count : null
    const count = typeof workspace.pane_count === "number" ? workspace.pane_count : mine.length
    const chips = [`${tabs === null ? "" : `${plural(tabs, "tab")} · `}${plural(count, "pane")}`]
    for (const [agent, n] of agents) chips.push(`${label(agent)} in ${plural(n, "pane")}`)
    items.push({ source: "herdr", folder, name: suggestedName(name), lastUsed: now, seen: [], chips, place: null })
  }
  return items
}

export async function herdrItems(read: ToolReader, now: number): Promise<SourceItem[]> {
  const workspaces = await read("herdr", ["workspace", "list"])
  if (workspaces === null) return []
  return parseHerdr(workspaces, await read("herdr", ["pane", "list"]), now)
}
