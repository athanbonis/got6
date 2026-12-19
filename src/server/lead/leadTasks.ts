import { isRecord } from "../../shared/guards.js"
import { withoutHidden } from "../../shared/hiddenText.js"
import { checkPr, MAX_NAME_ARG } from "../../shared/leadDesk.js"

// Lead desk, rollout step 3: what send_task and ask_review take, the text they send and their rate limits. Agent-neutral.

export const MAX_TASK_TEXT = 4_000
export const MAX_REVIEW_NOTE = 1_000
export const MAX_REVIEW_REPORT = 4_000
// Sends per target agent in any 10 minutes. Per lead overall it is a runaway guard: reaching it pauses the lead.
export const SENDS_PER_AGENT = 20
export const SENDS_PER_LEAD = 60
export const SEND_WINDOW_MS = 10 * 60_000
const MAX_SENT_PREVIEW = 100

// The lead's refusal for an agent the owner marked "mine": readable, never messaged, ended or changed.
export function mineText(name: string): string {
  return `${name} is marked mine by the owner; put it on Decisions.`
}

export interface SendTaskInput {
  agent: string
  space: string | null
  text: string
  // A follow-up names the agent it was set for: sent only when it is still that agent.
  workspaceId?: string
  // The lead's word that this is a follow-up to an agent that finished its task; without it such a send is refused.
  followUp?: boolean
}

// What a review is about: a PR, or another agent's work.
export type ReviewAbout = { pr: string } | { agent: string }

export interface AskReviewInput {
  agent: string
  space: string | null
  about: ReviewAbout
  note: string
  // What the work should do; "" lets the reviewer take it from the PR or the commits.
  goal: string
  // The author's report, only when the lead chooses to pass it; "" keeps the review blind.
  authorReport: string
}

type Check<T> = { ok: true; input: T } | { ok: false; error: string }

function name(value: unknown): string | null {
  if (typeof value !== "string") return null
  const text = value.trim()
  return text === "" || text.length > MAX_NAME_ARG ? null : text
}

function optionalSpace(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null
  return name(value) ?? undefined
}

// Several lines kept; hidden characters dropped so the owner reads what the agent gets.
function body(value: unknown): string | null {
  return typeof value === "string" ? withoutHidden(value).trim() : null
}

export function checkSendTaskInput(args: unknown): Check<SendTaskInput> {
  if (!isRecord(args)) return { ok: false, error: "Arguments must be an object." }
  const agent = name(args.agent)
  if (agent === null) return { ok: false, error: "agent: the agent's pane id from status, or its name." }
  const space = optionalSpace(args.space)
  if (space === undefined) return { ok: false, error: `space: the space's name, at most ${MAX_NAME_ARG} characters.` }
  const text = body(args.text)
  if (text === null || text === "" || text.length > MAX_TASK_TEXT) return { ok: false, error: `text: the message, 1 to ${MAX_TASK_TEXT} characters.` }
  const followUp = args.follow_up
  if (followUp !== undefined && followUp !== null && typeof followUp !== "boolean") return { ok: false, error: "follow_up: true or false." }
  return { ok: true, input: { agent, space, text, ...(followUp === true ? { followUp: true } : {}) } }
}

// The one line a send to a finished agent gets without follow_up.
export function finishedText(name: string): string {
  return `${name} finished its task; start a fresh agent for new work, or pass follow_up: true for a follow-up.`
}

export function checkAgentTarget(args: unknown): Check<{ agent: string; space: string | null }> {
  if (!isRecord(args)) return { ok: false, error: "Arguments must be an object." }
  const agent = name(args.agent)
  if (agent === null) return { ok: false, error: "agent: the agent's pane id from status, or its name." }
  const space = optionalSpace(args.space)
  if (space === undefined) return { ok: false, error: `space: the space's name, at most ${MAX_NAME_ARG} characters.` }
  return { ok: true, input: { agent, space } }
}

