import { expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { applySteps, checkStepsInput, createStepBook, MAX_STEPS, reportStepsTool, STEP_CALLS, stepCounts } from "../../src/server/agentTools/stepTools.js"

const snapshot = (sessionId: string | null): EngineSnapshot => ({ spaces: [], agents: [{ paneId: "p1", tabId: "t", workspaceId: "w", name: "Ann", agentType: "claude", status: "working", sessionId, cwd: "/w" }] })

test("input is checked: shapes, sizes and numbers", () => {
  expect(checkStepsInput({}).ok).toBe(false)
  expect(checkStepsInput({ steps: [] }).ok).toBe(false)
  expect(checkStepsInput({ steps: ["a", " "] }).ok).toBe(false)
  expect(checkStepsInput({ steps: Array(MAX_STEPS + 1).fill("a") }).ok).toBe(false)
  expect(checkStepsInput({ done: [0] }).ok).toBe(false)
  expect(checkStepsInput({ done: [1.5] }).ok).toBe(false)
  expect(checkStepsInput({ current: "2" }).ok).toBe(false)
  expect(checkStepsInput({ steps: ["  a\n b "], done: [1] })).toEqual({ ok: true, input: { steps: ["a b"], done: [1] } })
})

test("a list, then done and current; a finished step is not current", () => {
  const first = applySteps(null, { steps: ["a", "b", "c"], current: 1 })
  if (!("list" in first)) throw new Error("no list")
  expect(stepCounts(first.list)).toEqual({ open: 3, done: 0, total: 3, now: "a", items: [{ text: "a", state: "now" }, { text: "b", state: "open" }, { text: "c", state: "open" }] })
  const second = applySteps(first.list, { done: [1], current: 2 })
  if (!("list" in second)) throw new Error("no list")
  expect(stepCounts(second.list)).toEqual({ open: 2, done: 1, total: 3, now: "b", items: [{ text: "a", state: "done" }, { text: "b", state: "now" }, { text: "c", state: "open" }] })
  const third = applySteps(second.list, { done: [2] })
  if (!("list" in third)) throw new Error("no list")
  // A finished step is not current: the next open one shows as in progress.
  expect(stepCounts(third.list)).toEqual({ open: 1, done: 2, total: 3, now: "c", items: [{ text: "a", state: "done" }, { text: "b", state: "done" }, { text: "c", state: "now" }] })
})

test("only done updates: the first open step shows as in progress, none when all are done", () => {
  const first = applySteps(null, { steps: ["a", "b", "c"] })
  if (!("list" in first)) throw new Error("no list")
  expect(stepCounts(first.list)).toEqual({ open: 3, done: 0, total: 3, now: "a", items: [{ text: "a", state: "now" }, { text: "b", state: "open" }, { text: "c", state: "open" }] })
  const second = applySteps(first.list, { done: [1, 2] })
  if (!("list" in second)) throw new Error("no list")
  expect(stepCounts(second.list)).toEqual({ open: 1, done: 2, total: 3, now: "c", items: [{ text: "a", state: "done" }, { text: "b", state: "done" }, { text: "c", state: "now" }] })
  const last = applySteps(second.list, { done: [3] })
  if (!("list" in last)) throw new Error("no list")
  expect(stepCounts(last.list)).toEqual({ open: 0, done: 3, total: 3, items: [{ text: "a", state: "done" }, { text: "b", state: "done" }, { text: "c", state: "done" }] })
})

test("no list means no progress: done without steps, or past the end, is refused", () => {
  expect(applySteps(null, { done: [1] })).toEqual({ error: "No step list yet. Send steps first." })
  expect(applySteps({ steps: [{ text: "a", done: false }], current: null }, { done: [2] })).toEqual({ error: "Step 2 does not exist; the list has 1." })
})

test("calls are limited per agent, and a new session starts with no list", () => {
  let clock = 0
  const book = createStepBook(() => clock)
  expect("list" in book.report("p1", "s1", { steps: ["a"] })).toBe(true)
  expect("error" in book.report("p1", "s2", { done: [1] })).toBe(true)
  for (let n = 0; n < STEP_CALLS; n++) book.report("p1", "s2", { steps: ["a"] })
  expect(book.report("p1", "s2", { steps: ["a"] })).toMatchObject({ error: expect.stringContaining("At most") })
  expect("list" in book.report("p2", "s1", { steps: ["a"] })).toBe(true)
  clock += 11 * 60_000
  expect("list" in book.report("p1", "s2", { steps: ["a"] })).toBe(true)
})

test("lists are saved, and a saved list is still there after a restart in the same session", () => {
  const saved: [string, unknown][] = []
  const list = { steps: [{ text: "a", done: false }, { text: "b", done: false }], current: null }
  const book = createStepBook(() => 0, { initial: { p1: { sessionId: "s1", list } }, save: (paneId, one) => void saved.push([paneId, one]) })
  expect(book.has("p1", "s1")).toBe(true)
  expect(book.has("p1", "s2")).toBe(false)
  expect(book.has("p2", "s1")).toBe(false)
  const result = book.report("p1", "s1", { done: [1] })
  expect("list" in result && result.list.steps[0]?.done).toBe(true)
  expect(saved).toHaveLength(1)
  expect(saved[0]?.[0]).toBe("p1")
  expect(book.report("p1", "s9", { done: [1] })).toEqual({ error: "No step list yet. Send steps first." })
})

test("the tool publishes counts for the agent's current session and refuses bad calls", async () => {
  const published: unknown[] = []
  const tool = reportStepsTool({ paneId: "p1", snapshot: () => snapshot("s1"), book: createStepBook(), publish: (pane, session, counts) => void published.push([pane, session, counts]) })
  expect(await tool.call({ done: [1] })).toMatchObject({ isError: true })
  expect(await tool.call({ steps: ["a", "b"] })).toEqual({ text: "0 of 2 steps done.", isError: false })
  expect(await tool.call({ done: [1], current: 2 })).toEqual({ text: "1 of 2 steps done.", isError: false })
  expect(published).toEqual([["p1", "s1", { open: 2, done: 0, total: 2, now: "a", items: [{ text: "a", state: "now" }, { text: "b", state: "open" }] }], ["p1", "s1", { open: 1, done: 1, total: 2, now: "b", items: [{ text: "a", state: "done" }, { text: "b", state: "now" }] }]])
  const blind = reportStepsTool({ paneId: "p9", snapshot: () => snapshot("s1"), book: createStepBook(), publish: () => undefined })
  expect(await blind.call({ steps: ["a"] })).toMatchObject({ isError: true })
})
