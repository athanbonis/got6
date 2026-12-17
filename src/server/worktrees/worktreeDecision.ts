import type { WorktreeInfo } from "../../shared/types.js"

// What git says about an agent's worktree; null counts mean git could not tell.
export interface WorktreeCheck {
  // Not counting clones inside it that are safe to lose.
  changes: number | null
  unpushed: number | null
  // Another live agent works in it, or the agent itself has not ended yet.
  inUse: boolean
  // Clean, pushed clones inside it: git refuses to remove it without force.
  safeClones?: number
  // Clones inside it with something to lose, each counted in changes, e.g. "uncommitted changes in api (a separate clone)".
  clones?: readonly string[]
}

export type WorktreeVerdict = { clean: true } | { clean: false; reason: string; overridable: boolean }

export interface CleanupChoice {
  remove: boolean
  anyway: boolean
}

export type CleanupPlan = { action: "remove"; force: boolean } | { action: "keep"; reason: string | null }

function commits(count: number): string {
  return `${count} commit${count === 1 ? "" : "s"} not pushed`
}

function changesText(changes: number, clones: readonly string[]): string {
  const plain = changes > clones.length ? ["uncommitted changes"] : []
  return [...plain, ...clones].join(", ")
}

// Only a worktree with nothing to lose is clean; "remove anyway" never covers in-use or unknown.
export function judgeWorktree(check: WorktreeCheck): WorktreeVerdict {
  if (check.inUse) return { clean: false, reason: "is still in use", overridable: false }
  if (check.changes === null || check.unpushed === null) return { clean: false, reason: "could not be checked", overridable: false }
  const changes = check.changes > 0 ? changesText(check.changes, check.clones ?? []) : null
  if (changes !== null && check.unpushed > 0) return { clean: false, reason: `has ${changes} and ${commits(check.unpushed)}`, overridable: true }
  if (changes !== null) return { clean: false, reason: `has ${changes}`, overridable: true }
  if (check.unpushed > 0) return { clean: false, reason: `has ${commits(check.unpushed)}`, overridable: true }
  return { clean: true }
}

// Force only over safe clones or when the owner chose "remove anyway" over uncommitted changes; unpushed commits stay on their branch.
export function planCleanup(check: WorktreeCheck, choice: CleanupChoice): CleanupPlan {
  if (!choice.remove) return { action: "keep", reason: null }
  const verdict = judgeWorktree(check)
  const safeClones = (check.safeClones ?? 0) > 0
  if (verdict.clean) return { action: "remove", force: safeClones }
  if (verdict.overridable && choice.anyway) return { action: "remove", force: (check.changes ?? 0) > 0 || safeClones }
  return { action: "keep", reason: verdict.reason }
}

// What ending would keep in this worktree, from the cleaner's look (null: it could not look); null when nothing.
export function workKept(info: WorktreeInfo | null): string | null {
  if (info === null) return "could not be checked"
  if (info.path !== null) return info.removable ? null : (info.reason ?? "could not be checked")
  // Gone already leaves nothing; an error says so in reason.
  return info.reason
}
