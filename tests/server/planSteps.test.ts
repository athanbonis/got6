import { expect, test } from "vitest"
import { parsePlan, planExtras, type SpacePlan } from "../../src/shared/leadPlan.js"
import { checkPlanItems } from "../../src/server/lead/planArgs.js"
import { createLeadPlans } from "../../src/server/lead/leadPlans.js"
import { tickPlan } from "../../src/server/lead/planTick.js"
import { agentReportLine } from "../../src/server/lead/followUpWatch.js"
import type { Message } from "../../src/shared/types.js"

// Richer plan steps: why, est, after, branch, gate, result, and the fourth state "skipped".

const DAY = Date.parse("2026-12-17T10:00:00")
const AT = "2026-12-17T09:00:00.000Z"
const nobody = (agent: unknown) => ({ ok: false as const, error: `No agent "${String(agent)}".` })

test("an old plan still parses; the new fields are read and bad ones dropped", () => {
  const old = { updatedAt: AT, items: [{ text: "CI", state: "open", at: AT }] }
  expect(parsePlan(old)).toEqual({ updatedAt: AT, items: [{ text: "CI", state: "open", at: AT }] })
  const rich = parsePlan({
    updatedAt: AT,
    ownerOrdered: true,
    items: [{ text: "CI", state: "skipped", at: AT, why: "  proof\nof green ", est: " ~6   min ", after: ["a", "", 3], branch: "b", gate: true, result: { label: "Merged", url: "https://x.y/1" }, ownerEdited: true }, { text: "z", state: "open", at: AT, est: "far too long for it", gate: "yes", result: { label: "" } }],
  })
  expect(rich?.ownerOrdered).toBe(true)
  expect(rich?.items[0]).toEqual({ text: "CI", state: "skipped", at: AT, why: "proof of green", est: "~6 min", after: ["a"], branch: "b", gate: true, result: { label: "Merged", url: "https://x.y/1" }, ownerEdited: true })
  expect(rich?.items[1]).toEqual({ text: "z", state: "open", at: AT })
  expect(planExtras({ result: { label: "x", url: "javascript:alert(1)" } }).result).toEqual({ label: "x" })
})

test("set_plan takes why, est, after, branch and gate, and says what is wrong", () => {
  const ok = checkPlanItems([{ text: "CI", why: "Green is the proof.", est: "~6 min", branch: "usage-7day" }, { text: "merge", gate: true, after: ["CI"] }], nobody)
  expect(ok).toEqual({ ok: true, items: [{ text: "CI", why: "Green is the proof.", est: "~6 min", branch: "usage-7day" }, { text: "merge", gate: true, after: ["CI"] }] })
  const bad = (item: object, part: string) => {
    const out = checkPlanItems([{ text: "first" }, { text: "x", ...item }], nobody)
    expect(out.ok).toBe(false)
    expect(out.ok ? "" : out.error).toContain(part)
  }
  bad({ why: "w".repeat(141) }, "items[1].why: at most 140")
  bad({ est: "about thirteen" }, "items[1].est: short text of at most 12 characters")
  bad({ est: 6 }, "items[1].est")
  bad({ gate: "yes" }, "items[1].gate: true or false")
  bad({ after: "first" }, "items[1].after: a list")
  bad({ after: ["later"] }, 'is not an earlier step')
  bad({ after: ["x"] }, "is not an earlier step")
  expect(checkPlanItems([{ text: "a", est: null, why: "", after: [], gate: false }], nobody)).toEqual({ ok: true, items: [{ text: "a" }] })
})

test("a merged PR sets its link as the result; an agent's finish sets its report line; a gate and a skipped step never tick", () => {
  const plan: SpacePlan = {
    updatedAt: AT,
    items: [
      { text: "pr", state: "open", at: AT, pr: { repo: "Org/Repo", number: 7 } },
      { text: "job", state: "open", at: AT, agent: "w1:p1" },
      { text: "gated", state: "open", at: AT, gate: true, pr: { repo: "org/repo", number: 7 }, agent: "w1:p1" },
      { text: "set aside", state: "skipped", at: AT, pr: { repo: "org/repo", number: 7 }, agent: "w1:p1" },
    ],
  }
  const next = tickPlan(plan, new Set(["org/repo#7"]), () => "success", () => "Usage chart, 7 days")
  expect(next?.items.map((item) => item.state)).toEqual(["done", "done", "open", "skipped"])
  expect(next?.items[0]?.result).toEqual({ label: "#7 merged", url: "https://github.com/Org/Repo/pull/7" })
  expect(next?.items[1]?.result).toEqual({ label: "Usage chart, 7 days" })
  expect(tickPlan({ ...plan, items: plan.items.slice(2) }, new Set(["org/repo#7"]), () => "success")).toBeNull()
})

