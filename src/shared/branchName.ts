// Branch names for worktrees an agent asks for (Spaces as folders): <type>/<short-name>, e.g. feat/news-feed or fix/ABC-123-login.

export const BRANCH_TYPES = ["feat", "fix", "hotfix", "chore", "docs", "refactor", "test"] as const
export type BranchType = (typeof BRANCH_TYPES)[number]
export const MAX_BRANCH = 50

// An optional ticket key first (capitals kept), then lowercase words joined by single dashes. Starts with a letter or digit,
// so a branch never reads as a git option, and no dot, slash or space can make a bad or surprising ref.
const SHORT_NAME = /^(?:[A-Z][A-Z0-9]{0,9}-[0-9]{1,7}(?:-[a-z0-9]+)*|[a-z0-9]+(?:-[a-z0-9]+)*)$/

export type BranchCheck = { ok: true; branch: string } | { ok: false; error: "bad_type" | "bad_name" | "too_long" }

export function isBranchType(value: unknown): value is BranchType {
  return typeof value === "string" && (BRANCH_TYPES as readonly string[]).includes(value)
}

export function checkBranchName(type: unknown, shortName: unknown): BranchCheck {
  if (!isBranchType(type)) return { ok: false, error: "bad_type" }
  if (typeof shortName !== "string" || !SHORT_NAME.test(shortName)) return { ok: false, error: "bad_name" }
  const branch = `${type}/${shortName}`
  return branch.length > MAX_BRANCH ? { ok: false, error: "too_long" } : { ok: true, branch }
}

// The n-th try for a branch: itself, then -2, -3, the name cut so the whole stays within MAX_BRANCH.
export function branchCandidate(branch: string, attempt: number): string {
  if (attempt <= 1) return branch
  const suffix = `-${attempt}`
  return `${branch.slice(0, MAX_BRANCH - suffix.length).replace(/-+$/, "")}${suffix}`
}
