import { isRecord } from "./guards.js"
import type { ActivityEntry } from "./activity.js"

// What a proof card shows from a real pull request: its size and its checks, from `gh pr view --json`. Pure, agent-neutral.
// A fact gh did not give is left out, never guessed.

export interface ProofFiles {
  count: number
  additions: number
  deletions: number
}

export interface ProofCi {
  passed: number
  failed: number
  skipped: number
  running: number
}

export interface ProofFacts {
  files?: ProofFiles
  ci?: ProofCi
}

export const proofArgs = (repo: string, number: number): string[] => ["pr", "view", String(number), "--repo", repo, "--json", "changedFiles,additions,deletions,statusCheckRollup"]

const count = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null)

const PASSED = new Set(["SUCCESS"])
const SKIPPED = new Set(["SKIPPED", "NEUTRAL"])
const RUNNING = new Set(["IN_PROGRESS", "QUEUED", "PENDING", "WAITING", "REQUESTED", "EXPECTED"])

type Verdict = keyof ProofCi

function verdictOf(node: unknown): Verdict | null {
  if (!isRecord(node)) return null
  const isRun = node.__typename === "CheckRun"
  const raw = isRun ? (node.status === "COMPLETED" ? node.conclusion : node.status) : node.state
  if (typeof raw !== "string" || raw === "") return null
  if (PASSED.has(raw)) return "passed"
  if (SKIPPED.has(raw)) return "skipped"
  if (RUNNING.has(raw)) return "running"
  return "failed"
}

export function ciCounts(rollup: unknown): ProofCi | null {
  if (!Array.isArray(rollup) || rollup.length === 0) return null
  const ci: ProofCi = { passed: 0, failed: 0, skipped: 0, running: 0 }
  let seen = 0
  for (const node of rollup) {
    const verdict = verdictOf(node)
    if (verdict === null) continue
    ci[verdict]++
    seen++
  }
  return seen === 0 ? null : ci
}

// gh's answer; {} when it isn't one.
export function parseProofFacts(stdout: string): ProofFacts {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return {}
  }
  if (!isRecord(value)) return {}
  const changed = count(value.changedFiles)
  const additions = count(value.additions)
  const deletions = count(value.deletions)
  const ci = ciCounts(value.statusCheckRollup)
  return { ...(changed !== null && additions !== null && deletions !== null ? { files: { count: changed, additions, deletions } } : {}), ...(ci === null ? {} : { ci }) }
}

// How the lead's decide tool answers when it puts a card up. The tool and raisedCardIn share these, so the
// "Spent" link cannot drift from the text the log keeps.
export const cardAddedText = (id: string): string => `Card ${id} added.`
export const cardBumpedText = (id: string): string => `Card ${id} was already open;`

// A card the lead raised: the decide answer in that turn's log.
export function raisedCardIn(entries: readonly ActivityEntry[], cardId: string): boolean {
  return entries.some(({ step }) => step.kind === "result" && !step.error && (step.output.startsWith(cardAddedText(cardId)) || step.output.startsWith(cardBumpedText(cardId))))
}

const SHOT = /^(before|after)\.(png|jpe?g|webp)$/i

// The pair an agent marked by name in its PR's report folder: before.<ext> and after.<ext>; both or neither.
export function shotPair(names: readonly string[]): { before: string; after: string } | null {
  const pick = (which: string): string | undefined => names.filter((name) => SHOT.exec(name)?.[1]?.toLowerCase() === which).sort()[0]
  const before = pick("before")
  const after = pick("after")
  return before === undefined || after === undefined ? null : { before, after }
}

// What GET /api/lead-desk/decisions/:id/proof says; each part only when it has a real source.
export interface ProofSources extends ProofFacts {
  // The lead's reply that raised the card, whose measured usage is "Spent".
  replyId?: string
  // Absolute paths of the before and after shots, to open through /api/local-image.
  shots?: { before: string; after: string }
}

export function isProofSources(value: unknown): value is ProofSources {
  if (!isRecord(value)) return false
  const { files, ci, shots, replyId } = value
  const filesOk = files === undefined || (isRecord(files) && count(files.count) !== null && count(files.additions) !== null && count(files.deletions) !== null)
  const ciOk = ci === undefined || (isRecord(ci) && ["passed", "failed", "skipped", "running"].every((key) => count(ci[key]) !== null))
  const shotsOk = shots === undefined || (isRecord(shots) && typeof shots.before === "string" && typeof shots.after === "string")
  return filesOk && ciOk && shotsOk && (replyId === undefined || typeof replyId === "string")
}
