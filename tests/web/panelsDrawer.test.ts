import { expect, test } from "vitest"
import type { PanelEntry, PanelGroup, PanelItem, PanelView } from "../../src/shared/extensions.js"
import { panelAttention, panelsTip, panelTabs, pickTab, readPanelsTab, writePanelsTab } from "../../web/src/panelsDrawer.js"

type OkView = Extract<PanelView, { ok: true }>
const item = (group: string | null): PanelItem => ({ title: "t", link: null, chips: [], lines: [], group, actions: [] })
const items = (n: number, group: string | null): PanelItem[] => Array.from({ length: n }, () => item(group))
const view = (extra: Partial<OkView>): OkView => ({ ok: true, note: null, groups: [], items: [], ...extra })
const group = (id: string, emphasis: PanelGroup["emphasis"], extra: Partial<PanelGroup> = {}): PanelGroup => ({ id, title: id, empty: "", ...(emphasis ? { emphasis } : {}), ...extra })

test("high counts need the owner; red wins over the rest", () => {
  const prs = view({ counts: [{ n: 2, text: "of mine blocked", high: true, group: null }, { n: 2, text: "to review", high: false, group: null }] })
  expect(panelAttention(prs)).toEqual({ level: "needs", n: 2 })
})

test("without high counts: other counts are to look at, done (low) groups are not", () => {
  const brief = view({ groups: [group("needs", "high"), group("wait", "normal", { more: 1 }), group("done", "low")], items: [...items(2, "wait"), ...items(4, "done")] })
  expect(panelAttention(brief)).toEqual({ level: "look", n: 3 })
  const said = view({ groups: [group("done", "low")], counts: [{ n: 4, text: "done", high: false, group: "done" }] })
  expect(panelAttention(said)).toEqual({ level: "quiet", n: 0 })
})

test("derived from high groups when the panel gives no counts", () => {
  const brief = view({ groups: [group("needs", "high"), group("wait", "normal")], items: [...items(4, "needs"), ...items(3, "wait")] })
  expect(panelAttention(brief)).toEqual({ level: "needs", n: 4 })
})

test("a plain list is to look at; empty, failed or setup panels are quiet", () => {
  expect(panelAttention(view({ items: items(3, null) }))).toEqual({ level: "look", n: 3 })
  expect(panelAttention(view({}))).toEqual({ level: "quiet", n: 0 })
  expect(panelAttention(view({ groups: [group("g", "normal")] }))).toEqual({ level: "quiet", n: 0 })
  expect(panelAttention({ ok: false, error: "setup", message: "Set up first" })).toEqual({ level: "quiet", n: 0 })
})

test("a lone Run button is not news: no badge, no dot", () => {
  const run: PanelItem = { ...item(null), actions: [{ action: "brief", label: "Run brief", input: {} }] }
  expect(panelAttention(view({ items: [run] }))).toEqual({ level: "quiet", n: 0 })
})

const entry = (id: string, title: string, v: PanelView): PanelEntry => ({ extension: "team", id, title, view: v, setup: null })

test("tabs, tooltip and the remembered tab", () => {
  const tabs = panelTabs([entry("prs", "PRs", view({ counts: [{ n: 2, text: "blocked", high: true, group: null }] })), entry("health", "Health", view({}))])
  expect(tabs.map((tab) => [tab.key, tab.attention.level])).toEqual([["team/prs", "needs"], ["team/health", "quiet"]])
  expect(panelsTip(tabs)).toBe("PRs 2 · Health 0")
  expect(pickTab(tabs, "team/health")).toBe("team/health")
  expect(pickTab(tabs, "gone/x")).toBe("team/prs")
  expect(pickTab(tabs, null)).toBe("team/prs")
  expect(pickTab([], "team/prs")).toBeNull()
})

test("the tab is kept in storage; a failing store is ignored", () => {
  const data = new Map<string, string>()
  const store = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) }
  expect(readPanelsTab(store)).toBeNull()
  writePanelsTab(store, "team/prs")
  expect(readPanelsTab(store)).toBe("team/prs")
  const broken = { getItem: () => { throw new Error("no") }, setItem: () => { throw new Error("no") } }
  expect(readPanelsTab(broken)).toBeNull()
  expect(() => writePanelsTab(broken, "x")).not.toThrow()
  expect(readPanelsTab(null)).toBeNull()
})
