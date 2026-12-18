import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import type { FollowOutcome } from "../../shared/followUp.js"
import { MAX_PLAN_ITEMS, parsePlan, type PlanItem, type SpacePlan } from "../../shared/leadPlan.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import { tickPlan } from "./planTick.js"

// Lead desk: the lead's plan per space, lead-plans.json in the data folder. A plan from an earlier local day is gone.
// Agent-neutral.

export const LEAD_PLANS_FILE = "lead-plans.json"

export type PlanInput = Omit<PlanItem, "at" | "state" | "result" | "ownerEdited"> & { done?: boolean }

export interface LeadPlans {
  // Replaces the space's plan; an empty list clears it. A step the plan already had (same text) keeps its time and, unless done is given, its state.
  set(space: string, items: readonly PlanInput[]): void
  // The owner's action on a step (found by its text): skip an open step, unskip a skipped one, approve an open gate step (done). The step stays as the owner set it when the lead sets the plan again.
  mark(space: string, text: string, action: PlanMark): PlanChange
  // The owner moves a step one place up or down; the lead's later plans keep that order.
  reorder(space: string, text: string, direction: "up" | "down"): PlanChange
  // Today's plan; null when none.
  get(space: string): SpacePlan | null
  // Merged PRs ("owner/repo#n", lower case) and agent finishes tick steps.
  tick(merged: ReadonlySet<string>, outcome: (agent: string, since: string) => FollowOutcome | null, line?: (agent: string, since: string) => string | null): void
  // Every plan of today, by space id.
  all(): Record<string, SpacePlan>
  saved(): Promise<void>
}

export type PlanMark = "skip" | "unskip" | "approve"

export type PlanChange = { ok: true; plan: SpacePlan } | { ok: false; error: "no_plan" | "no_step" | "not_open" | "not_skipped" | "not_gate" | "at_end" }

export interface LeadPlansStore {
  initial: Readonly<Record<string, SpacePlan>>
  save: (plans: Readonly<Record<string, SpacePlan>>) => Promise<void>
}

// Each bad plan is left out.
export function parseLeadPlans(value: unknown): Record<string, SpacePlan> {
  if (!isRecord(value) || !isRecord(value.plans)) return {}
  const out: Record<string, SpacePlan> = {}
  for (const [space, raw] of Object.entries(value.plans)) {
    const plan = parsePlan(raw)
    if (plan && plan.items.length > 0) out[space] = plan
  }
  return out
}

export function parseLeadPlansFile(raw: string | null): Record<string, SpacePlan> {
  try {
    return parseLeadPlans(JSON.parse(raw ?? ""))
  } catch {
    return {}
  }
}

// The owner ordered this plan: steps it already had keep that order; new steps follow, in the lead's order.
function ownerOrder(before: readonly PlanItem[], next: readonly PlanItem[]): PlanItem[] {
  const kept = before.flatMap((old) => next.filter((item) => item.text === old.text))
  return [...kept, ...next.filter((item) => !before.some((old) => old.text === item.text))]
}

const sameDay = (a: string, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString()

export function createLeadPlans(store: LeadPlansStore | undefined, now: () => number = Date.now): LeadPlans {
  const plans = new Map<string, SpacePlan>(Object.entries(store?.initial ?? {}))
  let writing: Promise<void> = Promise.resolve()
  const save = (): void => {
    if (store) writing = store.save(Object.fromEntries(plans)).catch(() => undefined)
  }
  // Plans of an earlier day are dropped wherever they are looked at.
  const prune = (): void => {
    let gone = false
    for (const [space, plan] of plans) {
      if (!sameDay(plan.updatedAt, now())) {
        plans.delete(space)
        gone = true
      }
    }
    if (gone) save()
  }
  return {
    set: (space, items) => {
      prune()
      const before = plans.get(space)?.items ?? []
      const at = new Date(now()).toISOString()
      const next = items.slice(0, MAX_PLAN_ITEMS).map((input): PlanItem => {
        const { done, ...rest } = input
        const old = before.find((item) => item.text === input.text)
        // A step the owner set aside or approved stays so, whatever the lead says.
        const kept = old?.ownerEdited === true
        const state = kept ? old.state : done === true ? "done" : done === false ? "open" : (old?.state === "skipped" ? "open" : (old?.state ?? "open"))
        return { ...rest, state, at: old?.at ?? at, ...(old?.result && state === old.state ? { result: old.result } : {}), ...(kept ? { ownerEdited: true } : {}) }
      })
      const ownerOrdered = plans.get(space)?.ownerOrdered === true
      const ordered = ownerOrdered ? ownerOrder(before, next) : next
      if (next.length === 0) plans.delete(space)
      else plans.set(space, { items: ordered, updatedAt: at, ...(ownerOrdered ? { ownerOrdered: true } : {}) })
      save()
    },
    mark: (space, text, action) => {
      prune()
      const plan = plans.get(space)
      if (!plan) return { ok: false, error: "no_plan" }
      const index = plan.items.findIndex((item) => item.text === text)
      const item = plan.items[index]
      if (!item) return { ok: false, error: "no_step" }
      if (action === "unskip" && item.state !== "skipped") return { ok: false, error: "not_skipped" }
      if (action !== "unskip" && item.state !== "open") return { ok: false, error: "not_open" }
      if (action === "approve" && item.gate !== true) return { ok: false, error: "not_gate" }
      // Unskip hands the step back to the lead; skip and approve stay the owner's.
      const { ownerEdited: _was, ...rest } = item
      const changed: PlanItem = action === "unskip" ? { ...rest, state: "open" } : action === "skip" ? { ...rest, state: "skipped", ownerEdited: true } : { ...rest, state: "done", result: { label: "You approved" }, ownerEdited: true }
      const next = { ...plan, items: plan.items.map((one, at) => (at === index ? changed : one)) }
      plans.set(space, next)
      save()
      return { ok: true, plan: next }
    },
    reorder: (space, text, direction) => {
      prune()
      const plan = plans.get(space)
      if (!plan) return { ok: false, error: "no_plan" }
      const index = plan.items.findIndex((item) => item.text === text)
      if (index < 0) return { ok: false, error: "no_step" }
      const other = direction === "up" ? index - 1 : index + 1
      if (other < 0 || other >= plan.items.length) return { ok: false, error: "at_end" }
      const items = [...plan.items]
      ;[items[index], items[other]] = [items[other] as PlanItem, items[index] as PlanItem]
      const next = { ...plan, items, ownerOrdered: true }
      plans.set(space, next)
      save()
      return { ok: true, plan: next }
    },
    get: (space) => {
      prune()
      return plans.get(space) ?? null
    },
    tick: (merged, outcome, line) => {
      prune()
      let changed = false
      for (const [space, plan] of plans) {
        const next = tickPlan(plan, merged, outcome, line)
        if (next === null) continue
        plans.set(space, next)
        changed = true
      }
      if (changed) save()
    },
    all: () => {
      prune()
      return Object.fromEntries(plans)
    },
    saved: () => writing,
  }
}

export async function openLeadPlans(dir: string): Promise<LeadPlansStore> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, LEAD_PLANS_FILE)
  const initial = parseLeadPlansFile(await readOptional(file))
  let queue: Promise<void> = Promise.resolve()
  return {
    initial,
    // In order, one at a time; a failed write is dropped (the next save carries everything).
    save: (plans) => {
      queue = queue.then(() => writeAtomically(file, JSON.stringify({ version: 1, plans }, null, 2))).then(() => undefined, () => undefined)
      return queue
    },
  }
}
