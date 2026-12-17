import type { ToolReader } from "../core/readTool.js"
import { plural, suggestedName, type SourceItem } from "../../shared/foundProjects.js"

// Setup's "Your projects", from tmux: one read-only `tmux list-panes -a` call. A session's folder is the one most of its
// panes sit in; its date is the session's last activity.

const SEP = "|||"
export const TMUX_FORMAT = ["#{session_name}", "#{session_activity}", "#{session_windows}", "#{pane_current_path}"].join(SEP)

// Pure: the command's lines as items. Lines that don't fit are skipped.
export function parseTmux(output: string | null): SourceItem[] {
  if (output === null) return []
  const sessions = new Map<string, { activity: number; windows: number; folders: Map<string, number> }>()
  for (const line of output.split("\n")) {
    const [name, activity, windows, folder, ...rest] = line.split(SEP)
    if (rest.length > 0 || name === undefined || name === "" || folder === undefined || !folder.startsWith("/")) continue
    const seconds = Number(activity)
    const count = Number(windows)
    if (!Number.isFinite(seconds) || !Number.isFinite(count)) continue
    const session = sessions.get(name) ?? { activity: seconds, windows: count, folders: new Map<string, number>() }
    session.folders.set(folder, (session.folders.get(folder) ?? 0) + 1)
    sessions.set(name, session)
  }
  const items: SourceItem[] = []
  for (const [name, session] of sessions) {
    let folder: string | null = null
    for (const [candidate, n] of session.folders) if (folder === null || n > (session.folders.get(folder) ?? 0)) folder = candidate
    if (folder !== null) items.push({ source: "tmux", folder, name: suggestedName(name), lastUsed: session.activity * 1000, seen: [], chips: [plural(session.windows, "window")], place: null })
  }
  return items
}

export interface TmuxResult {
  items: SourceItem[]
  state: "found" | "not_running" | "not_installed"
}

// tmux prints nothing useful when no server runs; a version read tells that from "not installed".
export async function tmuxResult(read: ToolReader): Promise<TmuxResult> {
  const text = await read("tmux", ["list-panes", "-a", "-F", TMUX_FORMAT])
  if (text !== null) return { items: parseTmux(text), state: "found" }
  return { items: [], state: (await read("tmux", ["-V"])) === null ? "not_installed" : "not_running" }
}

export async function tmuxItems(read: ToolReader): Promise<SourceItem[]> {
  return (await tmuxResult(read)).items
}
