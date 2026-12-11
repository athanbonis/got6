import { beforeEach, expect, test } from "vitest"
import { createFormerNames, MAX_FORMER_PANES, type FormerNames } from "../../src/server/messages/formerNames.js"

const MINUTE = 60_000
const fixer = { paneId: "w1:p1", tabId: "w1:t1", sessionId: "s-1", name: "fixer" }

let clock: number
let names: FormerNames

beforeEach(() => {
  clock = 1_000_000
  names = createFormerNames(() => clock)
})

test("the current name always counts; a former one only for the same pane, tab and session", () => {
  expect(names.wrote(fixer, "fixer")).toBe(true)
  expect(names.wrote(fixer, "alpha")).toBe(false)
  names.renamed(fixer, "alpha")
  expect(names.wrote(fixer, "alpha")).toBe(true)
  expect(names.wrote({ ...fixer, sessionId: "s-2" }, "alpha")).toBe(false)
  expect(names.wrote({ ...fixer, tabId: "w1:t9" }, "alpha")).toBe(false)
  expect(names.wrote({ ...fixer, paneId: "w1:p2" }, "alpha")).toBe(false)
})

test("several renames keep every earlier name of the same agent", () => {
  names.renamed(fixer, "alpha")
  names.renamed({ ...fixer, name: "beta" }, "fixer")
  const now = { ...fixer, name: "beta" }
  expect(names.wrote(now, "alpha")).toBe(true)
  expect(names.wrote(now, "fixer")).toBe(true)
})

test("a pane that holds another agent now loses its former names at once", () => {
  names.renamed(fixer, "alpha")
  names.retain([{ ...fixer, sessionId: "s-2" }])
  expect(names.wrote(fixer, "alpha")).toBe(false)
})

test("a pane missing from the snapshot keeps its names for five minutes, then loses them", () => {
  names.renamed(fixer, "alpha")
  names.retain([])
  clock += 5 * MINUTE
  names.retain([])
  expect(names.wrote(fixer, "alpha")).toBe(true)
  names.retain([fixer])
  clock += 10 * MINUTE
  names.retain([fixer])
  expect(names.wrote(fixer, "alpha")).toBe(true)
  names.retain([])
  clock += 5 * MINUTE + 1
  names.retain([])
  expect(names.wrote(fixer, "alpha")).toBe(false)
})

test("the tracker is bounded, dropping the oldest pane", () => {
  for (let i = 0; i <= MAX_FORMER_PANES; i++) names.renamed({ ...fixer, paneId: `w1:p${i}` }, `old${i}`)
  expect(names.wrote({ ...fixer, paneId: "w1:p0" }, "old0")).toBe(false)
  expect(names.wrote({ ...fixer, paneId: `w1:p${MAX_FORMER_PANES}` }, `old${MAX_FORMER_PANES}`)).toBe(true)
})

test("an agent without a known session keeps no former names, and never matches one", () => {
  const unknown = { ...fixer, sessionId: null }
  names.renamed(unknown, "alpha")
  expect(names.wrote(unknown, "alpha")).toBe(false)
  names.renamed(fixer, "alpha")
  expect(names.wrote(unknown, "alpha")).toBe(false)
  expect(names.wrote(unknown, "fixer")).toBe(true)
})
