import { readFileSync } from "node:fs"
import { expect, test } from "vitest"
import { railShown, readRailFolded, WIDE_QUERY, writeRailFolded } from "../../web/src/railState.js"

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

test("the rail shows on wide windows with a project, never on phones", () => {
  expect(railShown(true, 2)).toBe(true)
  expect(railShown(true, 0)).toBe(false)
  expect(railShown(false, 2)).toBe(false)
  expect(WIDE_QUERY).toBe("(min-width: 900px)")
})

test("the rail is wired in only on the Lead page, behind the wide check", () => {
  const pane = readFileSync("web/src/LeadHomePane.tsx", "utf8")
  expect(pane).toContain("railShown(wide, projects.length)")
  expect(pane).toContain("{rail && <ProjectsRail")
  // The phone's drawer stays as it is.
  expect(pane).toContain("<ProjectsDrawer lines={projects} slot={props.railSlot}>")
})
