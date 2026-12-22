import { readFile } from "node:fs/promises"
import path from "node:path"
import { expect, test } from "vitest"
import { checkPlanPr, prKey, MAX_PLAN_ITEMS, MAX_PLAN_TEXT, planText } from "../../src/shared/leadPlan.js"
import type { AgentLookup } from "../../src/server/lead/leadTools.js"
import { checkPlanItems } from "../../src/server/lead/planArgs.js"
import { createLeadPlans, LEAD_PLANS_FILE, openLeadPlans, parseLeadPlansFile } from "../../src/server/lead/leadPlans.js"
import { tickPlan } from "../../src/server/lead/planTick.js"
import { pendingFollowUps, withLeadQueueList, withPlanAndFollowUps } from "../../src/server/http/stateRoutes.js"
import type { FollowUp } from "../../src/shared/followUp.js"
import { tempDir } from "./tempDir.js"

const DAY = Date.parse("2026-12-17T10:00:00")

test("set replaces the whole plan, an empty list clears it, and a known step keeps its state and time", () => {
  const clock = { now: DAY }
  const plans = createLeadPlans(undefined, () => clock.now)
  plans.set("w1", [{ text: "#179 bars", pr: { repo: "a/b", number: 179 } }, { text: "CI" }])
  const first = plans.get("w1")
  expect(first?.items.map((item) => [item.text, item.state])).toEqual([["#179 bars", "open"], ["CI", "open"]])
  clock.now += 60_000
  plans.set("w1", [{ text: "#179 bars", done: true }, { text: "CI" }, { text: "merge" }])
  plans.set("w1", [{ text: "#179 bars" }, { text: "CI", done: true }])
  const second = plans.get("w1")
  expect(second?.items.map((item) => item.state)).toEqual(["done", "done"])
  expect(second?.items[0]?.at).toBe(first?.items[0]?.at)
  expect(second?.items[0]?.pr).toBeUndefined()
  plans.set("w1", [{ text: "CI", done: false }])
  expect(plans.get("w1")?.items[0]?.state).toBe("open")
  plans.set("w1", [])
  expect(plans.get("w1")).toBeNull()
  expect(plans.all()).toEqual({})
})

test("a plan from an earlier day is gone", () => {
  const clock = { now: Date.parse("2026-12-17T23:30:00") }
  const plans = createLeadPlans(undefined, () => clock.now)
  plans.set("w1", [{ text: "release" }])
  clock.now += 60 * 60_000
  expect(plans.get("w1")).toBeNull()
  expect(plans.all()).toEqual({})
})

test("steps are capped in number and length", () => {
  const plans = createLeadPlans(undefined, () => DAY)
  plans.set("w1", Array.from({ length: 20 }, (_, n) => ({ text: `s${n}` })))
  expect(plans.get("w1")?.items).toHaveLength(MAX_PLAN_ITEMS)
  expect(planText(`  a\n  b  ${"x".repeat(200)}`).length).toBe(MAX_PLAN_TEXT)
  expect(planText("  ")).toBe("")
})

test("the plan is saved on each change and comes back after a restart, minus other days", async () => {
  const dir = await tempDir("plans-")
  const plans = createLeadPlans(await openLeadPlans(dir), () => DAY)
  plans.set("w1", [{ text: "CI", agent: "w1:p1" }])
  plans.set("w2", [{ text: "old" }])
  await plans.saved()
  const raw = await readFile(path.join(dir, LEAD_PLANS_FILE), "utf8")
  expect(Object.keys(parseLeadPlansFile(raw))).toEqual(["w1", "w2"])
  const again = createLeadPlans(await openLeadPlans(dir), () => DAY)
  expect(again.get("w1")?.items[0]).toMatchObject({ text: "CI", agent: "w1:p1", state: "open" })
  const tomorrow = createLeadPlans(await openLeadPlans(dir), () => DAY + 24 * 3_600_000)
  expect(tomorrow.all()).toEqual({})
  expect(parseLeadPlansFile("not json")).toEqual({})
  expect(parseLeadPlansFile(JSON.stringify({ plans: { w1: { items: [{ text: "", state: "open", at: "x" }, { text: "ok", state: "weird", at: "x" }], updatedAt: "x" }, w2: 5 } }))).toEqual({})
})

