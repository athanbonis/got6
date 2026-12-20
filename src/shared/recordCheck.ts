// What a lead turn checked before it answered about a fact (search_record, or the automatic lookup). Kept on the
// reply and shown under it by Got6, never written by the model. Pure.

export interface RecordCheck {
  // What was searched, in the words the footer shows: "decisions", "notes", a release tag.
  searched: string[]
  // At least one hit.
  found: boolean
  // The search failed or could not run.
  failed: boolean
}

const MAX_SOURCES = 8
const MAX_SOURCE = 40

export function isRecordCheck(value: unknown): value is RecordCheck {
  if (typeof value !== "object" || value === null || !("found" in value) || !("failed" in value) || !("searched" in value)) return false
  return typeof value.found === "boolean" && typeof value.failed === "boolean" && Array.isArray(value.searched) && value.searched.every((item) => typeof item === "string")
}

export const failedCheck = (): RecordCheck => ({ searched: [], found: false, failed: true })

// One turn's checks as one: a failed check counts only when no other one worked.
export function mergeChecks(checks: readonly RecordCheck[]): RecordCheck | null {
  if (checks.length === 0) return null
  const worked = checks.filter((check) => !check.failed)
  if (worked.length === 0) return failedCheck()
  const searched = [...new Set(worked.flatMap((check) => check.searched))].slice(0, MAX_SOURCES).map((item) => item.slice(0, MAX_SOURCE))
  return { searched, found: worked.some((check) => check.found), failed: false }
}

// The line under a reply.
export function checkedFooter(check: RecordCheck): string {
  if (check.failed || check.searched.length === 0) return "not checked"
  return `checked: ${check.searched.join(", ")}${check.found ? "" : " — nothing found"}`
}
