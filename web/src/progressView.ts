import type { PlanState, SpacePlan } from "../../src/shared/leadPlan.js"
import type { Space } from "../../src/shared/types.js"

// The lead's plan as rows, its one-line summary, and the plan actions' texts. Pure, so the components only draw it.

// The space's GitHub repo ("owner/repo"): from the plan's PRs, then attached repos, then its links; null when none shows.
export function spaceRepo(space: Pick<Space, "plan" | "attachedRepos" | "links" | "autoLinks">): string | null {
  const planned = space.plan?.items.find((item) => item.pr !== undefined)?.pr?.repo
  if (planned !== undefined) return planned
  const attached = space.attachedRepos?.find((repo) => repo.github !== undefined)?.github
  if (attached !== undefined) return attached
  for (const link of [...space.links, ...(space.autoLinks ?? [])]) {
    const found = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:pull|issues|actions)\//.exec(link.url)
    if (found) return found[1] ?? null
  }
  return null
}

export interface StepRow {
  key: string
  text: string
  state: PlanState
  // The first open step that is not waiting on another: where the plan is now.
  current: boolean
  why: string | null
  result: { label: string; url: string | null } | null
  // The first earlier step it waits on that is not done or skipped yet; derived here, never stored.
  waitingOn: string | null
  // A gate step nothing else holds back: it needs the owner's OK.
  needsOk: boolean
}

const settled = (state: PlanState): boolean => state === "done" || state === "skipped"

// The plan as steps to draw: blocked and needs-OK worked out from `after` and `gate`. Empty without a plan.
export function stepRows(plan: SpacePlan | undefined): StepRow[] {
  if (plan === undefined) return []
  const waiting = (item: SpacePlan["items"][number]): string | null => (item.state === "open" ? ((item.after ?? []).find((name) => plan.items.some((other) => other.text === name && !settled(other.state))) ?? null) : null)
  const now = plan.items.findIndex((item) => item.state === "open" && waiting(item) === null)
  return plan.items.map((item, index) => {
    const waitingOn = waiting(item)
    return {
      key: `${index}:${item.text}`,
      text: item.text,
      state: item.state,
      current: index === now,
      why: item.why ?? null,
      result: item.result ? { label: item.result.label, url: item.result.url ?? null } : null,
      waitingOn,
      needsOk: item.gate === true && item.state === "open" && waitingOn === null,
    }
  })
}

export interface PlanSummary {
  done: number
  // Without skipped steps.
  total: number
  // The step in hand: "CI"; "your OK" when only a gate is left; null when nothing is open.
  now: string | null
  // "3/7 · now: CI"
  line: string
}

// The compact line for the space list.
export function planSummary(plan: SpacePlan | undefined): PlanSummary | null {
  if (plan === undefined || plan.items.length === 0) return null
  const rows = stepRows(plan)
  const done = rows.filter((row) => row.state === "done").length
  const total = rows.filter((row) => row.state !== "skipped").length
  const current = rows.find((row) => row.current)
  const now = current ? (current.needsOk ? `${current.text} (your OK)` : current.text) : (rows.find((row) => row.state === "open")?.text ?? null)
  return { done, total, now, line: now === null ? `${done}/${total} · done` : `${done}/${total} · now: ${now}` }
}

// What a refused plan action says; the plan is shown again from the server anyway.
export function planErrorText(code: string): string {
  if (code === "no_step" || code === "no_plan") return "The lead changed the plan. It shows again now."
  if (code === "not_open" || code === "not_skipped" || code === "not_gate") return "That step already changed."
  if (code === "network") return "No answer from Got6."
  return "Could not do that."
}

// What "Ask why" puts in the box to the lead.
export const whyText = (step: string): string => `Why ${step}?`
