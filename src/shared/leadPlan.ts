import { isRecord } from "./guards.js"

// Lead desk: the lead's ordered plan for a space, shown on the space's Progress tab. Types and pure checks, shared by the
// server and the page.

export const MAX_PLAN_ITEMS = 12
export const MAX_PLAN_TEXT = 60

export const MAX_PLAN_WHY = 140
export const MAX_PLAN_EST = 12
export const MAX_PLAN_BRANCH = 80
export const MAX_PLAN_RESULT = 80

// skipped: the owner (or the lead) set it aside; it counts as neither done nor failed and never ticks by itself.
export type PlanState = "open" | "done" | "failed" | "skipped"

// What a step came to, set by Got6 when it ticks: a merged PR (with its link) or an agent's report line.
export interface PlanResult {
  label: string
  url?: string
}

export interface PlanItem {
  // Short, one line.
  text: string
  // The pull request this step is about; it is ticked done when that PR merges.
  pr?: { repo: string; number: number }
  // The agent (pane id) doing this step; ticked done or failed when its job finishes.
  agent?: string
  state: PlanState
  // Why this step, one line (the owner's "Ask why" starts from it).
  why?: string
  // How long it should take, in minutes.
  est?: string
  // Texts of earlier steps this one waits on; "blocked" is worked out when shown, never stored.
  after?: string[]
  // The branch this step works on.
  branch?: string
  // Needs the owner's OK: it never ticks by itself; Approve marks it done.
  gate?: boolean
  // Set by the tick when the step finishes.
  result?: PlanResult
  // The owner changed this step's state (skip, approve): a new set_plan keeps it, for a step with the same text.
  ownerEdited?: boolean
  // The lead knows this gate step waits on the owner (told, or it was open when the lead set it), so it is never told again.
  gateTold?: boolean
  // When this step entered the plan; an agent's finish counts only after it.
  at: string
}

export interface SpacePlan {
  items: PlanItem[]
  updatedAt: string
}

// A PR as the plan and the merge check name it: "owner/repo#number", lower case.
export const prKey = (repo: string, number: number): string => `${repo.toLowerCase()}#${number}`

const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/
const STATES: readonly PlanState[] = ["open", "done", "failed", "skipped"]

export const planPrUrl = (repo: string, number: number): string => `https://github.com/${repo}/pull/${number}`

// A short one-line field, trimmed and capped; "" when nothing is left.
export function planLine(value: unknown, max: number): string {
  const line = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : ""
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

// The estimate: short free text such as "~6 min" or "2 days", one line, at most MAX_PLAN_EST characters; null when it is not one.
export function checkPlanEst(value: unknown): string | null {
  if (typeof value !== "string") return null
  const line = value.replace(/\s+/g, " ").trim()
  return line.length > 0 && line.length <= MAX_PLAN_EST ? line : null
}

// "https://..." only; null otherwise.
const planUrl = (value: unknown): string | null => (typeof value === "string" && /^https:\/\/[^\s]{1,300}$/.test(value) ? value : null)

export function parsePlanResult(value: unknown): PlanResult | null {
  if (!isRecord(value)) return null
  const label = planLine(value.label, MAX_PLAN_RESULT)
  if (label === "") return null
  const url = planUrl(value.url)
  return { label, ...(url === null ? {} : { url }) }
}

// The optional fields of a step, each checked; a bad one is left out.
export function planExtras(raw: Record<string, unknown>): Partial<PlanItem> {
  const why = planLine(raw.why, MAX_PLAN_WHY)
  const est = checkPlanEst(raw.est)
  const after = Array.isArray(raw.after) ? raw.after.map(planText).filter((text) => text !== "").slice(0, MAX_PLAN_ITEMS) : []
  const branch = planLine(raw.branch, MAX_PLAN_BRANCH)
  const result = raw.result === undefined ? null : parsePlanResult(raw.result)
  return {
    ...(why === "" ? {} : { why }),
    ...(est === null ? {} : { est }),
    ...(after.length === 0 ? {} : { after }),
    ...(branch === "" ? {} : { branch }),
    ...(raw.gate === true ? { gate: true } : {}),
    ...(result === null ? {} : { result }),
    ...(raw.ownerEdited === true ? { ownerEdited: true } : {}),
    ...(raw.gateTold === true ? { gateTold: true } : {}),
  }
}

// One line, trimmed, capped; "" when nothing is left.
export function planText(value: unknown): string {
  const line = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : ""
  return line.length > MAX_PLAN_TEXT ? `${line.slice(0, MAX_PLAN_TEXT - 1)}…` : line
}

// "owner/repo#12" or { repo, number }; null when it is neither.
export function checkPlanPr(value: unknown): { repo: string; number: number } | null {
  let repo: unknown
  let number: unknown
  if (typeof value === "string") {
    const at = value.trim().lastIndexOf("#")
    repo = value.trim().slice(0, Math.max(at, 0))
    number = at < 0 ? "" : value.trim().slice(at + 1)
  } else if (isRecord(value)) {
    repo = value.repo
    number = value.number
  } else return null
  const n = typeof number === "number" ? number : typeof number === "string" && /^\d{1,9}$/.test(number) ? Number(number) : 0
  return typeof repo === "string" && REPO.test(repo.trim()) && Number.isSafeInteger(n) && n > 0 ? { repo: repo.trim(), number: n } : null
}

// A plan read from disk; a bad item is left out, a bad plan is null.
export function parsePlan(value: unknown): SpacePlan | null {
  if (!isRecord(value) || typeof value.updatedAt !== "string" || !Array.isArray(value.items)) return null
  const items = value.items.flatMap((raw): PlanItem[] => {
    if (!isRecord(raw) || typeof raw.at !== "string") return []
    const text = planText(raw.text)
    const state = STATES.find((one) => one === raw.state)
    if (text === "" || state === undefined) return []
    const pr = raw.pr === undefined ? null : checkPlanPr(raw.pr)
    return [{ text, state, at: raw.at, ...(pr ? { pr } : {}), ...(typeof raw.agent === "string" && raw.agent !== "" ? { agent: raw.agent } : {}), ...planExtras(raw) }]
  })
  return { items: items.slice(0, MAX_PLAN_ITEMS), updatedAt: value.updatedAt }
}
