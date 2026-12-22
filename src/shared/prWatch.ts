// Waiting for a pull request, and reading it as one coded line. Types, checks and the lines. Pure. Shared by the
// follow-up check, the wait_for tool and the pr_brief and ci_status tools.

// comments: a new comment (on the PR or inline on its diff) or review text; review: a review approved or asked for
// changes, or a new review request.
export type PrEvent = "merged" | "green" | "red" | "conflicting" | "comments" | "review"
export const PR_EVENTS: readonly PrEvent[] = ["merged", "green", "red", "conflicting", "comments", "review"]
export const isPrEvent = (value: unknown): value is PrEvent => PR_EVENTS.includes(value as PrEvent)

export interface PrCheck {
  name: string
  result: "pass" | "fail" | "running"
}

// A comment or review text, newest information only: who wrote it, its first line, when (ms).
// ref: its address part ("issuecomment-1", "discussion_r2"), when gh gave one. replyTo: the inline comment it answers in a thread.
export interface PrNote {
  who: string
  text: string
  at: number
  ref?: string
  replyTo?: string
}

export interface PrReview {
  who: string
  state: "approved" | "changes_requested"
  at: number
}

// One look at a pull request.
export interface PrFacts {
  number: number
  state: "open" | "merged" | "closed"
  draft: boolean
  mergeable: "mergeable" | "conflicting" | "unknown"
  // GitHub's own decision, lower case: approved, changes_requested, review_required, or "" when none.
  review: string
  checks: PrCheck[]
  // Issue comments, inline review comments and review bodies.
  notes: PrNote[]
  // Reviews that approved or asked for changes.
  reviews: PrReview[]
  // Who a review is asked from now.
  requested: string[]
}

export interface PrRef {
  repo: string
  number: number
  // Also read the inline review comments (a second gh call).
  inline?: boolean
}

// What "new" means for comments and reviews: after `since` (ms). requested: the review requests seen at the first look
// (null before it); a request not in it is new.
export interface PrBase {
  since: number
  requested: string[] | null
}

