import { expect, test } from "vitest"
import { headerView, layoutDiagram, openNote, rowView, DIAGRAM_WIDTH } from "../../web/src/gatePanel.js"
import type { PrCardView, SlotLine } from "../../src/shared/prCard.js"

const line = (over: Partial<SlotLine>): SlotLine => ({ slot: "tests", label: "Tests", state: "pass", summary: "212 pass", source: "CI · test", ...over })

test("each state gets its own pill and tone, no raw markers", () => {
  expect(rowView(line({}), 0)).toMatchObject({ tone: "ok", pill: "Pass", icon: "✓" })
  expect(rowView(line({ state: "warn" }), 0)).toMatchObject({ tone: "warn", pill: "Warn" })
  expect(rowView(line({ state: "fail" }), 0)).toMatchObject({ tone: "bad", pill: "Fail", icon: "×" })
  expect(rowView(line({ state: "running" }), 0)).toMatchObject({ tone: "info", pill: "Running" })
  expect(rowView(line({ state: "skipped", summary: "Small PR: full gate only." }), 0)).toMatchObject({ tone: "muted", pill: "Skipped" })
  expect(rowView(line({ state: "skipped", summary: "Interrupted. Run again." }), 0)).toMatchObject({ tone: "warn", pill: "Interrupted", open: true })
})

test("a waiting row says Not run and counts once", () => {
  const rows = [rowView(line({ state: "none", summary: "Waiting for Got6.", source: "Got6" }), 0), rowView(line({ state: "none", summary: "Waiting for Got6.", source: "Got6" }), 1), rowView(line({ state: "none", summary: "Not checked.", source: "" }), 2)]
  expect(rows[0]).toMatchObject({ pill: "Not run", reason: "Not run yet.", source: "Got6", open: true })
  expect(rows[2]).toMatchObject({ reason: "Not checked.", open: false })
  expect(openNote(rows)).toBe("2 checks have not run yet.")
  expect(openNote([rows[2]!])).toBeNull()
})

const card = (over: Partial<PrCardView["verdict"]>, health: PrCardView["health"] = null): PrCardView => ({
  size: { size: "small", files: 1, lines: 1, why: null },
  lines: [],
  verdict: { ready: false, blocked: [], warnings: 0, running: 0, interrupted: 0, label: "Ready", ...over },
  tokens: "~1k",
  health,
  diagram: [],
  assumptions: [],
  openPr: "ready",
})

test("the header tone follows the verdict", () => {
  expect(headerView(card({ blocked: ["visual"], label: "Not ready: screenshots failed" }))).toMatchObject({ tone: "bad", gate: "Light gate", size: "1 file, 1 line" })
  expect(headerView(card({ running: 1 })).tone).toBe("info")
  expect(headerView(card({ warnings: 2 })).tone).toBe("warn")
  expect(headerView(card({}, { base: 8.4, head: 8.1 })).health).toEqual({ text: "8.4 → 8.1 ⚠", loud: true })
  expect(headerView(card({})).tone).toBe("ok")
})

test("diagram boxes fit their full names and stay inside the width", () => {
  const long = "PrCardDialog.test.tsx"
  const layout = layoutDiagram([
    { name: "src", files: [{ name: "gateRoutes.ts", status: "modified" }], more: 0 },
    { name: "web", files: [{ name: long, status: "added" }, ...Array.from({ length: 3 }, (_, i) => ({ name: `ExtensionsSettingsPanel${i}.tsx`, status: "modified" as const }))], more: 2 },
  ])
  const web = layout.groups[1]!
  expect(web.files[0]!.w).toBeGreaterThanOrEqual(long.length * 6)
  for (const group of layout.groups) for (const file of group.files) expect(file.x + file.w).toBeLessThanOrEqual(DIAGRAM_WIDTH)
  expect(new Set(web.files.map((file) => file.y)).size).toBeGreaterThan(1)
  expect(web.more?.text).toBe("+2 more")
  expect(layout.groups[1]!.y).toBe(layout.groups[0]!.h)
  expect(layout.height).toBe(layout.groups[0]!.h + web.h)
})

test("no groups still gives a small layout", () => {
  expect(layoutDiagram([]).height).toBe(24)
})
