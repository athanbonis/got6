import type { DoneEntry } from "./leadDone.js"

// The spaces the Done feed says the lead touched in a time window: the fallback for lead replies saved before they kept their own list.
// Each space once, in the order touched; the desk and spaces not in known are left out. Shared by the chat's chips and Reply's header.
export function doneSpaceIds(entries: readonly DoneEntry[], from: number, to: number, known: ReadonlySet<string>, deskId: string | null): string[] {
  const ids: string[] = []
  if (!Number.isFinite(to)) return ids
  for (const entry of entries) {
    const at = Date.parse(entry.at)
    if (!Number.isFinite(at) || at <= from || at > to) continue
    for (const target of entry.targets) {
      const id = target.workspaceId
      if (id !== null && id !== deskId && known.has(id) && !ids.includes(id)) ids.push(id)
    }
  }
  return ids
}
