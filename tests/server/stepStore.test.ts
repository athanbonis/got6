import { expect, test } from "vitest"
import { MAX_SAVED_PANES, parseStepsFile, serializeSteps } from "../../src/server/agentTools/stepStore.js"

const list = { steps: [{ text: "Plan", done: true }, { text: "Build", done: false }], current: 1 }

test("saved lists and progress read back; a bad file gives nothing", () => {
  const raw = serializeSteps({ lists: { "w1:p1": { sessionId: "s-1", list } }, progress: { "w1:p1": { done: 1, total: 2, now: "Build", items: [{ text: "Plan", state: "done" }, { text: "Build", state: "now" }], at: 5, grewFrom: 1 } } })
  expect(parseStepsFile(raw)).toEqual({ lists: { "w1:p1": { sessionId: "s-1", list } }, progress: { "w1:p1": { done: 1, total: 2, now: "Build", items: [{ text: "Plan", state: "done" }, { text: "Build", state: "now" }], at: 5, grewFrom: 1 } } })
  expect(parseStepsFile("{bad")).toEqual({ lists: {}, progress: {} })
  expect(parseStepsFile(null)).toEqual({ lists: {}, progress: {} })
})

test("entries of the wrong shape are dropped one by one", () => {
  const raw = JSON.stringify({ lists: { a: { sessionId: 3, list }, b: { sessionId: null, list: { steps: [{ text: 1 }], current: null } }, c: { sessionId: null, list } }, progress: { a: { done: "1", total: 2 }, b: { done: 0, total: 0 }, c: { done: 2, total: 3 } } })
  expect(parseStepsFile(raw)).toEqual({ lists: { c: { sessionId: null, list } }, progress: { c: { done: 2, total: 3 } } })
})

test("the oldest progress entries go when there are too many", () => {
  const progress: Record<string, { done: number; total: number; at: number }> = {}
  for (let index = 0; index < MAX_SAVED_PANES + 5; index++) progress[`p${index}`] = { done: 0, total: 1, at: index }
  const back = parseStepsFile(serializeSteps({ lists: {}, progress }))
  expect(Object.keys(back.progress)).toHaveLength(MAX_SAVED_PANES)
  expect(back.progress.p0).toBeUndefined()
  expect(back.progress[`p${MAX_SAVED_PANES + 4}`]).toBeDefined()
})
