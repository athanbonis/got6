import type { PrState } from "../../shared/autoLinks.js"

// What happened to a space's PRs between two looks, by script. Pure and agent-neutral.

export type CheckResult = "pass" | "fail" | "running"
export interface CheckInfo {
  name: string
  result: CheckResult
}
export interface ReviewInfo {
  author: string
  // GitHub's review state: APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED.
  state: string
  commit: string
  at: string
}
// Counts only, never bodies.
export interface PrSnapshot {
  // For the page only; never told to an agent. Absent when not known.
  title?: string
  state: PrState
  draft: boolean
  merge: string
  review: string
  head: string
  reviews: ReviewInfo[]
  comments: number
  inline: number
  // How many of comments / inline are not told (the gh user's and bots'); absent when not known (a long list).
  quietComments?: number
  quietInline?: number
  checks: CheckInfo[]
}

export type PrEvent =
  | { kind: "review"; who: string; state: string; commit: string }
  | { kind: "comments"; issue: number; inline: number }
  | { kind: "merged" }
  | { kind: "closed" }
  | { kind: "reopened" }
  | { kind: "red"; name: string }
  | { kind: "green" }

const REVIEW_WORDS: Record<string, string> = { APPROVED: "approved", CHANGES_REQUESTED: "requested changes", COMMENTED: "commented", DISMISSED: "review dismissed" }
const MAX_EVENTS_PER_PR = 6

export const shortCommit = (oid: string): string => oid.slice(0, 7)

// New comments worth telling. Without a quiet count: the plain rise. Known now but not before: unknown, so none.
function othersRise(total: number, own: number | undefined, beforeTotal: number, beforeOwn: number | undefined): number {
  if (own === undefined) return total - beforeTotal
  return beforeOwn === undefined ? 0 : total - own - (beforeTotal - beforeOwn)
}

// No previous snapshot (first sight, or after a restart): nothing happened that we know of. The owner's own reviews and comments, and bots' comments, are not events.
export function diffPr(previous: PrSnapshot | undefined, current: PrSnapshot, me: string | null = null): PrEvent[] {
  if (previous === undefined) return []
  const events: PrEvent[] = []
  if (previous.state !== "merged" && current.state === "merged") events.push({ kind: "merged" })
  else if (previous.state === "open" && current.state === "closed") events.push({ kind: "closed" })
  else if (previous.state === "closed" && current.state === "open") events.push({ kind: "reopened" })
  // A PR that is, or just was, merged or closed: only the state change itself is told.
  if (current.state !== "open" || previous.state !== "open") return events
  for (const review of current.reviews) {
    if (me !== null && review.author.toLowerCase() === me.toLowerCase()) continue
    const before = previous.reviews.find((one) => one.author === review.author)
    if (before === undefined || before.at !== review.at || before.state !== review.state || before.commit !== review.commit) events.push({ kind: "review", who: review.author, state: review.state, commit: review.commit })
  }
  const issue = othersRise(current.comments, current.quietComments, previous.comments, previous.quietComments)
  const inline = othersRise(current.inline, current.quietInline, previous.inline, previous.quietInline)
  if (issue > 0 || inline > 0) events.push({ kind: "comments", issue: Math.max(issue, 0), inline: Math.max(inline, 0) })
  const wasRed = new Set(previous.checks.filter((check) => check.result === "fail").map((check) => check.name))
  for (const check of current.checks) if (check.result === "fail" && !wasRed.has(check.name)) events.push({ kind: "red", name: check.name })
  if (wasRed.size > 0 && current.checks.length > 0 && current.checks.every((check) => check.result === "pass")) events.push({ kind: "green" })
  return events
}

function eventWords(event: PrEvent): string {
  switch (event.kind) {
    case "review":
      return `${event.who} ${REVIEW_WORDS[event.state] ?? "reviewed"}${event.commit === "" ? "" : ` on ${shortCommit(event.commit)}`}`
    case "comments": {
      const parts = [event.issue > 0 ? `${event.issue} comment${event.issue === 1 ? "" : "s"}` : "", event.inline > 0 ? `${event.inline} inline` : ""].filter((part) => part !== "")
      return `new ${parts.join(", ")}`
    }
    case "merged":
      return "merged"
    case "closed":
      return "closed"
    case "reopened":
      return "reopened"
    case "red":
      return `check ${event.name} red`
    case "green":
      return "checks green again"
  }
}

// One short note for all PRs of a space; "" when nothing happened.
export function eventsNote(space: string, items: ReadonlyArray<{ label: string; events: readonly PrEvent[] }>): string {
  const lines = items.filter((item) => item.events.length > 0).map((item) => `${item.label}: ${item.events.slice(0, MAX_EVENTS_PER_PR).map(eventWords).join("; ")}`)
  return lines.length === 0 ? "" : `GitHub, ${space}:\n${lines.join("\n")}`
}
