// Health of a shared clone, as the server reports it and the panel words it.

export interface CloneHealth {
  folderExists: boolean
  isRepo: boolean
  // The origin as org/repo (never the URL, which can carry a login); null when none or not GitHub.
  origin: string | null
  // Whether origin is the repo the record says; null when there is nothing to compare.
  originMatches: boolean | null
  fetchedAt: number | null
  uncommitted: number
  unpushed: number
  stashes: number
  // Linked worktrees besides the main checkout.
  worktrees: number
  // A git read failed, so the counts can't be trusted.
  readFailed: boolean
}

export const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`

// What would be lost by deleting the folder; empty when nothing.
export function workAtRisk(health: CloneHealth): string[] {
  const out: string[] = []
  if (health.readFailed) out.push("Got6 could not read its git state")
  if (health.uncommitted > 0) out.push(plural(health.uncommitted, "uncommitted change", "uncommitted changes"))
  if (health.unpushed > 0) out.push(plural(health.unpushed, "unpushed commit", "unpushed commits"))
  if (health.stashes > 0) out.push(plural(health.stashes, "stash", "stashes"))
  if (health.worktrees > 0) out.push(plural(health.worktrees, "linked worktree", "linked worktrees"))
  return out
}

export function isCloneHealth(value: unknown): value is CloneHealth {
  if (typeof value !== "object" || value === null) return false
  const found: Record<string, unknown> = { ...value }
  const orNull = (item: unknown, type: string): boolean => item === null || typeof item === type
  const counts = ["uncommitted", "unpushed", "stashes", "worktrees"].every((key) => typeof found[key] === "number")
  return typeof found.folderExists === "boolean" && typeof found.isRepo === "boolean" && orNull(found.origin, "string") && orNull(found.originMatches, "boolean") && orNull(found.fetchedAt, "number") && typeof found.readFailed === "boolean" && counts
}
