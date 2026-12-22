import type { PlanItem } from "../../shared/leadPlan.js"

// The owner's actions on the lead's plan: which are known, and the short lines the lead is told. Pure.

export const PLAN_ACTIONS = ["approve", "skip"] as const
export type PlanAction = (typeof PLAN_ACTIONS)[number]

export const isPlanAction = (value: unknown): value is PlanAction => PLAN_ACTIONS.some((action) => action === value)

// "Owner skipped "CI" in api's plan." One line; set_plan keeps what the owner did.
export function planActionLine(action: PlanAction, step: Pick<PlanItem, "text" | "gate">, space: string): string {
  const what = `"${step.text}" in ${space}'s plan`
  if (action === "approve") return `Owner approved ${what}.`
  return step.gate === true ? `Owner said not now to ${what}; it is skipped.` : `Owner skipped ${what}.`
}

// A gate step became the owner's to answer.
export function planGateLine(step: Pick<PlanItem, "text">, space: string): string {
  return `"${step.text}" in ${space}'s plan now waits on the owner's OK (Approve or Not now in the project panel).`
}
