import { describe, expect, test } from "vitest"
import type { PanelsView } from "../../src/shared/extensions.js"
import { buildPrCard, diagramOf, gateDoneLine, gateChips, healthBadge, healthOfBranch, leadSummary, parseHealthText, slotLines } from "../../src/shared/prCard.js"
import { DEFAULT_SLOT_SETTINGS, planGate, type SlotResult } from "../../src/shared/qualityGate.js"

const got6 = { kind: "got6" } as const

describe("health badge", () => {
  test("parses the extension's chip text", () => {
    expect(parseHealthText("8.4 → 8.1")).toEqual({ base: 8.4, head: 8.1 })
    expect(parseHealthText("new files 8.0")).toEqual({ base: null, head: 8 })
    expect(parseHealthText("not scored")).toBeNull()
  })
  test("loud only on a drop", () => {
    expect(healthBadge({ base: 8.4, head: 8.1 })).toEqual({ text: "8.4 → 8.1 ⚠", loud: true })
    expect(healthBadge({ base: 8.4, head: 8.5 }).loud).toBe(false)
    expect(healthBadge({ base: 9.1, head: 9.1 }).loud).toBe(false)
    expect(healthBadge({ base: 8.44, head: 8.41 }).loud).toBe(false)
  })
  test("reads a branch from the code-health panel", () => {
    const view = { enabled: true, panels: [{ extension: "code-health", id: "health", title: "Code health", setup: null, view: { ok: true, note: null, groups: [], items: [{ title: "fix-dates", link: null, lines: [], group: null, actions: [], chips: [{ label: "Risk", text: "low", tone: "ok" }, { label: "Health", text: "8.4 → 8.5", tone: "ok" }] }] } }] } as unknown as PanelsView
    expect(healthOfBranch(view, "fix-dates")).toEqual({ base: 8.4, head: 8.5 })
    expect(healthOfBranch(view, "other")).toBeNull()
    expect(healthOfBranch(null, "fix-dates")).toBeNull()
    expect(healthOfBranch(view, null)).toBeNull()
  })
})

const result = (slot: SlotResult["slot"], state: SlotResult["state"], summary: string, source: SlotResult["source"] = got6): SlotResult => ({ slot, state, summary, source })

test("chips follow the decision card shape and stay short", () => {
  const chips = gateChips({ base: 8.4, head: 8.1 }, [result("tests", "pass", "212 pass, 4 new"), result("security", "skipped", "x"), result("review", "warn", "a very long summary that goes on and on and on")])
  expect(chips[0]).toEqual({ label: "Health", text: "8.4 → 8.1 ⚠", tone: "warn" })
  expect(chips[1]).toEqual({ label: "Tests", text: "212 pass, 4 new", tone: "ok" })
  expect(chips).toHaveLength(3)
  expect(chips[2]?.text.length).toBeLessThanOrEqual(40)
})

test("diagram groups files by top folder and marks new ones", () => {
  const groups = diagramOf([
    { path: "src/retry.ts", status: "added" },
    { path: "src/mailer.ts", status: "modified" },
    { path: "README.md", status: "modified" },
  ])
  expect(groups[0]).toMatchObject({ name: "src", more: 0 })
  expect(groups[0]?.files[0]).toEqual({ name: "retry.ts", status: "added" })
  expect(groups[1]?.name).toBe("(root)")
  expect(diagramOf(Array.from({ length: 9 }, (_, i) => ({ path: `a/f${i}.ts`, status: "modified" as const })))[0]?.more).toBe(5)
})

describe("card", () => {
  const plans = planGate({ size: "big", found: [{ slot: "review", source: { kind: "skill", name: "pre-pr", command: "/pre-pr" } }], settings: DEFAULT_SLOT_SETTINGS })
  const size = { size: "big", files: 1, lines: 300, why: "300 changed lines" } as const

  test("each line shows its source", () => {
    const lines = slotLines(plans, [result("review", "pass", "no blockers", { kind: "skill", name: "pre-pr", command: "/pre-pr" })])
    expect(lines.find((line) => line.slot === "review")).toMatchObject({ state: "pass", source: "your pre-pr skill" })
    expect(lines.find((line) => line.slot === "tests")).toMatchObject({ state: "none", summary: "Waiting for Got6." })
  })

  test("open PR needs an override when blocked, waits while running", () => {
    const base = { size, plans, health: null, files: [], assumptions: ["3 tries"] }
    expect(buildPrCard({ ...base, results: [result("tests", "fail", "2 failed")] }).openPr).toBe("override")
    expect(buildPrCard({ ...base, results: [result("security", "running", "...")] }).openPr).toBe("wait")
    const ready = buildPrCard({ ...base, results: [result("tests", "pass", "ok")] })
    expect(ready.openPr).toBe("ready")
    expect(ready.assumptions).toEqual(["3 tries"])
  })
})

describe("lead summary", () => {
  const ready = { ready: true, blocked: [], warnings: 0, running: 0, interrupted: 0, label: "Ready" }
  test("counts ready PRs and health drops", () => {
    const line = leadSummary([
      { agent: "fix-dates", verdict: ready, health: { base: 8.4, head: 8.5 } },
      { agent: "docs", verdict: ready, health: { base: 9.1, head: 9.1 } },
      { agent: "retry", verdict: ready, health: { base: 8.4, head: 8.1 } },
      { agent: "export", verdict: { ...ready, ready: false, running: 1 }, health: null },
    ])
    expect(line?.text).toBe("3 PRs ready, 1 has a health drop")
    expect(line?.loud).toBe(true)
    expect(line?.detail).toContain("export not scored (still in the gate)")
  })
  test("nothing to say with no PRs", () => {
    expect(leadSummary([])).toBeNull()
  })
  test("quiet when all flat", () => {
    expect(leadSummary([{ agent: "a", verdict: ready, health: { base: 9, head: 9 } }])).toMatchObject({ text: "1 PR ready", loud: false })
  })
})

describe("gate done line", () => {
  const result = (slot: SlotResult["slot"], state: SlotResult["state"], severe?: boolean): SlotResult => ({ slot, state, summary: "x", source: got6, ...(severe === undefined ? {} : { severe }) })
  test("counts passed, warnings and blocking", () => {
    const line = gateDoneLine("fix-dates", [result("tests", "pass"), result("security", "pass"), result("health", "pass"), result("review", "pass"), result("slop", "warn")])
    expect(line).toBe("Checks for fix-dates: 4 passed, 1 warning (slop), 0 blocking.")
  })
  test("a failed test blocks, other failures warn", () => {
    expect(gateDoneLine("b", [result("tests", "fail"), result("review", "fail"), result("slop", "warn")])).toBe("Checks for b: 0 passed, 2 warnings (review, slop), 1 blocking (tests).")
  })
  test("no branch name", () => {
    expect(gateDoneLine(null, [result("tests", "pass")])).toBe("Checks for this branch: 1 passed, 0 warnings, 0 blocking.")
  })
})
