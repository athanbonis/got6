import { isBranchSafeName } from "../../src/shared/agentName.js"
import { WORKTREE_AGENT_TYPES, type Space } from "../../src/shared/types.js"

const STORAGE_KEY = "got6.ownWorktree"
const AGENT_WORKTREE = /(^|[\\/])\.claude[\\/]worktrees[\\/][^\\/]/

export function worktreeHint(name: string): string {
  const trimmed = name.trim()
  if (trimmed !== "" && !isBranchSafeName(trimmed)) return "This name can't be used for a branch."
  return trimmed === ""
    ? "A new branch in .claude/worktrees. Tracked files only."
    : `New branch worktree-${trimmed} in .claude/worktrees. Tracked files only.`
}

export type WorktreeMode = "always" | "optional" | "none"

// Got6's own spaces give every agent a worktree; elsewhere it stays the owner's choice. A plain-folder space has no repo.
export function worktreeMode(space: Pick<Space, "managed" | "folderSpace">, kind: string, kinds: readonly string[] = WORKTREE_AGENT_TYPES): WorktreeMode {
  if (!kinds.includes(kind) || space.folderSpace === true) return "none"
  return space.managed === true ? "always" : "optional"
}

// home is the space's folder label, or null when the space's agents decide.
export function startsInText(home: string | null, mode: WorktreeMode): string {
  if (home === null) return "Starts where this project's agents work."
  return mode === "always" ? `Starts in its own worktree of ${home}.` : `Starts in ${home}.`
}

export function isInAgentWorktree(folder: string): boolean {
  return AGENT_WORKTREE.test(folder)
}

// Storage can be blocked; the box then starts unticked.
export function readOwnWorktree(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "true"
  } catch {
    return false
  }
}

export function saveOwnWorktree(value: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(value))
  } catch {
    // Not remembered this time; the dialog still works.
  }
}
