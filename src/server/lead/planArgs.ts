import { isRecord } from "../../shared/guards.js"
import { checkPlanPr, MAX_PLAN_ITEMS, planText } from "../../shared/leadPlan.js"
import type { AgentLookup } from "./leadTools.js"
import type { PlanInput } from "./leadPlans.js"

// set_plan's arguments, checked; agents named as Got6 knows them. Pure.

export type PlanCheck = { ok: true; items: PlanInput[] } | { ok: false; error: string }

export function checkPlanItems(raw: unknown, find: (agent: unknown) => AgentLookup): PlanCheck {
  if (!Array.isArray(raw)) return { ok: false, error: "items: a list (an empty list clears the plan)." }
  if (raw.length > MAX_PLAN_ITEMS) return { ok: false, error: `items: at most ${MAX_PLAN_ITEMS} steps.` }
  const items: PlanInput[] = []
  for (const [n, one] of raw.entries()) {
    const item = isRecord(one) ? one : {}
    const text = planText(item.text)
    if (text === "") return { ok: false, error: `items[${n}].text: a short step, like "#179 bars".` }
    const input: PlanInput = { text }
    if (item.pr !== undefined && item.pr !== null && item.pr !== "") {
      const pr = checkPlanPr(item.pr)
      if (pr === null) return { ok: false, error: `items[${n}].pr: owner/repo#number.` }
      input.pr = pr
    }
    if (item.agent !== undefined && item.agent !== null && item.agent !== "") {
      const found = find(item.agent)
      if (!found.ok) return found
      input.agent = found.agent.paneId
    }
    if (item.done !== undefined && item.done !== null) {
      if (typeof item.done !== "boolean") return { ok: false, error: `items[${n}].done: true or false.` }
      input.done = item.done
    }
    items.push(input)
  }
  return { ok: true, items }
}
