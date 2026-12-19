import { isRecord } from "../../src/shared/guards.js"
import type { WorktreeInfo } from "../../src/shared/types.js"

export interface WorktreeOption {
  paneId: string
  // A checkbox label, or null when there is nothing to choose.
  label: string | null
  // Shown above the box: why it stays, or null.
  note: string | null
  // The box starts ticked only for a worktree with nothing to lose.
  checkedByDefault: boolean
}

export function isWorktreeInfo(value: unknown): value is WorktreeInfo {
  return (
    isRecord(value) &&
    typeof value.paneId === "string" &&
    typeof value.agentName === "string" &&
    typeof value.branch === "string" &&
    (value.path === null || typeof value.path === "string") &&
    typeof value.removable === "boolean" &&
    (value.reason === null || typeof value.reason === "string") &&
    typeof value.canForce === "boolean" &&
    (value.retire === undefined || typeof value.retire === "boolean")
  )
}

// One agent reads "its worktree"; a space names each agent.
export function worktreeOption(info: WorktreeInfo, named: boolean): WorktreeOption | null {
  const whose = named ? `${info.agentName}'s` : "Its"
  const lower = named ? whose : "its"
  // Always saved and removed: nothing to choose, only said.
  if (info.retire === true) return info.path === null ? null : { paneId: info.paneId, label: null, note: `${whose} worktree is saved to a kept ref and removed. Branch ${info.branch} stays.`, checkedByDefault: false }
  if (info.removable) return { paneId: info.paneId, label: `Remove ${lower} worktree and branch ${info.branch}`, note: null, checkedByDefault: true }
  if (info.reason === null) return null
  return { paneId: info.paneId, label: info.canForce ? "Remove anyway" : null, note: `${whose} worktree stays: it ${info.reason}.`, checkedByDefault: false }
}

export function defaultChecked(infos: readonly WorktreeInfo[]): Set<string> {
  return new Set(infos.filter((info) => info.removable && info.retire !== true).map((info) => info.paneId))
}

// A ticked box on a worktree that is not clean is the explicit "remove anyway".
export function worktreeRequest(infos: readonly WorktreeInfo[], checked: ReadonlySet<string>): { remove: string[]; anyway: string[] } {
  const ticked = infos.filter((info) => checked.has(info.paneId) && info.retire !== true && (info.removable || info.canForce))
  return {
    remove: ticked.map((info) => info.paneId),
    anyway: ticked.filter((info) => !info.removable).map((info) => info.paneId),
  }
}
