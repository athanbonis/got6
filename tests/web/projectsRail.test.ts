import { readFileSync } from "node:fs"
import { expect, test } from "vitest"
import { railFoldLabel, railSections, railShown, readRailFolded, WIDE_QUERY, writeRailFolded } from "../../web/src/railState.js"
import { sideJobsNeedYou } from "../../web/src/sideJobs.js"

function store() {
  const map = new Map<string, string>()
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) }
}

test("the rail is open by default and its fold is kept per device", () => {
  const kept = store()
  expect(readRailFolded(kept)).toBe(false)
  writeRailFolded(kept, true)
  expect(readRailFolded(kept)).toBe(true)
  writeRailFolded(kept, false)
  expect(readRailFolded(kept)).toBe(false)
  expect(readRailFolded(null)).toBe(false)
})

test("a blocked store neither throws nor folds", () => {
  const blocked = { getItem: () => { throw new Error("blocked") }, setItem: () => { throw new Error("blocked") } }
  expect(readRailFolded(blocked)).toBe(false)
  expect(() => writeRailFolded(blocked, true)).not.toThrow()
})

test("the rail shows on every wide window, with no project too, never on phones", () => {
  expect(railShown(true)).toBe(true)
  expect(railShown(false)).toBe(false)
  expect(WIDE_QUERY).toBe("(min-width: 900px)")
})

test("the rail is wired in only on the Lead page, behind the wide check", () => {
  const pane = readFileSync("web/src/LeadHomePane.tsx", "utf8")
  expect(pane).toContain("railShown(wide)")
  expect(pane).toContain("rail ? <ProjectsRail")
  // Wide windows drop the menu button; the phone's drawer stays as it is.
  expect(pane).toContain("const drawer = rail ? null : (")
  expect(pane).toContain("<ProjectsDrawer lines={projects} slot={props.railSlot}>")
})

test("the rail lists projects under their groups, ungrouped ones last, each part in its own order", () => {
  const lines = [{ id: "c" }, { id: "a" }, { id: "b" }, { id: "d" }]
  const groups = [
    { id: "g1", spaceIds: ["a", "b"], collapsed: false },
    { id: "g2", spaceIds: ["d"], collapsed: true },
  ]
  const sections = railSections(lines, groups)
  expect(sections.groups.map((section) => section.lines.map((line) => line.id))).toEqual([["a", "b"], []])
  expect(sections.ungrouped.map((line) => line.id)).toEqual(["c"])
  expect(railSections(lines, []).ungrouped).toEqual(lines)
})

test("the folded clock gets a dot only when a missed or failed one waits", () => {
  expect(sideJobsNeedYou([])).toBe(false)
  expect(sideJobsNeedYou([{ needs: false }])).toBe(false)
  expect(sideJobsNeedYou([{ needs: false }, { needs: true }])).toBe(true)
})

test("the fold button says what it does", () => {
  expect(railFoldLabel(false)).toBe("Hide projects")
  expect(railFoldLabel(true)).toBe("Show projects")
})

test("desktop: Ask / Auto sits in the composer row, the phone keeps it in the top bar", () => {
  const pane = readFileSync("web/src/LeadHomePane.tsx", "utf8")
  expect(pane).toContain("{wide && <LeadModeSwitch />}")
  expect(pane).toContain("<LeadModeLabel slot={wide ? null : props.liveSlot} />")
  const composer = readFileSync("web/src/Composer.tsx", "utf8")
  expect(composer).toContain("const hasTools = !wide && props.formatAside !== undefined")
  expect(composer).toContain("{wide && props.formatAside !== undefined && <span className=\"composer-aside-row\">")
})

test("the top bar is not inset to the centred column", () => {
  const css = readFileSync("web/src/phoneLayout.css", "utf8")
  const wide = css.slice(css.indexOf("@media (min-width: 960px)"))
  expect(wide).not.toContain(".topbar")
})

test("desktop: the chat and the first-run page keep Ask / Auto in their box", () => {
  const pane = readFileSync("web/src/LeadHomePane.tsx", "utf8")
  expect(pane.match(/\{wide && <LeadModeSwitch \/>\}/g)?.length).toBe(2)
})

test("the rail has no box and no line: one surface with the chat", () => {
  const css = readFileSync("web/src/projectsRail.css", "utf8")
  const rail = /\.lead-rail \{([^}]*)\}/.exec(css)?.[1]
  expect(rail).toMatch(/background: none/)
  expect(rail).toMatch(/border: 0;/)
  expect(rail).not.toMatch(/border-left/)
})
