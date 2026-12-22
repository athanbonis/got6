import { expect, test } from "vitest"
import { planErrorText, planSummary, spaceRepo, stepRows, whyText } from "../../web/src/progressView.js"

type Item = { text: string; state: "open" | "done" | "failed" | "skipped"; at: string; [more: string]: unknown }
const plan = (states: Item["state"][], pr = false) => ({
  updatedAt: "2026-12-17T10:00:00Z",
  items: states.map((state, i) => ({ text: `s${i}`, state, at: "2026-12-17T09:00:00Z", ...(pr && i === 0 ? { pr: { repo: "example/app", number: 179 } } : {}) })),
})
const rich = (items: Partial<Item>[]) => ({ updatedAt: "t", items: items.map((item, i) => ({ text: `s${i}`, state: "open" as const, at: "t", ...item })) })

test("planSummary is the compact line for the space list; skipped steps do not count", () => {
  expect(planSummary(undefined)).toBeNull()
  expect(planSummary({ items: [], updatedAt: "t" })).toBeNull()
  expect(planSummary(rich([{ state: "done" }, { state: "done" }, { text: "CI" }, { state: "skipped" }, { text: "merge" }]))?.line).toBe("2/4 · now: CI")
  expect(planSummary(rich([{ state: "done" }, { text: "merge", gate: true, after: ["s0"] }]))?.line).toBe("1/2 · now: merge (your OK)")
  expect(planSummary(rich([{ state: "done" }, { text: "b", after: ["c"] }, { text: "c", after: ["b"] }]))?.line).toBe("1/3 · now: b")
  expect(planSummary(rich([{ state: "done" }, { state: "skipped" }]))?.line).toBe("1/1 · done")
})

test("spaceRepo reads the plan, attached repos, then links", () => {
  expect(spaceRepo({ plan: plan(["open"], true), links: [] })).toBe("example/app")
  expect(spaceRepo({ attachedRepos: [{ id: "1", name: "x", path: "/x", github: "example/x" }], links: [] })).toBe("example/x")
  expect(spaceRepo({ links: [{ label: "PR", url: "https://github.com/example/y/pull/3" }] })).toBe("example/y")
  expect(spaceRepo({ links: [] })).toBeNull()
})

test("plan action errors and the Ask why words are short and plain", () => {
  expect(planErrorText("no_step")).toBe("The lead changed the plan. It shows again now.")
  expect(planErrorText("not_open")).toBe("That step already changed.")
  expect(planErrorText("network")).toBe("No answer from Got6.")
  expect(planErrorText("weird")).toBe("Could not do that.")
  expect(whyText("CI")).toBe("Why CI?")
})
test("stepRows marks the first open step", () => {
  const rows = stepRows(plan(["done", "failed", "open", "open"], true))
  expect(rows.map((s) => [s.state, s.current])).toEqual([["done", false], ["failed", false], ["open", true], ["open", false]])
  expect(stepRows(undefined)).toEqual([])
  expect(stepRows(plan(["done"])).some((s) => s.current)).toBe(false)
})
test("stepRows: waiting-on comes from after, a skipped step does not hold anyone, a gate needs the OK", () => {
  const rows = stepRows(rich([{ state: "done" }, { text: "CI", after: ["s0"] }, { text: "merge", gate: true, after: ["CI"] }, { text: "restart", after: ["merge"] }]))
  expect(rows.map((r) => [r.current, r.waitingOn, r.needsOk])).toEqual([[false, null, false], [true, null, false], [false, "CI", false], [false, "merge", false]])
  const freed = stepRows(rich([{ state: "skipped" }, { text: "merge", gate: true, after: ["s0"], why: "It changes main." }]))
  expect(freed[1]).toMatchObject({ waitingOn: null, needsOk: true, current: true, why: "It changes main." })
  expect(freed[0]).toMatchObject({ current: false, needsOk: false })
  const done = stepRows(rich([{ state: "done", gate: true, result: { label: "Merged", url: "https://x.y" } }]))
  expect(done[0]).toMatchObject({ needsOk: false, result: { label: "Merged", url: "https://x.y" } })
})
