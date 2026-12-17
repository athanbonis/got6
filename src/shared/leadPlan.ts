import { isRecord } from "./guards.js"

// Lead desk: the lead's ordered plan for a space, shown on the space's Progress tab. Types and pure checks, shared by the
// server and the page.

export const MAX_PLAN_ITEMS = 12
export const MAX_PLAN_TEXT = 60

export type PlanState = "open" | "done" | "failed"

export interface PlanItem {
  // Short, one line.
  text: string
  // The pull request this step is about; it is ticked done when that PR merges.
  pr?: { repo: string; number: number }
  // The agent (pane id) doing this step; ticked done or failed when its job finishes.
  agent?: string
  state: PlanState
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
const STATES: readonly PlanState[] = ["open", "done", "failed"]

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
    return [{ text, state, at: raw.at, ...(pr ? { pr } : {}), ...(typeof raw.agent === "string" && raw.agent !== "" ? { agent: raw.agent } : {}) }]
  })
  return { items: items.slice(0, MAX_PLAN_ITEMS), updatedAt: value.updatedAt }
}
