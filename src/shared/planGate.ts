import type { PlanItem, PlanState, SpacePlan } from "./leadPlan.js"

// When a plan step waits, and on what. One rule for the server (the lead's notice, status) and the page. Pure.

const settled = (state: PlanState): boolean => state === "done" || state === "skipped"

// The first earlier step an open step waits on that is not done or skipped yet; null when nothing holds it.
export function planWaitsOn(plan: SpacePlan, item: PlanItem): string | null {
  if (item.state !== "open") return null
  return (item.after ?? []).find((name) => plan.items.some((other) => other.text === name && !settled(other.state))) ?? null
}

// An open gate step no earlier step holds back.
export function gateUnblocked(plan: SpacePlan, item: PlanItem): boolean {
  return item.gate === true && item.state === "open" && planWaitsOn(plan, item) === null
}

// The gate steps that are the owner's to answer now. One whose own agent is busy is not: that agent's work comes first.
export function waitingGates(plan: SpacePlan, busy: (paneId: string) => boolean): PlanItem[] {
  return plan.items.filter((item) => gateUnblocked(plan, item) && !(item.agent !== undefined && busy(item.agent)))
}
