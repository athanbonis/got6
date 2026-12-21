import { isRecord } from "../../shared/guards.js"
import type { PrCheck, PrFacts, PrNote, PrRef, PrReview } from "../../shared/prWatch.js"
import { checkOf } from "./prGraphql.js"

// One pull request as gh gives it (`gh pr view --json`), read into PrFacts. Pure. Agent-neutral.

export const prViewArgs = (ref: PrRef): string[] => ["pr", "view", String(ref.number), "--repo", ref.repo, "--json", "number,state,isDraft,mergeable,reviewDecision,statusCheckRollup,comments,reviews,reviewRequests"]

// The inline review comments (on the diff), which `pr view` does not have. A GET.
export const prInlineArgs = (ref: PrRef): string[] => ["api", `repos/${ref.repo}/pulls/${ref.number}/comments?per_page=100`]

const STATES: Record<string, PrFacts["state"]> = { OPEN: "open", MERGED: "merged", CLOSED: "closed" }
const MERGEABLE: Record<string, PrFacts["mergeable"]> = { MERGEABLE: "mergeable", CONFLICTING: "conflicting" }

const login = (value: unknown): string => (isRecord(value) && typeof value.login === "string" ? value.login : "")
const time = (value: unknown): number => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0)
const text = (value: unknown): string => (typeof value === "string" ? value : "")

// "issuecomment-1" from a comment's url; undefined when it has none.
const issueRef = (value: unknown): string | undefined => (typeof value === "string" ? /#(issuecomment-\d{1,20})$/.exec(value)?.[1] : undefined)
const inlineRef = (value: unknown): string | undefined => (typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? `discussion_r${value}` : undefined)

const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : [])

// Inline comments from `gh api`; [] when it isn't a list.
export function parseInline(stdout: string | null): PrNote[] {
  if (stdout === null) return []
  try {
    return list(JSON.parse(stdout) as unknown).map((one) => {
      const ref = inlineRef(one.id)
      const replyTo = inlineRef(one.in_reply_to_id)
      return { who: login(one.user), text: text(one.body), at: time(one.created_at), ...(ref === undefined ? {} : { ref }), ...(replyTo === undefined ? {} : { replyTo }) }
    })
  } catch {
    return []
  }
}

// gh's answer; null when it isn't one. `inline`: the answer of prInlineArgs, when it was asked for.
export function parsePrFacts(stdout: string, inline: string | null = null): PrFacts | null {
  try {
    const value: unknown = JSON.parse(stdout)
    if (!isRecord(value) || typeof value.number !== "number" || !Number.isInteger(value.number)) return null
    const state = typeof value.state === "string" ? STATES[value.state] : undefined
    if (state === undefined) return null
    const rollup = Array.isArray(value.statusCheckRollup) ? value.statusCheckRollup : []
    const checks = rollup.map(checkOf).filter((check): check is PrCheck => check !== null)
    return {
      number: value.number,
      state,
      draft: value.isDraft === true,
      mergeable: (typeof value.mergeable === "string" ? MERGEABLE[value.mergeable] : undefined) ?? "unknown",
      review: typeof value.reviewDecision === "string" ? value.reviewDecision.toLowerCase() : "",
      checks,
      notes: [
        ...list(value.comments).map((one) => {
          const ref = issueRef(one.url)
          return { who: login(one.author), text: text(one.body), at: time(one.createdAt), ...(ref === undefined ? {} : { ref }) }
        }),
        ...list(value.reviews)
          .filter((one) => text(one.body).trim() !== "")
          .map((one) => ({ who: login(one.author), text: text(one.body), at: time(one.submittedAt) })),
        ...parseInline(inline),
      ].filter((note) => note.at > 0),
      reviews: list(value.reviews)
        .map((one): PrReview | null => {
          const state = one.state === "APPROVED" ? "approved" : one.state === "CHANGES_REQUESTED" ? "changes_requested" : null
          return state === null || time(one.submittedAt) === 0 ? null : { who: login(one.author), state, at: time(one.submittedAt) }
        })
        .filter((one): one is PrReview => one !== null),
      requested: list(value.reviewRequests).map((one) => (typeof one.login === "string" ? one.login : text(one.slug) !== "" ? `team:${text(one.slug)}` : "")).filter((name) => name !== ""),
    }
  } catch {
    return null
  }
}
