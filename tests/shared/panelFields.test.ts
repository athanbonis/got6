import { expect, test } from "vitest"
import { isPanelsView, parseManifest, parsePanelAnswer } from "../../src/shared/extensions.js"

const declared = [{ id: "fix", label: "Fix" }]

test("a panel without the new fields reads as before: no extra keys", () => {
  const view = parsePanelAnswer({ api: 1, groups: [{ id: "a", title: "A" }], items: [{ title: "one", group: "a", chips: [{ text: "x", tone: "ok" }], actions: [{ action: "fix" }] }] }, declared)
  expect(view).toEqual({ ok: true, note: null, groups: [{ id: "a", title: "A", empty: "" }], items: [{ title: "one", link: null, chips: [{ text: "x", tone: "ok" }], lines: [], group: "a", actions: [{ action: "fix", label: "Fix", input: {} }] }] })
})

test("the new item, chip, group and panel fields are kept, plain and capped", () => {
  const view = parsePanelAnswer(
    {
      api: 1,
      subtitle: "Mon 30 Nov\n· since Fri",
      strip: { label: "Today", entries: [{ lead: "10:00", text: "Standup", flag: "no RSVP yet" }, { text: "" }, { text: "Review" }] },
      groups: [{ id: "needs", title: "Needs you", emphasis: "high", count: "need you" }, { id: "wait", title: "Waiting", emphasis: "normal", fold: 5, more: 2 }, { id: "done", title: "Done", emphasis: "loud" }],
      actions: [{ action: "fix", label: "Run again" }, { action: "nope" }],
      items: [
        {
          title: "Fix rounding",
          group: "needs",
          ref: "PRJ-1",
          links: [{ text: "sample#4", url: "https://example.com/pr/4" }, { text: "bad", url: "javascript:alert(1)" }, { text: "", url: "https://example.com" }],
          tone: "bad",
          kind: "My PR",
          age: "2d",
          quotes: [{ who: "Sam", where: "on the PR", text: "extract this?" }, { who: "", text: "x" }],
          chips: [{ text: "failing", tone: "bad", label: "CI" }],
          actions: [{ action: "fix", primary: true }],
        },
      ],
    },
    declared,
  )
  expect(view).toEqual({
    ok: true,
    note: null,
    subtitle: "Mon 30 Nov · since Fri",
    strip: { label: "Today", entries: [{ lead: "10:00", text: "Standup", flag: "no RSVP yet" }, { lead: "", text: "Review", flag: "" }] },
    groups: [
      { id: "needs", title: "Needs you", empty: "", emphasis: "high", count: "need you" },
      { id: "wait", title: "Waiting", empty: "", emphasis: "normal", fold: 5, more: 2 },
      { id: "done", title: "Done", empty: "" },
    ],
    actions: [{ action: "fix", label: "Run again", input: {} }],
    items: [
      {
        title: "Fix rounding",
        link: null,
        group: "needs",
        lines: [],
        ref: "PRJ-1",
        links: [{ text: "sample#4", url: "https://example.com/pr/4" }],
        tone: "bad",
        kind: "My PR",
        age: "2d",
        quotes: [{ who: "Sam", where: "on the PR", text: "extract this?" }],
        chips: [{ text: "failing", tone: "bad", label: "CI" }],
        actions: [{ action: "fix", label: "Fix", input: {}, primary: true }],
      },
    ],
  })
})