const found = (paneId: string): AgentLookup => ({ ok: true, agent: { paneId, tabId: "t", workspaceId: "w1", name: "alpha", agentType: "claude", status: "idle", sessionId: null, cwd: "/x" }, space: "api" })
const find = (agent: unknown): AgentLookup => (agent === "alpha" ? found("w1:p1") : { ok: false, error: `No agent "${String(agent)}".` })

test("set_plan arguments are checked", () => {
  expect(checkPlanItems([], find)).toEqual({ ok: true, items: [] })
  expect(checkPlanItems([{ text: " #179 bars ", pr: "Org/Repo#179", agent: "alpha", done: true }, { text: "CI", pr: { repo: "a/b", number: 3 } }], find)).toEqual({
    ok: true,
    items: [{ text: "#179 bars", pr: { repo: "Org/Repo", number: 179 }, agent: "w1:p1", done: true }, { text: "CI", pr: { repo: "a/b", number: 3 } }],
  })
  for (const bad of ["no", [{}], [{ text: "  " }], [{ text: "x", pr: "nope" }], [{ text: "x", pr: "a/b#0" }], [{ text: "x", agent: "ghost" }], [{ text: "x", done: "yes" }], Array.from({ length: MAX_PLAN_ITEMS + 1 }, () => ({ text: "x" }))]) {
    expect(checkPlanItems(bad, find).ok).toBe(false)
  }
  expect(checkPlanPr("a/b#12")).toEqual({ repo: "a/b", number: 12 })
  expect(checkPlanPr("#12")).toBeNull()
})

test("auto-tick: a merged PR is done; an agent's finish is done or failed; only open steps move", () => {
  const at = "2026-12-17T09:00:00.000Z"
  const plan = {
    updatedAt: at,
    items: [
      { text: "a", state: "open" as const, at, pr: { repo: "Org/Repo", number: 1 } },
      { text: "b", state: "open" as const, at, agent: "w1:p1" },
      { text: "c", state: "open" as const, at, agent: "w1:p2" },
      { text: "d", state: "open" as const, at, agent: "w1:p3" },
      { text: "e", state: "failed" as const, at, pr: { repo: "org/repo", number: 1 } },
    ],
  }
  const seen: string[] = []
  const next = tickPlan(plan, new Set([prKey("org/repo", 1)]), (agent, since) => {
    seen.push(`${agent}@${since}`)
    return agent === "w1:p1" ? "success" : agent === "w1:p2" ? "failure" : null
  })
  expect(next?.items.map((item) => item.state)).toEqual(["done", "done", "failed", "open", "failed"])
  expect(next?.updatedAt).toBe(at)
  expect(seen).toEqual([`w1:p1@${at}`, `w1:p2@${at}`, `w1:p3@${at}`])
  expect(tickPlan(plan, new Set(), () => null)).toBeNull()
  expect(prKey("Org/Repo", 5)).toBe("org/repo#5")
})

test("the store ticks every plan and saves", () => {
  const plans = createLeadPlans(undefined, () => DAY)
  plans.set("w1", [{ text: "pr", pr: { repo: "o/r", number: 7 } }])
  plans.set("w2", [{ text: "job", agent: "w2:p1" }])
  plans.tick(new Set(["o/r#7"]), (agent) => (agent === "w2:p1" ? "failure" : null))
  expect(plans.get("w1")?.items[0]?.state).toBe("done")
  expect(plans.get("w2")?.items[0]?.state).toBe("failed")
})

