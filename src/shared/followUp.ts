import { checkPrEvents, checkPrRef, type PrEvent } from "./prWatch.js"
import { MAX_MESSAGE } from "./schedule.js"

// Follow-ups: "when this agent or GitHub run finishes, send this message". Types, limits, checks and the list line.
// Shared by server and page. Pure.

export const MAX_FOLLOW_UPS = 10
// A follow-up still waiting after this is dropped and the lead is told.
export const FOLLOW_UP_MAX_WAIT_MS = 7 * 24 * 3_600_000
export const FOLLOW_UP_KEEP_MS = 7 * 24 * 3_600_000

export type FollowWhen = "any" | "success" | "failure"
export type FollowOutcome = "success" | "failure"
export interface FollowAgent {
  paneId: string
  workspaceId: string
  name: string
  space: string
}
// A pull request: the first of `events` that happens (merged, checks green, checks red, conflicting) ends the wait, and
// the follow-up goes. A timer: this many minutes after it was made. For both, `when` is always "any".
export const MAX_TIMER_MINUTES = 10_000
export type FollowAfter = ({ kind: "agent" } & FollowAgent) | { kind: "run"; repo: string; runId: string } | { kind: "pr"; repo: string; pr: number; events: PrEvent[] } | { kind: "timer"; minutes: number }
export type FollowTo = { kind: "lead" } | ({ kind: "agent" } & FollowAgent)
// sent: the message went; dropped: it finished with another outcome than asked for; expired: waited 7 days;
// failed: the message could not be handed over.
export type FollowResult = "sent" | "dropped" | "expired" | "failed"
// A send refused only because the lead is paused: nothing went, so the follow-up waits for the resume.
export const LEAD_PAUSED_REASON = "lead_paused"

export interface FollowUp {
  id: string
  after: FollowAfter
  when: FollowWhen
  to: FollowTo
  message: string
  createdAt: string
  // A run's attempt number as last seen; a new one restarts the wait.
  attempt?: number
  // Finished while the lead was paused: kept waiting and sent once it is resumed.
  held?: "lead_paused"
  // A PR's review requests at the first look; a request not in it is new.
  requested?: string[]
  // Set once it fired, was dropped or expired; removed 7 days later.
  finishedAt?: string
  result?: FollowResult
  note?: string
}

export interface FollowUpInput {
  after: FollowAfter
  when: FollowWhen
  to: FollowTo
  message: string
}

const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/
const RUN_ID = /^\d{1,20}$/

export const isFollowWhen = (value: unknown): value is FollowWhen => value === "any" || value === "success" || value === "failure"

export const outcomeMatches = (when: FollowWhen, outcome: FollowOutcome): boolean => when === "any" || when === outcome

// The message, checked.
export function checkFollowMessage(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : ""
  return text === "" || text.length > MAX_MESSAGE ? null : text
}

// A GitHub run given as repo and run id (a number or its text).
export function checkRun(repo: unknown, run: unknown): { repo: string; runId: string } | null {
  const id = typeof run === "number" && Number.isSafeInteger(run) && run > 0 ? String(run) : typeof run === "string" ? run.trim() : ""
  const name = typeof repo === "string" ? repo.trim() : ""
  return REPO.test(name) && RUN_ID.test(id) ? { repo: name, runId: id } : null
}

// A PR to wait for, checked: repo and number as given (owner/name and a number, a #number or owner/name#number), and the events.
export function checkPrWait(pr: unknown, repo: unknown, until: unknown): { repo: string; pr: number; events: PrEvent[] } | null {
  const ref = checkPrRef(pr, repo)
  const events = checkPrEvents(until)
  return ref === null || events === null ? null : { repo: ref.repo, pr: ref.number, events }
}

export const checkTimerMinutes = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_TIMER_MINUTES ? value : null)

const sameAgent = (a: FollowAgent, b: FollowAgent): boolean => a.paneId === b.paneId && a.workspaceId === b.workspaceId

export const sameFollowAgent = sameAgent

const PR_WORDS: Record<PrEvent, string> = { merged: "is merged", green: "has green checks", red: "has red checks", conflicting: "conflicts", comments: "gets a new comment or review text", review: "is reviewed or a review is requested" }

// The page's one line: "After Ana finishes (success) → message Bob".
export function followUpLine(f: Pick<FollowUp, "after" | "when" | "to">): string {
  const to = f.to.kind === "lead" ? "lead" : f.to.name
  if (f.after.kind === "agent") return `After ${f.after.name} finishes${f.when === "any" ? "" : ` (${f.when})`} → message ${to}`
  if (f.after.kind === "timer") return `After ${f.after.minutes} min → message ${to}`
  if (f.after.kind === "pr") return `When PR #${f.after.pr} in ${f.after.repo} ${f.after.events.map((event) => PR_WORDS[event]).join(" or ")} → message ${to}`
  const verb = f.when === "any" ? "finishes" : f.when === "success" ? "succeeds" : "fails"
  return `After run ${f.after.runId} in ${f.after.repo} ${verb} → message ${to}`
}

const RESULTS: Record<FollowResult, string> = { sent: "sent", dropped: "dropped, other outcome", expired: "dropped, waited 7 days", failed: "not sent" }

export function followUpState(f: Pick<FollowUp, "finishedAt" | "result" | "held">): string {
  if (f.finishedAt === undefined || f.result === undefined) return f.held === "lead_paused" ? "held: lead paused" : "waiting"
  return RESULTS[f.result]
}

// Got6's message to the lead for a follow-up or a scheduled job. text: what the lead gets, whole; line: the short part
// the owner's chat shows.
export interface LeadNotice {
  text: string
  line: string
}

// The chat's line leaves out which checks fail; the whole text has them.
export function leadNotice(head: string, message: string): LeadNotice {
  return { text: `[${head}] ${message}`, line: head.replace(/; failing: .*\)$/s, ")") }
}

// What the lead is told when its follow-up fires (to the lead), or could not be kept.
// `line`: for a PR, the coded line that ended the wait ("ci: green #212 (3/3 checks)").
export function followUpNotice(f: Pick<FollowUp, "after" | "to" | "message">, outcome: FollowOutcome, line?: string): LeadNotice {
  if (f.after.kind === "pr") return leadNotice(`Follow-up: ${line ?? `PR #${f.after.pr} in ${f.after.repo}`}`, f.message)
  if (f.after.kind === "timer") return leadNotice(`Follow-up: ${f.after.minutes} min passed`, f.message)
  const what = f.after.kind === "agent" ? `${f.after.name} finished` : `run ${f.after.runId} in ${f.after.repo} finished`
  return leadNotice(`Follow-up: ${what}, ${outcome}`, f.message)
}

export function followUpDroppedNotice(f: Pick<FollowUp, "after" | "to">, why: string): LeadNotice {
  return leadNotice(`Follow-up dropped: ${followUpLine({ ...f, when: "any" })}`, `${why} Nothing was sent.`)
}
