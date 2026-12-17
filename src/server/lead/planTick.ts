import type { FollowOutcome } from "../../shared/followUp.js"
import { planLine, planPrUrl, prKey, MAX_PLAN_RESULT, type PlanItem, type SpacePlan } from "../../shared/leadPlan.js"

// The lead's plan: which steps tick by themselves. Pure and agent-neutral.

// The plan with ticks applied (a gate step never ticks, a skipped one is not open): an open step whose PR merged is done; one whose agent finished since the step began is
// done (success) or failed (failure). null when nothing changed. Only open steps move; updatedAt stays.
// line: the agent's report line for a step that finished, shown as its result.
export function tickPlan(plan: SpacePlan, merged: ReadonlySet<string>, outcome: (agent: string, since: string) => FollowOutcome | null, line: (agent: string, since: string) => string | null = () => null): SpacePlan | null {
  let changed = false
  const items = plan.items.map((item): PlanItem => {
    if (item.state !== "open" || item.gate === true) return item
    if (item.pr && merged.has(prKey(item.pr.repo, item.pr.number))) {
      changed = true
      return { ...item, state: "done", result: { label: `#${item.pr.number} merged`, url: planPrUrl(item.pr.repo, item.pr.number) } }
    }
    const result = item.agent === undefined ? null : outcome(item.agent, item.at)
    if (result === null) return item
    changed = true
    const report = item.agent === undefined ? "" : planLine(line(item.agent, item.at), MAX_PLAN_RESULT)
    return { ...item, state: result === "success" ? "done" : "failed", ...(report === "" ? {} : { result: { label: report } }) }
  })
  return changed ? { ...plan, items } : null
}
