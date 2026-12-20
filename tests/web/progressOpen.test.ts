import { expect, test } from "vitest"
import { isOpen, jobKey, jobOpensAtFirst, stepKey, stepOpensAtFirst, toggled } from "../../web/src/progressOpen.js"
import { stepRows } from "../../web/src/progressView.js"

const step = (state: "open" | "done" | "failed" | "skipped", more: Record<string, unknown> = {}) => ({ text: `s-${state}`, state, at: "t", ...more })

test("a running job with steps opens; a finished one, or one with no step list yet, stays shut", () => {
  const steps = { done: 1, total: 3 }
  expect(jobOpensAtFirst({ state: "running", steps })).toBe(true)
  expect(jobOpensAtFirst({ state: "done", steps })).toBe(false)
  expect(jobOpensAtFirst({ state: "running", steps: null })).toBe(false)
  expect(jobOpensAtFirst({ state: "running", steps: { done: 0, total: 0 } })).toBe(false)
})

test("the step in hand, a needs-OK step and a failed step open; done, skipped and later ones stay shut", () => {
  const rows = stepRows({
    updatedAt: "t",
    items: [step("done"), step("skipped"), step("failed"), { ...step("open"), text: "now" }, { ...step("open"), text: "later" }, { ...step("open"), text: "gate", gate: true, after: ["later"] }],
  })
  expect(rows.map((row) => [row.text, stepOpensAtFirst(row)])).toEqual([
    ["s-done", false],
    ["s-skipped", false],
    ["s-failed", true],
    ["now", true],
    ["later", false],
    // Waits on "later", so it does not need the OK yet.
    ["gate", false],
  ])
  const gate = stepRows({ updatedAt: "t", items: [step("done"), { ...step("open"), gate: true }] })[1]
  expect(gate?.needsOk).toBe(true)
  expect(gate && stepOpensAtFirst(gate)).toBe(true)
})

test("a hand choice wins over the rule and sticks", () => {
  const none = new Map<string, boolean>()
  expect(isOpen(none, jobKey("p1"), true)).toBe(true)
  const closed = toggled(none, jobKey("p1"), true)
  expect(isOpen(closed, jobKey("p1"), true)).toBe(false)
  // Still closed when the job's state changes later.
  expect(isOpen(closed, jobKey("p1"), false)).toBe(false)
  const opened = toggled(closed, stepKey("ship"), false)
  expect(isOpen(opened, stepKey("ship"), false)).toBe(true)
  expect(isOpen(opened, jobKey("p1"), true)).toBe(false)
  // Toggling does not change the map it was given.
  expect(none.size).toBe(0)
  expect(isOpen(toggled(opened, jobKey("p1"), true), jobKey("p1"), true)).toBe(true)
})
