// What an agent changed on its branch: read-only, from git.
export type ChangeStatus = "added" | "modified" | "deleted" | "renamed"

export interface ChangedFile {
  path: string
  // The old path of a rename; null otherwise.
  oldPath: string | null
  status: ChangeStatus
  // null when not counted (binary, too big, or not a plain file).
  added: number | null
  removed: number | null
  binary: boolean
  // In the worktree but not known to git yet.
  untracked: boolean
}

export interface ChangeCommit {
  sha: string
  subject: string
  // Epoch ms.
  at: number
}

export interface ChangeBase {
  // The default branch compared against; null when unknown and the base is a fallback.
  ref: string | null
  sha: string
}

export interface AgentChanges {
  branch: string | null
  base: ChangeBase
  files: ChangedFile[]
  commits: ChangeCommit[]
  // More files or commits than the lists hold.
  truncated: boolean
}

export interface FileDiff {
  path: string
  binary: boolean
  // Unified diff text; empty when binary.
  text: string
  // Cut at the size limit.
  cut: boolean
}

const STATUSES: readonly string[] = ["added", "modified", "deleted", "renamed"]
const isCount = (value: unknown): boolean => value === null || typeof value === "number"
const isText = (value: unknown): value is string => typeof value === "string"
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

function isChangedFile(value: unknown): value is ChangedFile {
  if (!isObject(value)) return false
  const { path, oldPath, status, added, removed, binary, untracked } = value
  return isText(path) && (oldPath === null || isText(oldPath)) && isText(status) && STATUSES.includes(status) && isCount(added) && isCount(removed) && typeof binary === "boolean" && typeof untracked === "boolean"
}

function isChangeCommit(value: unknown): value is ChangeCommit {
  return isObject(value) && isText(value.sha) && isText(value.subject) && typeof value.at === "number"
}

export function isAgentChanges(value: unknown): value is AgentChanges {
  if (!isObject(value)) return false
  const { branch, base, files, commits, truncated } = value
  return (
    (branch === null || isText(branch)) &&
    isObject(base) &&
    (base.ref === null || isText(base.ref)) &&
    isText(base.sha) &&
    Array.isArray(files) &&
    files.every(isChangedFile) &&
    Array.isArray(commits) &&
    commits.every(isChangeCommit) &&
    typeof truncated === "boolean"
  )
}

export function isFileDiff(value: unknown): value is FileDiff {
  return isObject(value) && isText(value.path) && typeof value.binary === "boolean" && isText(value.text) && typeof value.cut === "boolean"
}
