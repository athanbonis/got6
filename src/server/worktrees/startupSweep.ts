import path from "node:path"
import { extraRecords } from "./extraWorktrees.js"
import { cleanupRecords, type FolderAgents } from "./folderAgents.js"
import type { LiveAgent, Retired, WorktreeCleaner } from "./worktreeCleanup.js"
import type { WorktreeRecords } from "./worktreeRecords.js"

// At startup: worktrees whose agent is gone (Got6 closed, or crashed, before they were retired) get the same save-then-remove as an end.
// A record is owned only by a live agent with the same pane and name. A folder that was kept keeps its record for the next start.
export interface SweepDeps {
  records: WorktreeRecords
  folders?: FolderAgents
  cleaner: WorktreeCleaner
  // The agents running now, or null when none were listed yet: then nothing is swept.
  live: () => readonly (LiveAgent & { name: string })[] | null
  // workspaceId is known only for folder-space agents; the caller logs the line either way.
  note: (source: { paneId: string; name: string; workspaceId: string | null }, text: string) => Promise<void>
}

const FAILED: Retired = { kept: true, note: "Could not save its worktree, so it was kept." }

// How many worktrees were saved, removed or kept (already gone ones are not counted).
export async function sweepWorktrees(deps: SweepDeps): Promise<number> {
  const live = deps.live()
  if (live === null) return 0
  const owned = (agent: { paneId: string; name: string }): boolean => live.some((other) => other.paneId === agent.paneId && other.name.toLowerCase() === agent.name.toLowerCase())
  let handled = 0
  const settle = async (source: { paneId: string; name: string; workspaceId: string | null }, result: Retired): Promise<void> => {
    if (result.gone === true) return
    handled++
    await deps.note(source, result.note)
  }

  const done: string[] = []
  for (const record of deps.records.all()) {
    if (owned(record)) continue
    let kept = false
    for (const [index, made] of [record, ...extraRecords(record)].entries()) {
      const result = await deps.cleaner.retire(made, live, index === 0 ? undefined : path.basename(made.repo)).catch(() => FAILED)
      kept = kept || result.kept
      await settle({ paneId: record.paneId, name: record.name, workspaceId: null }, result)
    }
    if (!kept) done.push(record.paneId)
  }
  await deps.records.forget(done).catch(() => undefined)

  const doneFolders: string[] = []
  for (const record of deps.folders?.all() ?? []) {
    if (owned(record)) continue
    let kept = false
    for (const made of cleanupRecords(record)) {
      const result = await deps.cleaner.retire(made, live, path.basename(made.repo)).catch(() => FAILED)
      kept = kept || result.kept
      await settle({ paneId: record.paneId, name: record.name, workspaceId: record.workspaceId }, result)
    }
    if (!kept) doneFolders.push(record.paneId)
  }
  await deps.folders?.forget(doneFolders).catch(() => undefined)
  return handled
}