test("caps: 3 links, 3 quotes, 8 strip entries, 4 counts, 2 panel actions; bad values dropped", () => {
  const many = <T>(n: number, make: (index: number) => T): T[] => Array.from({ length: n }, (_, index) => make(index))
  const view = parsePanelAnswer(
    {
      api: 1,
      groups: [{ id: "a", title: "A", more: -1, fold: 1.5 }],
      counts: [...many(6, (index) => ({ n: index, text: `c${index}`, high: index === 0, group: index === 1 ? "a" : "nope" })), { n: "3", text: "x" }],
      strip: { entries: many(12, (index) => ({ text: `e${index}` })) },
      actions: many(5, () => ({ action: "fix" })),
      items: [{ title: "t", ref: "x".repeat(80), tone: "pink", kind: 3, links: many(5, (index) => ({ text: `l${index}`, url: `https://example.com/${index}` })), quotes: many(5, (index) => ({ who: `w${index}`, text: "q" })) }],
    },
    declared,
  )
  if (!view.ok) throw new Error("not ok")
  expect(view.groups[0]).toEqual({ id: "a", title: "A", empty: "" })
  expect(view.counts).toEqual([
    { n: 0, text: "c0", high: true, group: null },
    { n: 1, text: "c1", high: false, group: "a" },
    { n: 2, text: "c2", high: false, group: null },
    { n: 3, text: "c3", high: false, group: null },
  ])
  expect(view.strip?.entries).toHaveLength(8)
  expect(view.strip?.label).toBe("")
  expect(view.actions).toHaveLength(2)
  const [item] = view.items
  expect(item?.ref).toHaveLength(40)
  expect(item?.tone).toBeUndefined()
  expect(item?.kind).toBeUndefined()
  expect(item?.links).toHaveLength(3)
  expect(item?.quotes?.map((quote) => quote.where)).toEqual(["", "", ""])
})

test("open: a plain, capped button label; empty or not text is left out", () => {
  const view = parsePanelAnswer({ api: 1, items: [{ title: "a", link: "https://example.com/1", open: "Open\nincident" }, { title: "b", open: "x".repeat(50) }, { title: "c", open: "" }, { title: "d", open: 3 }] })
  if (!view.ok) throw new Error("not ok")
  expect(view.items.map((item) => item.open)).toEqual(["Open incident", `${"x".repeat(29)}…`, undefined, undefined])
  const panels = (items: unknown[]) => ({ enabled: true, panels: [{ extension: "e", id: "p", title: "P", view: { ...view, items }, setup: null }] })
  expect(isPanelsView(panels(view.items))).toBe(true)
  expect(isPanelsView(panels([{ ...view.items[0], open: 3 }]))).toBe(false)
})

test("the page's check accepts the new fields and refuses bad ones", () => {
  const view = parsePanelAnswer({ api: 1, subtitle: "s", counts: [{ n: 1, text: "x" }], groups: [{ id: "a", title: "A", emphasis: "low" }], items: [{ title: "t", ref: "r", tone: "ok", quotes: [{ who: "w", text: "q" }] }] })
  const panels = (v: unknown) => ({ enabled: true, panels: [{ extension: "e", id: "p", title: "P", view: v, setup: null, chat: "w1:p1" }] })
  expect(isPanelsView(panels(view))).toBe(true)
  expect(isPanelsView(panels({ ...view, subtitle: 3 }))).toBe(false)
  expect(isPanelsView(panels({ ...view, groups: [{ id: "a", title: "A", empty: "", emphasis: "loud" }] }))).toBe(false)
  if (!view.ok) throw new Error("not ok")
  expect(isPanelsView(panels({ ...view, items: [{ ...view.items[0], tone: "pink" }] }))).toBe(false)
  expect(isPanelsView({ enabled: true, panels: [{ extension: "e", id: "p", title: "P", view, setup: null, chat: 1 }] })).toBe(false)
})

test("a panel may read one of its own declared actions only", () => {
  const manifest = { api: 1, name: "sample", version: "1", commands: { run: ["node", "bin/run.mjs"] }, contributes: { actions: [{ id: "brief", label: "Run", command: "run" }], panels: [{ id: "p", title: "P", command: "run", reads: "brief" }] } }
  const parsed = parseManifest(manifest)
  expect(parsed.ok && parsed.value.panels[0]?.reads).toBe("brief")
  expect(parseManifest({ ...manifest, contributes: { ...manifest.contributes, panels: [{ id: "p", title: "P", command: "run", reads: "other" }] } }).ok).toBe(false)
})
