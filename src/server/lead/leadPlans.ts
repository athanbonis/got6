import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import type { FollowOutcome } from "../../shared/followUp.js"
import { MAX_PLAN_ITEMS, parsePlan, type PlanItem, type SpacePlan } from "../../shared/leadPlan.js"
import { waitingGates } from "../../shared/planGate.js"
import { readOptional, writeAtomically } from "../core/folders.js"
import { tickPlan } from "./planTick.js"

// Lead desk: the lead's plan per space, lead-plans.json in the data folder. A plan from an earlier local day is gone.
// Agent-neutral.

export const LEAD_PLANS_FILE = "lead-plans.json"

export type PlanInput = Omit<PlanItem, "at" | "state" | "result" | "ownerEdited" | "gateTold"> & { done?: boolean }

export interface LeadPlans {
  // Replaces the space's plan; an empty list clears it. A step the plan already had (same text) keeps its time and, unless done is given, its state.
  // A gate step already the owner's to answer counts as told: the lead just set it. busy: whether an agent (pane id) is at work.
  set(space: string, items: readonly PlanInput[], busy?: (paneId: string) => boolean): void
  // The space's gate steps that wait on the owner now.
  gates(space: string, busy: (paneId: string) => boolean): PlanItem[]
  // Those the lead was not told of yet, marked told and saved: each step comes back once, also after a restart.
  takeGates(space: string, busy: (paneId: string) => boolean): PlanItem[]
  // The owner's action on a step (found by its text): skip an open step, approve an open gate step (done). The step stays as the owner set it when the lead sets the plan again.
  mark(space: string, text: string, action: PlanMark): PlanChange
  // Today's plan; null when none.
  get(space: string): SpacePlan | null
  // Merged PRs ("owner/repo#n", lower case) and agent finishes tick steps.
  tick(merged: ReadonlySet<string>, outcome: (agent: string, since: string) => FollowOutcome | null, line?: (agent: string, since: string) => string | null): void
  // Every plan of today, by space id.
  all(): Record<string, SpacePlan>
  saved(): Promise<void>
}

export type PlanMark = "skip" | "approve"

export type PlanChange = { ok: true; plan: SpacePlan } | { ok: false; error: "no_plan" | "no_step" | "not_open" | "not_gate" }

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
  const gates = (space: string, busy: (paneId: string) => boolean): PlanItem[] => {
    prune()
    const plan = plans.get(space)
    return plan === undefined ? [] : waitingGates(plan, busy)
  }
  // The space's untold waiting gate steps, marked told in the plan; the caller saves.
  const markTold = (space: string, busy: (paneId: string) => boolean): PlanItem[] => {
    const fresh = gates(space, busy).filter((item) => item.gateTold !== true)
    const plan = plans.get(space)
    if (plan !== undefined && fresh.length > 0) plans.set(space, { ...plan, items: plan.items.map((item) => (fresh.includes(item) ? { ...item, gateTold: true } : item)) })
    return fresh
  }
  return {
    set: (space, items, busy = () => false) => {
      prune()
      const before = plans.get(space)?.items ?? []
      const at = new Date(now()).toISOString()
      const next = items.slice(0, MAX_PLAN_ITEMS).map((input): PlanItem => {
        const { done, ...rest } = input
        const old = before.find((item) => item.text === input.text)
        // A step the owner set aside or approved stays so, whatever the lead says.
        const kept = old?.ownerEdited === true
        const state = kept ? old.state : done === true ? "done" : done === false ? "open" : (old?.state === "skipped" ? "open" : (old?.state ?? "open"))
        return { ...rest, state, at: old?.at ?? at, ...(old?.result && state === old.state ? { result: old.result } : {}), ...(kept ? { ownerEdited: true } : {}), ...(old?.gateTold === true && input.gate === true ? { gateTold: true } : {}) }
      })
      if (next.length === 0) plans.delete(space)
      else plans.set(space, { items: next, updatedAt: at })
      markTold(space, busy)
      save()
    },
    gates,
    takeGates: (space, busy) => {
      const fresh = markTold(space, busy)
      if (fresh.length > 0) save()
      return fresh
    },
    mark: (space, text, action) => {
      prune()
      const plan = plans.get(space)
      if (!plan) return { ok: false, error: "no_plan" }
      const index = plan.items.findIndex((item) => item.text === text)
      const item = plan.items[index]
      if (!item) return { ok: false, error: "no_step" }
      if (item.state !== "open") return { ok: false, error: "not_open" }
      if (action === "approve" && item.gate !== true) return { ok: false, error: "not_gate" }
      const changed: PlanItem = action === "skip" ? { ...item, state: "skipped", ownerEdited: true } : { ...item, state: "done", result: { label: "You approved" }, ownerEdited: true }
      const next = { ...plan, items: plan.items.map((one, at) => (at === index ? changed : one)) }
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
