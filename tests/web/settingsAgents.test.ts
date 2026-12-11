import { expect, test } from "vitest"
import type { KindFacts } from "../../src/shared/types.js"
import { adapterFor, kindFacts } from "../../src/server/engine/adapters.js"
import { buildKindSections, kindRows, type FactRow } from "../../web/src/settingsAgents.js"

const base: KindFacts = { label: "Kind", installed: true, beta: false, models: [], efforts: [], worktree: null, planUsage: false, commands: false, images: false, got6Tools: false, honours: [] }
const fact = (rows: ReturnType<typeof kindRows>, key: string): FactRow => {
  const row = rows.find((item) => item.kind === "fact" && item.key === key)
  if (row === undefined || row.kind !== "fact") throw new Error(`no ${key}`)
  return row
}
const settingIds = (rows: ReturnType<typeof kindRows>): string[] => rows.flatMap((row) => (row.kind === "fact" ? [] : [row.id]))

test("a kind with no context window says Not supported for auto handover", () => {
  const row = fact(kindRows(base, null), "autoHandover")
  expect(row).toMatchObject({ supported: false, value: "Not supported for Kind" })
  expect(row.note).toContain("Manual handover still works")
})

test("a kind that takes part gets its auto handover and keep-going rows, with no switch", () => {
  const rows = kindRows({ ...base, honours: ["autoHandover", "keepGoing"] }, null)
  expect(fact(rows, "autoHandover").supported).toBe(true)
  expect(fact(rows, "keepGoing")).toMatchObject({ supported: true, value: "Always on", source: "Built in, no switch" })
})

test("Got6 settings are real rows only for a kind that honours them", () => {
  expect(settingIds(kindRows({ ...base, honours: ["helperCap", "chrome"] }, null))).toEqual(["helperCap", "claudeInChrome"])
  expect(settingIds(kindRows(base, null))).toEqual([])
  expect(fact(kindRows(base, null), "helperCap").supported).toBe(false)
})

test("sections keep installed and beta from the facts", () => {
  const sections = buildKindSections(null, { a: { ...base, installed: false, beta: true } })
  expect(sections[0]).toMatchObject({ kind: "a", label: "Kind", installed: false, beta: true })
})

test("adapters say which kinds hand over and where the worktree comes from", () => {
  const facts = kindFacts()
  expect(facts.claude.honours).toContain("autoHandover")
  expect(facts.codex.honours).toEqual(["autoHandover"])
  expect(facts.antigravity.honours).toEqual([])
  expect(facts.antigravity.worktree).toBe("got6")
  expect(facts.claude.installed).toBe(adapterFor("claude")?.available?.() ?? true)
})
