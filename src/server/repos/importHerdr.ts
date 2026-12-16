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

function top(counts: Map<string, { folder: string; count: number }>): string | null {
  let best: { folder: string; count: number } | null = null
  for (const entry of counts.values()) if (best === null || entry.count > best.count) best = entry
  return best?.folder ?? null
}

// An absolute folder for the system herdr runs on: a drive path (C:\x or C:/x) on Windows, a "/" path elsewhere. A relative
// or drive-relative one (C:x), a UNC share (\\host\x) and, on Windows, Git Bash's /c/x are left out. The same folder
// spelled with another trailing slash, or another case on Windows, is one folder; the first spelling is kept.
const DRIVE_PATH = /^[A-Za-z]:[\\/]/

function folderOf(value: string | null, platform: NodeJS.Platform): { key: string; folder: string } | null {
  if (value === null) return null
  const win = platform === "win32"
  if (win ? !DRIVE_PATH.test(value) : !value.startsWith("/")) return null
  const trimmed = value.replace(/[\\/]+$/, "")
  // A drive's or the file system's top keeps its slash.
  const folder = trimmed === "" || /^[A-Za-z]:$/.test(trimmed) ? value.slice(0, trimmed.length + 1) : trimmed
  return { key: win ? folder.replaceAll("\\", "/").toLowerCase() : folder, folder }
}

const label = (agent: string): string => agent.charAt(0).toUpperCase() + agent.slice(1)

// Pure: the two outputs and the time, as items. A workspace with no pane folder is left out.
export function parseHerdr(workspaces: string | null, panes: string | null, now: number, platform: NodeJS.Platform = process.platform): SourceItem[] {
  const paneList = list(panes, "panes")
  const items: SourceItem[] = []
  for (const workspace of list(workspaces, "workspaces")) {
    const id = str(workspace.workspace_id)
    const name = str(workspace.label)
    if (id === null || name === null) continue
    const mine = paneList.filter((pane) => pane.workspace_id === id)
    const folders = new Map<string, { folder: string; count: number }>()
    const agents = new Map<string, number>()
    for (const pane of mine) {
      const cwd = str(pane.foreground_cwd) ?? str(pane.cwd)
      const found = folderOf(cwd, platform)
      if (found !== null) folders.set(found.key, { folder: folders.get(found.key)?.folder ?? found.folder, count: (folders.get(found.key)?.count ?? 0) + 1 })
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

export async function herdrItems(read: ToolReader, now: number, platform: NodeJS.Platform = process.platform): Promise<SourceItem[]> {
  const workspaces = await read("herdr", ["workspace", "list"])
  if (workspaces === null) return []
  return parseHerdr(workspaces, await read("herdr", ["pane", "list"]), now, platform)
}
