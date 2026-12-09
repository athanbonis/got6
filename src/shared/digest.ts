// The digest block a milestone message ends with: a header line, then five fixed keys. Plain code, no model.

export const DIGEST_HEADER = "Digest:"
export const DIGEST_STATUSES = ["done", "blocked", "decision", "failed"] as const
export type DigestStatus = (typeof DIGEST_STATUSES)[number]

export interface Digest {
  status: DigestStatus
  pr: string
  tests: string
  changed: string
  openQuestion: string
}

const KEYS = ["status", "pr", "tests", "changed", "open question"] as const

// The block when the message ends with a whole one; null otherwise, and the message is left as it is.
export function parseDigest(text: string): Digest | null {
  const lines = text.trimEnd().split(/\r?\n/)
  const at = lines.length - 1 - KEYS.length
  if (at < 0 || lines[at]?.trim().toLowerCase() !== DIGEST_HEADER.toLowerCase()) return null
  const values: string[] = []
  for (const [index, key] of KEYS.entries()) {
    const line = lines[at + 1 + index] ?? ""
    const colon = line.indexOf(":")
    if (colon < 0 || line.slice(0, colon).trim().toLowerCase() !== key) return null
    values.push(line.slice(colon + 1).trim())
  }
  const [status, pr, tests, changed, openQuestion] = values
  const known = DIGEST_STATUSES.find((one) => one === status?.toLowerCase())
  if (known === undefined || pr === undefined || tests === undefined || changed === undefined || openQuestion === undefined) return null
  return { status: known, pr, tests, changed, openQuestion }
}

export function formatDigest(digest: Digest): string {
  return [`status: ${digest.status}`, `PR: ${digest.pr}`, `tests: ${digest.tests}`, `changed: ${digest.changed}`, `open question: ${digest.openQuestion}`].join("\n")
}

// What a reader gets by default: the block alone; null when the message has none.
export function digestText(text: string): string | null {
  const digest = parseDigest(text)
  return digest === null ? null : formatDigest(digest)
}
