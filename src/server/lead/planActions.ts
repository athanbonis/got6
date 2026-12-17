import type { PlanItem } from "../../shared/leadPlan.js"

// The owner's actions on the lead's plan: which are known, and the one short line the lead is told. Pure.

export const PLAN_ACTIONS = ["approve", "skip", "unskip", "up", "down"] as const
export type PlanAction = (typeof PLAN_ACTIONS)[number]

export const isPlanAction = (value: unknown): value is PlanAction => PLAN_ACTIONS.some((action) => action === value)

// "Owner skipped "CI" in api's plan." One line; set_plan keeps what the owner did.
export function planActionLine(action: PlanAction, step: Pick<PlanItem, "text" | "gate">, space: string): string {
  const what = `"${step.text}" in ${space}'s plan`
  if (action === "approve") return `Owner approved ${what}.`
  if (action === "skip") return step.gate === true ? `Owner said not now to ${what}; it is skipped.` : `Owner skipped ${what}.`
  if (action === "unskip") return `Owner put ${what} back.`
  return `Owner moved ${what} ${action}.`
}