const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/
const URL_REF = /^https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})\/pull\/(\d{1,9})(?:[/?#].*)?$/
const SHORT_REF = /^([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})#(\d{1,9})$/

// A PR given as a github.com URL, as owner/name#number, or as a number (or #number) with repo.
export function checkPrRef(pr: unknown, repo: unknown): PrRef | null {
  const text = typeof pr === "number" && Number.isSafeInteger(pr) ? String(pr) : typeof pr === "string" ? pr.trim() : ""
  const full = URL_REF.exec(text) ?? SHORT_REF.exec(text)
  if (full !== null) return { repo: full[1] as string, number: Number(full[2]) }
  const bare = /^#?(\d{1,9})$/.exec(text)
  const name = typeof repo === "string" ? repo.trim() : ""
  if (bare === null || !REPO.test(name) || Number(bare[1]) < 1) return null
  return { repo: name, number: Number(bare[1]) }
}

// The pull request addresses in a text, in order, each once.
export function prUrlsIn(text: string): string[] {
  const found = text.match(/https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/pull\/\d{1,9}/g) ?? []
  return [...new Set(found)]
}

// Which events to wait for: one word or a list; none given is checks done (green or red).
export function checkPrEvents(value: unknown): PrEvent[] | null {
  if (value === undefined || value === null || value === "") return ["green", "red"]
  const list = Array.isArray(value) ? value : [value]
  if (list.length === 0 || list.length > PR_EVENTS.length || !list.every(isPrEvent)) return null
  return [...new Set(list)]
}

export const MAX_FAILING_NAMES = 3
export const MAX_QUOTE = 80

export const newNotes = (facts: PrFacts, since: number): PrNote[] => facts.notes.filter((note) => note.at > since).sort((a, b) => a.at - b.at)
export const newReviews = (facts: PrFacts, since: number): PrReview[] => facts.reviews.filter((review) => review.at > since).sort((a, b) => a.at - b.at)

// The first line of a text, one line, at most MAX_QUOTE characters, no double quotes.
export function quoteOf(text: string): string {
  const line = (text.split(/\r?\n/).find((one) => one.trim() !== "") ?? "").replace(/"/g, "'").replace(/\s+/g, " ").trim()
  return line.length > MAX_QUOTE ? `${line.slice(0, MAX_QUOTE - 1)}…` : line
}

const WHO = /[^A-Za-z0-9_.\[\]-]/g
const who = (name: string): string => name.replace(WHO, "").slice(0, 40)

// The newest mark among what the caller saw, to keep as "seen".
export const latestAt = (facts: PrFacts): number => Math.max(0, ...facts.notes.map((note) => note.at), ...facts.reviews.map((review) => review.at))

const tally = (facts: PrFacts): { passed: number; failed: number; total: number } => ({
  passed: facts.checks.filter((check) => check.result === "pass").length,
  failed: facts.checks.filter((check) => check.result === "fail").length,
  total: facts.checks.length,
})

export type CiState = "green" | "red" | "pending" | "none"

export function ciState(facts: PrFacts): CiState {
  const { failed, passed, total } = tally(facts)
  if (total === 0) return "none"
  // Red as soon as one check failed, even while others still run.
  if (failed > 0) return "red"
  return passed === total ? "green" : "pending"
}

const failingNames = (facts: PrFacts): string => {
  const names = facts.checks.filter((check) => check.result === "fail").map((check) => check.name.replace(/[\r\n,]+/g, " ").trim().slice(0, 60))
  return names.length > MAX_FAILING_NAMES ? `${names.slice(0, MAX_FAILING_NAMES).join(", ")} +${names.length - MAX_FAILING_NAMES}` : names.join(", ")
}

// ci_status and a wait's answer: "ci: green #212 (3/3 checks)", "ci: red #212 (2/3 checks; failing: build)".
export function ciLine(facts: PrFacts): string {
  const { passed, total } = tally(facts)
  const state = ciState(facts)
  if (state === "none") return `ci: none #${facts.number} (no checks)`
  return `ci: ${state} #${facts.number} (${passed}/${total} checks${state === "red" ? `; failing: ${failingNames(facts)}` : ""})`
}

// pr_brief: "pr: open #212, mergeable, review approved, ci green 3/3".
export function prBriefLine(facts: PrFacts, since: number | null = null): string {
  if (facts.state !== "open") return `pr: ${facts.state} #${facts.number}`
  const { passed, total } = tally(facts)
  const state = ciState(facts)
  const ci = state === "none" ? "ci none" : `ci ${state} ${passed}/${total}${state === "red" ? ` (failing: ${failingNames(facts)})` : ""}`
  const comments = since === null ? 0 : newNotes(facts, since).length
  const reviews = since === null ? 0 : newReviews(facts, since).length
  const unseen = comments + reviews === 0 ? "" : `, unseen ${[comments === 0 ? "" : `${comments} comment${comments === 1 ? "" : "s"}`, reviews === 0 ? "" : `${reviews} review${reviews === 1 ? "" : "s"}`].filter((part) => part !== "").join(" ")}`
  return `pr: ${facts.draft ? "draft" : "open"} #${facts.number}, ${facts.mergeable}, review ${facts.review === "" ? "none" : facts.review}, ${ci}${unseen}`
}

// What a look at the PR means for a wait. A PR that merged or closed ends any wait; otherwise the first wanted event, in
// this order: conflicting, red, green. null: keep waiting.
export function prVerdict(facts: PrFacts, events: readonly PrEvent[], base: PrBase | null = null): string | null {
  if (facts.state === "merged") return `pr: merged #${facts.number}`
  if (facts.state === "closed") return `pr: closed #${facts.number}`
  if (events.includes("conflicting") && facts.mergeable === "conflicting") return `pr: conflicting #${facts.number}`
  if (base !== null && events.includes("review")) {
    const decided = newReviews(facts, base.since).at(-1)
    if (decided !== undefined) return `pr: ${decided.state.replace("_", " ")} #${facts.number} by ${who(decided.who)}`
    const asked = base.requested === null ? [] : facts.requested.filter((name) => !(base.requested as string[]).includes(name))
    if (asked.length > 0) return `pr: review requested #${facts.number} from ${asked.map(who).join(", ")}`
  }
  if (base !== null && events.includes("comments")) {
    const fresh = newNotes(facts, base.since)
    const last = fresh.at(-1)
    if (last !== undefined) return `pr: ${fresh.length} new comment${fresh.length === 1 ? "" : "s"} #${facts.number} (${who(last.who)}: "${quoteOf(last.text)}")`
  }
  const ci = ciState(facts)
  if (events.includes("red") && ci === "red") return ciLine(facts)
  if (events.includes("green") && ci === "green") return ciLine(facts)
  return null
}

// A wait that ran out: "timeout: 9m, ci pending #212 (2/3 checks)", or just the time for a plain timer.
export function timeoutLine(ms: number, facts: PrFacts | null, events: readonly PrEvent[]): string {
  const minutes = ms % 60_000 === 0 ? `${ms / 60_000}m` : `${Math.round(ms / 1000)}s`
  if (facts === null) return `timeout: ${minutes}`
  const what = events.includes("green") || events.includes("red") ? ciLine(facts).replace(/^ci: /, "ci ") : `pr ${facts.state} #${facts.number}`
  return `timeout: ${minutes}, ${what}`
}
