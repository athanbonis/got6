import { expect, test } from "vitest"
import type { PanelGroup, PanelItem, PanelView } from "../../src/shared/extensions.js"
import { groupCount, groupLayout, panelCounts, startHere } from "../../web/src/panelLayout.js"

type OkView = Extract<PanelView, { ok: true }>
const item = (title: string, group: string | null): PanelItem => ({ title, link: null, chips: [], lines: [], group, actions: [] })
const items = (n: number, group: string): PanelItem[] => Array.from({ length: n }, (_, index) => item(`${group}${index}`, group))

test("layout: no emphasis is the old list; high cards; normal rows; low folded; fold above a count", () => {
  const group = (extra: Partial<PanelGroup>): PanelGroup => ({ id: "g", title: "G", empty: "", ...extra })
  expect(groupLayout(null, [])).toEqual({ look: "list", folded: false })
  expect(groupLayout(group({}), [])).toEqual({ look: "list", folded: false })
  expect(groupLayout(group({ emphasis: "high" }), items(9, "g"))).toEqual({ look: "cards", folded: false })
  expect(groupLayout(group({ emphasis: "normal", fold: 5 }), items(5, "g"))).toEqual({ look: "rows", folded: false })
  expect(groupLayout(group({ emphasis: "normal", fold: 5 }), items(6, "g"))).toEqual({ look: "rows", folded: true })
  expect(groupLayout(group({ emphasis: "low" }), items(1, "g"))).toEqual({ look: "rows", folded: true })
})

const brief: OkView = {
  ok: true,
  note: null,
  groups: [
    { id: "needs", title: "Needs you", empty: "", emphasis: "high", count: "need you" },
    { id: "wait", title: "Waiting on others", empty: "", emphasis: "normal", more: 2 },
    { id: "empty", title: "Empty", empty: "", emphasis: "normal" },
    { id: "done", title: "Done", empty: "", emphasis: "low" },
  ],
  items: [...items(3, "needs"), ...items(2, "wait"), ...items(1, "done")],
}

test("counts: one per group with something, more included, high marked; the extension's own win", () => {
  expect(groupCount(brief.groups[1] as PanelGroup, brief.items)).toBe(4)
  expect(panelCounts(brief)).toEqual([
    { n: 3, text: "need you", high: true, group: "needs" },
    { n: 4, text: "Waiting on others", high: false, group: "wait" },
    { n: 1, text: "Done", high: false, group: "done" },
  ])
  const own = [{ n: 2, text: "of mine blocked", high: true, group: null }]
  expect(panelCounts({ ...brief, counts: own })).toEqual(own)
  expect(panelCounts({ ok: true, note: null, groups: [{ id: "a", title: "A", empty: "" }], items: items(2, "a") })).toEqual([])
})

test("start here: the first item of the high group, none without one", () => {
  expect(startHere(brief)?.title).toBe("needs0")
  expect(startHere({ ...brief, items: items(2, "wait") })).toBeNull()
  expect(startHere({ ...brief, groups: [] })).toBeNull()
})