export function checkAskReviewInput(args: unknown): Check<AskReviewInput> {
  if (!isRecord(args)) return { ok: false, error: "Arguments must be an object." }
  const agent = name(args.agent)
  if (agent === null) return { ok: false, error: "agent: the reviewer's pane id from status, or its name." }
  const space = optionalSpace(args.space)
  if (space === undefined) return { ok: false, error: `space: the reviewer's space name, at most ${MAX_NAME_ARG} characters.` }
  const pr = checkPr(args.about)
  const other = pr ? null : name(args.about)
  if (!pr && other === null) return { ok: false, error: "about: a PR as #12 or its GitHub URL, or the agent whose work to review." }
  const note = optionalBody(args.note)
  if (note === null || note.length > MAX_REVIEW_NOTE) return { ok: false, error: `note: at most ${MAX_REVIEW_NOTE} characters.` }
  const goal = optionalBody(args.goal)
  if (goal === null || goal.length > MAX_REVIEW_NOTE) return { ok: false, error: `goal: at most ${MAX_REVIEW_NOTE} characters.` }
  const authorReport = optionalBody(args.author_report)
  if (authorReport === null || authorReport.length > MAX_REVIEW_REPORT) return { ok: false, error: `author_report: at most ${MAX_REVIEW_REPORT} characters.` }
  return { ok: true, input: { agent, space, about: pr ? { pr } : { agent: other ?? "" }, note, goal, authorReport } }
}

function optionalBody(value: unknown): string | null {
  return value === undefined || value === null ? "" : body(value)
}

// The work to review, as found: a PR, or the agent, its space and its folder.
export type ReviewTarget = { pr: string } | { agent: string; space: string; folder: string }

export interface ReviewAsk {
  note: string
  goal: string
  authorReport: string
}

// Blind by default: the reviewer gets the work, its diff and the goal, never the author's conclusions unless the lead
// passes them, and then only after its own check.
export function reviewText(target: ReviewTarget, ask: ReviewAsk): string {
  const isPr = "pr" in target
  const what = isPr ? `PR ${target.pr}` : `the work of ${target.agent} in ${target.space}, in ${target.folder}`
  const diff = isPr ? "the PR's diff" : "its diff against its base branch"
  const goalFrom = isPr ? "the PR title and description" : "the branch's commits"
  const blind = ask.authorReport === ""
  return [
    `Please review ${what}.`,
    ask.goal === "" ? `No goal was given: take it from ${goalFrom}, and say in one line what you took it to be.` : `Goal: ${ask.goal}`,
    ask.note === "" ? null : ask.note,
    blind
      ? `Check it on your own: read the code and ${diff} against the goal. You don't get the author's report; don't go by the author's own claims about the result${isPr ? " in the PR description" : ""}.`
      : `Check it on your own first: read the code and ${diff} against the goal. Only then read the author's report below, and say where your view differs from it.`,
    "Don't change files or push. Reply with a verdict (ready or needs changes), up to 5 findings with file and line, and what you could not check.",
    blind ? null : `Author's report:\n${ask.authorReport}`,
  ]
    .filter((part) => part !== null)
    .join("\n\n")
}

// The message as the agent and its chat get it, marked as from the lead.
export function leadTaskText(leadName: string, text: string): string {
  return `${leadName} (lead): ${text}`
}

// The small line in the desk after a send.
export function sentLine(agent: string, space: string, text: string): string {
  const first = text.split("\n")[0]?.trim() ?? ""
  const shown = first.length > MAX_SENT_PREVIEW ? `${first.slice(0, MAX_SENT_PREVIEW - 1)}…` : first
  return `Sent to ${agent} in ${space}: "${shown}"`
}

// runaway: the lead's overall count is reached.
export type LimitCheck = { ok: true } | { ok: false; error: string; runaway?: true }

export interface SendLimiter {
  check(paneId: string): LimitCheck
  record(paneId: string): void
  // The owner resumed the lead after the runaway guard: the count starts again.
  reset(): void
}

// Kept in memory: a restart starts the count again.
export function createSendLimiter(now: () => number = Date.now): SendLimiter {
  let sends: { paneId: string; at: number }[] = []
  const recent = (): typeof sends => {
    const since = now() - SEND_WINDOW_MS
    sends = sends.filter((send) => send.at > since)
    return sends
  }
  return {
    check: (paneId) => {
      const kept = recent()
      if (kept.length >= SENDS_PER_LEAD) return { ok: false, error: `Runaway guard: ${SENDS_PER_LEAD} sends in 10 minutes. You are paused until the owner resumes you.`, runaway: true }
      if (kept.filter((send) => send.paneId === paneId).length >= SENDS_PER_AGENT) return { ok: false, error: `Limit reached: ${SENDS_PER_AGENT} sends to this agent in 10 minutes. Wait for its reply.` }
      return { ok: true }
    },
    record: (paneId) => {
      recent().push({ paneId, at: now() })
    },
    reset: () => {
      sends = []
    },
  }
}