test("the state shows each agent's whole queue, and the plan and waiting follow-ups per space", () => {
  const held = [
    { text: "One\nmore", at: "t1", sessionId: "s1" },
    { text: "x".repeat(300), at: "t2", sessionId: "s1" },
    { text: "other session", at: "t3", sessionId: "s0" },
  ]
  const agent = withLeadQueueList({ paneId: "p", sessionId: "s1" }, held)
  expect(agent.leadQueue).toHaveLength(2)
  expect(agent.leadQueue?.[0]).toEqual({ text: "One more", at: "t1" })
  expect(agent.leadQueue?.[1]?.text.length).toBe(120)
  expect(withLeadQueueList({ paneId: "p", sessionId: "s9" }, held)).not.toHaveProperty("leadQueue")
  const ana = { paneId: "w1:p1", workspaceId: "w1", name: "Ana", space: "api" }
  const mk = (id: string, extra: Partial<FollowUp>): FollowUp => ({ id, after: { kind: "agent", ...ana }, when: "success", to: { kind: "lead" }, message: "Check it.", createdAt: "t", ...extra })
  const waiting = pendingFollowUps([mk("a", {}), mk("b", { finishedAt: "t", result: "sent" }), mk("c", { held: "lead_paused" }), mk("d", { after: { kind: "run", repo: "o/r", runId: "9" } })])
  expect(waiting.get("w1")).toEqual([{ id: "a", line: "After Ana finishes (success) → message lead", message: "Check it." }, { id: "c", line: "After Ana finishes (success) → message lead", message: "Check it.", held: true }])
  expect(waiting.size).toBe(1)
  const plan = { items: [], updatedAt: "t" }
  expect(withPlanAndFollowUps({ id: "w1" }, plan, waiting.get("w1"))).toMatchObject({ plan, followUps: [{ id: "a" }, { id: "c" }] })
  expect(withPlanAndFollowUps({ id: "w2" }, undefined, undefined)).toEqual({ id: "w2" })
})

const idle = () => false

test("a gate step comes back once when it opens, also after a restart and a repeated set", async () => {
  const dir = await tempDir("plans-")
  const plans = createLeadPlans(await openLeadPlans(dir), () => DAY)
  const items = [{ text: "build", pr: { repo: "o/r", number: 7 } }, { text: "merge", gate: true, after: ["build"] }]
  plans.set("w1", items)
  expect(plans.gates("w1", idle)).toEqual([])
  expect(plans.takeGates("w1", idle)).toEqual([])
  plans.tick(new Set(["o/r#7"]), () => null)
  expect(plans.gates("w1", idle).map((item) => item.text)).toEqual(["merge"])
  expect(plans.takeGates("w1", idle).map((item) => item.text)).toEqual(["merge"])
  expect(plans.takeGates("w1", idle)).toEqual([])
  await plans.saved()
  const again = createLeadPlans(await openLeadPlans(dir), () => DAY)
  expect(again.takeGates("w1", idle)).toEqual([])
  expect(again.gates("w1", idle).map((item) => item.text)).toEqual(["merge"])
  // Set again, closed and opened again: still told.
  again.set("w1", [{ ...items[0]!, done: false }, items[1]!])
  expect(again.gates("w1", idle)).toEqual([])
  again.set("w1", [{ ...items[0]!, done: true }, items[1]!])
  expect(again.takeGates("w1", idle)).toEqual([])
})

test("a gate step open at set counts as told; one held by its busy agent does not", () => {
  const plans = createLeadPlans(undefined, () => DAY)
  const items = [{ text: "merge", gate: true, agent: "w1:p1" }]
  plans.set("w1", items, idle)
  expect(plans.gates("w1", idle)).toHaveLength(1)
  expect(plans.takeGates("w1", idle)).toEqual([])
  const busy = (paneId: string) => paneId === "w1:p1"
  plans.set("w2", items, busy)
  expect(plans.gates("w2", busy)).toEqual([])
  expect(plans.takeGates("w2", busy)).toEqual([])
  expect(plans.takeGates("w2", idle)).toHaveLength(1)
})

test("a waiting gate step goes with approve, skip, removal and the day's end", () => {
  const clock = { now: DAY }
  const plans = createLeadPlans(undefined, () => clock.now)
  const texts = () => plans.gates("w1", idle).map((item) => item.text)
  plans.set("w1", [{ text: "a", gate: true }, { text: "b", gate: true }, { text: "c", gate: true }, { text: "d", gate: true }])
  plans.mark("w1", "a", "approve")
  plans.mark("w1", "b", "skip")
  expect(texts()).toEqual(["c", "d"])
  plans.set("w1", [{ text: "d", gate: true }, { text: "build" }, { text: "e", gate: true, after: ["build"] }])
  expect(texts()).toEqual(["d"])
  plans.mark("w1", "build", "skip")
  clock.now += 24 * 3_600_000
  expect(texts()).toEqual([])
  expect(plans.takeGates("w1", idle)).toEqual([])
})
