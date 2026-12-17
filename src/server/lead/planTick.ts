import type { FollowOutcome } from "../../shared/followUp.js"
import { prKey, type PlanItem, type SpacePlan } from "../../shared/leadPlan.js"

// The lead's plan: which steps tick by themselves. Pure and agent-neutral.

// The plan with ticks applied: an open step whose PR merged is done; one whose agent finished since the step began is
// done (success) or failed (failure). null when nothing changed. Only open steps move; updatedAt stays.
export function tickPlan(plan: SpacePlan, merged: ReadonlySet<string>, outcome: (agent: string, since: string) => FollowOutcome | null): SpacePlan | null {
  let changed = false
  const items = plan.items.map((item): PlanItem => {
    if (item.state !== "open") return item
    if (item.pr && merged.has(prKey(item.pr.repo, item.pr.number))) {
      changed = true
      return { ...item, state: "done" }
    }
    const result = item.agent === undefined ? null : outcome(item.agent, item.at)
    if (result === null) return item
    changed = true
    return { ...item, state: result === "success" ? "done" : "failed" }
  })
  return changed ? { ...plan, items } : null
}