test("the report line is the changed line of the first done or failed digest after the step began", () => {
  const reply = (text: string, at: string): Message => ({ kind: "reply", paneId: "w1:p1", at, text }) as unknown as Message
  const digest = (status: string, changed: string) => `Done.\nDigest:\nstatus: ${status}\nPR: none\ntests: ok\nchanged: ${changed}\nopen question: none`
  const all = [reply(digest("done", "too early"), "2026-12-17T08:00:00.000Z"), reply(digest("blocked", "not yet"), "2026-12-17T09:30:00.000Z"), reply(digest("done", "7-day chart"), "2026-12-17T10:00:00.000Z")]
  expect(agentReportLine(all, "w1:p1", AT)).toBe("7-day chart")
  expect(agentReportLine(all, "w1:p2", AT)).toBeNull()
})

test("set keeps the why and result of a step with the same text", () => {
  const plans = createLeadPlans(undefined, () => DAY)
  plans.set("w1", [{ text: "pr", pr: { repo: "o/r", number: 7 }, why: "first" }])
  plans.tick(new Set(["o/r#7"]), () => null)
  plans.set("w1", [{ text: "pr", pr: { repo: "o/r", number: 7 }, why: "second" }, { text: "next", after: ["pr"] }])
  const items = plans.get("w1")?.items
  expect(items?.[0]).toMatchObject({ state: "done", why: "second", result: { label: "#7 merged" } })
  expect(items?.[1]?.after).toEqual(["pr"])
})

test("mark: skip, unskip and approve change one step; wrong moves are refused with a reason", () => {
  const plans = createLeadPlans(undefined, () => DAY)
  plans.set("w1", [{ text: "CI" }, { text: "merge", gate: true }, { text: "restart" }])
  const skip = plans.mark("w1", "CI", "skip")
  expect(skip.ok && skip.plan.items[0]).toMatchObject({ state: "skipped", ownerEdited: true })
  expect(plans.mark("w1", "CI", "skip")).toEqual({ ok: false, error: "not_open" })
  expect(plans.mark("w1", "restart", "unskip")).toEqual({ ok: false, error: "not_skipped" })
  expect(plans.mark("w1", "restart", "approve")).toEqual({ ok: false, error: "not_gate" })
  expect(plans.mark("w1", "nope", "skip")).toEqual({ ok: false, error: "no_step" })
  expect(plans.mark("w9", "CI", "skip")).toEqual({ ok: false, error: "no_plan" })
  const back = plans.mark("w1", "CI", "unskip")
  expect(back.ok && back.plan.items[0]).toEqual(expect.not.objectContaining({ ownerEdited: true }))
  expect(back.ok && back.plan.items[0]?.state).toBe("open")
  const approved = plans.mark("w1", "merge", "approve")
  expect(approved.ok && approved.plan.items[1]).toMatchObject({ state: "done", ownerEdited: true, result: { label: "You approved" } })
  expect(plans.mark("w1", "merge", "approve")).toEqual({ ok: false, error: "not_open" })
})

test("the lead's next set_plan keeps what the owner set (skipped, approved) and the owner's order, for steps with the same text", () => {
  const plans = createLeadPlans(undefined, () => DAY)
  plans.set("w1", [{ text: "a" }, { text: "b", gate: true }, { text: "c" }])
  plans.mark("w1", "a", "skip")
  plans.mark("w1", "b", "approve")
  expect(plans.reorder("w1", "c", "up")).toMatchObject({ ok: true })
  expect(plans.reorder("w1", "a", "up")).toEqual({ ok: false, error: "at_end" })
  expect(plans.get("w1")?.items.map((i) => i.text)).toEqual(["a", "c", "b"])
  // The lead sets the same steps in its own order, says done: false for b and done: true for a, and adds one.
  plans.set("w1", [{ text: "a", done: true }, { text: "b", gate: true, done: false }, { text: "c" }, { text: "d" }])
  const plan = plans.get("w1")
  expect(plan?.items.map((i) => [i.text, i.state])).toEqual([["a", "skipped"], ["c", "open"], ["b", "done"], ["d", "open"]])
  expect(plan?.ownerOrdered).toBe(true)
  // A step the owner did not touch follows the lead; a plan the owner never ordered follows the lead's order.
  plans.set("w2", [{ text: "x" }, { text: "y" }])
  plans.set("w2", [{ text: "y" }, { text: "x", done: true }])
  expect(plans.get("w2")?.items.map((i) => [i.text, i.state])).toEqual([["y", "open"], ["x", "done"]])
  // An unskipped step is the lead's again.
  plans.mark("w1", "a", "unskip")
  plans.set("w1", [{ text: "a", done: true }])
  expect(plans.get("w1")?.items[0]?.state).toBe("done")
})
