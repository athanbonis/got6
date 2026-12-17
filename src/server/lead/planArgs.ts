import { isRecord } from "../../shared/guards.js"
import { checkPlanEst, checkPlanPr, MAX_PLAN_BRANCH, MAX_PLAN_EST, MAX_PLAN_ITEMS, MAX_PLAN_WHY, planLine, planText } from "../../shared/leadPlan.js"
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
    const extras = checkExtras(item, n, items.map((earlier) => earlier.text))
    if (typeof extras === "string") return { ok: false, error: extras }
    Object.assign(input, extras)
    items.push(input)
  }
  return { ok: true, items }
}

// why, est, after, branch and gate of one step; an error text when one is bad. earlier: the texts of the steps before it.
function checkExtras(item: Record<string, unknown>, n: number, earlier: readonly string[]): Partial<PlanInput> | string {
  const out: Partial<PlanInput> = {}
  const given = (key: string): boolean => item[key] !== undefined && item[key] !== null && item[key] !== ""
  if (given("why")) {
    if (typeof item.why !== "string") return `items[${n}].why: a short line.`
    if (item.why.trim().length > MAX_PLAN_WHY) return `items[${n}].why: at most ${MAX_PLAN_WHY} characters.`
    out.why = planLine(item.why, MAX_PLAN_WHY)
  }
  if (given("est")) {
    const est = checkPlanEst(item.est)
    if (est === null) return `items[${n}].est: short text of at most ${MAX_PLAN_EST} characters, like "~6 min" or "2 days".`
    out.est = est
  }
  if (given("branch")) {
    if (typeof item.branch !== "string" || item.branch.trim().length > MAX_PLAN_BRANCH) return `items[${n}].branch: a branch name, at most ${MAX_PLAN_BRANCH} characters.`
    out.branch = planLine(item.branch, MAX_PLAN_BRANCH)
  }
  if (given("gate")) {
    if (typeof item.gate !== "boolean") return `items[${n}].gate: true or false.`
    if (item.gate) out.gate = true
  }
  if (given("after")) {
    if (!Array.isArray(item.after)) return `items[${n}].after: a list of earlier steps' texts.`
    const names = item.after.map(planText)
    const missing = names.find((name) => !earlier.includes(name))
    if (missing !== undefined) return `items[${n}].after: "${missing === "" ? "?" : missing}" is not an earlier step; use the exact text of a step listed before this one.`
    if (names.length > 0) out.after = names
  }
  return out
}
