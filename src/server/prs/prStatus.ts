import type { PrState } from "../../shared/autoLinks.js"
import { linkInfo } from "../../shared/linkKinds.js"
import { cleanStatus } from "../../shared/spaceAbout.js"
import { shortCommit, type PrSnapshot } from "./prEvents.js"

export type Checks = "pass" | "fail" | "running" | "none"

export interface PrView {
  state: PrState
  review: string
  merge: string
  checks: Checks
  // From the reviews of one lookup; absent when only a decision is known.
  approvedBy?: string[]
  changesBy?: string[]
  head?: string
  approvedStale?: boolean
  red?: number
}

export const MAX_STATUS_ITEMS = 3
const REVIEW_WORDS: Record<string, string> = { APPROVED: "approved", CHANGES_REQUESTED: "changes requested", REVIEW_REQUIRED: "needs review" }
const MERGE_WORDS: Record<string, string> = { DIRTY: "conflicts", BEHIND: "behind base" }

// The PR's canonical URL from its key, so gh only ever gets a plain https PR address.
export function canonicalPrUrl(url: string): string | null {
  const info = linkInfo(url)
  if (info?.kind !== "pr" || info.key === null) return null
  const number = info.key.slice(info.key.lastIndexOf("#") + 1)
  return `https://${info.host}/${info.repo}/pull/${number}`
}

// Who stands behind the head commit when GitHub's own decision is empty (a repo that doesn't require reviews).
export function viewOf(snap: PrSnapshot): PrView {
  const latest = snap.reviews.filter((review) => review.state === "APPROVED" || review.state === "CHANGES_REQUESTED")
  const approved = latest.filter((review) => review.state === "APPROVED")
  const checks: Checks = snap.checks.length === 0 ? "none" : snap.checks.some((c) => c.result === "fail") ? "fail" : snap.checks.some((c) => c.result === "running") ? "running" : "pass"
  return {
    state: snap.state,
    review: snap.review,
    merge: snap.draft ? "DRAFT" : snap.merge,
    checks,
    approvedBy: approved.map((review) => review.author),
    changesBy: latest.filter((review) => review.state === "CHANGES_REQUESTED").map((review) => review.author),
    head: snap.head,
    approvedStale: snap.head !== "" && approved.some((review) => review.commit !== snap.head),
    red: snap.checks.filter((check) => check.result === "fail").length,
  }
}

const MAX_NAMES = 3
const names = (list: readonly string[]): string => (list.length > MAX_NAMES ? `${list.slice(0, MAX_NAMES).join(", ")} +${list.length - MAX_NAMES}` : list.join(", "))

function reviewWords(view: PrView): string | null {
  if (view.review !== "") return REVIEW_WORDS[view.review] ?? null
  if (view.changesBy !== undefined && view.changesBy.length > 0) return `changes requested by ${names(view.changesBy)}`
  if (view.approvedBy === undefined || view.approvedBy.length === 0) return null
  const where = view.head === undefined || view.head === "" ? "" : view.approvedStale === true ? " (older commit)" : ` on ${shortCommit(view.head)}`
  return `approved by ${names(view.approvedBy)}${where}`
}

export function prWords(view: PrView): string {
  if (view.state !== "open") return view.state
  const failing = view.red === undefined || view.red === 0 ? "checks failing" : `${view.red} check${view.red === 1 ? "" : "s"} red`
  const checks = view.checks === "pass" ? "checks pass" : view.checks === "fail" ? failing : view.checks === "running" ? "checks running" : null
  const parts = [view.merge === "DRAFT" ? "draft" : "open", reviewWords(view), checks, MERGE_WORDS[view.merge] ?? null]
  return parts.filter((part) => part !== null).join(", ")
}

// Open PRs first, in the order given; at most 3 items, one line.
export function statusLine(items: ReadonlyArray<{ label: string; view: PrView }>): string {
  const ordered = [...items.filter((item) => item.view.state === "open"), ...items.filter((item) => item.view.state !== "open")]
  return cleanStatus(
    ordered
      .slice(0, MAX_STATUS_ITEMS)
      .map((item) => `${item.label}: ${prWords(item.view)}`)
      .join("; "),
  )
}
