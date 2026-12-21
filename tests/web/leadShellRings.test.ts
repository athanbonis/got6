import { expect, test } from "vitest"
import type { ShellLayer } from "../../web/src/shell/shellLayers.js"
import { opensSpace, ringGap, ringRows, ROW_PX, sceneSize } from "../../web/src/leadShell/leadShellRings.js"
import { leadStatusLine } from "../../web/src/leadShell/leadShellStatus.js"

const layer = (id: string, label: string | null): ShellLayer => ({ id, label, sub: "quiet", busy: 0.2, hot: false, working: false, faint: false })
const named = (n: number): ShellLayer[] => Array.from({ length: n }, (_, i) => layer(`s${i}`, `Project ${i}`))

test("lead shell rings: at 390 px every named ring's row stays inside the scene", () => {
  for (const n of [1, 3, 6, 9]) {
    const size = sceneSize({ w: 390, h: 640 }, n)
    const rows = ringRows(named(n), size.w, size.h)
    expect(rows).toHaveLength(n)
    for (const row of rows) {
      expect(row.y - ROW_PX / 2).toBeGreaterThanOrEqual(0)
      expect(row.y + ROW_PX / 2).toBeLessThanOrEqual(size.h)
      expect(row.x).toBeGreaterThan(0)
      expect(row.x + row.w).toBeLessThanOrEqual(size.w)
    }
  }
})

test("lead shell rings: rows are at least 44 px apart", () => {
  const size = sceneSize({ w: 390, h: 640 }, 7)
  const rows = ringRows(named(7), size.w, size.h)
  for (let i = 1; i < rows.length; i++) expect((rows[i]?.y ?? 0) - (rows[i - 1]?.y ?? 0)).toBeGreaterThanOrEqual(44)
})

test("lead shell rings: unnamed fillers get no label", () => {
  const rows = ringRows([layer("a", "Alpha"), layer("f", null), layer("b", "Beta")], 390, 350)
  expect(rows.map((row) => row.name)).toEqual(["Alpha", "Beta"])
})

test("lead shell rings: the gap never drops below the floor and the scene never exceeds the box", () => {
  expect(ringGap(390, 350, 40)).toBeGreaterThanOrEqual(20)
  const size = sceneSize({ w: 390, h: 300 }, 9)
  expect(size.h).toBeLessThanOrEqual(300)
  expect(sceneSize({ w: 0, h: 0 }, 3)).toEqual({ w: 0, h: 0 })
})

test("lead shell rings: 'more' opens the Projects list, others open the project", () => {
  expect(opensSpace("more")).toBe("list")
  expect(opensSpace("s1")).toBe("space")
})

test("lead shell status line: needs first, then asks, then work, then quiet", () => {
  const space = (needs: boolean, working: number) => ({ id: "x", name: "X", agents: 1, working, needs })
  expect(leadStatusLine([space(true, 1), space(true, 0)], 0)).toBe("2 projects need you")
  expect(leadStatusLine([space(true, 0)], 0)).toBe("1 project needs you")
  expect(leadStatusLine([space(false, 0)], 3)).toBe("3 asks wait for you")
  expect(leadStatusLine([space(false, 2)], 0)).toBe("2 agents working")
  expect(leadStatusLine([], 0)).toBe("All quiet")
})

test("lead shell rings: in a wide desktop pane the labels stay inside the pane", () => {
  for (const pane of [{ w: 1000, h: 700 }, { w: 640, h: 650 }, { w: 880, h: 560 }, { w: 1280, h: 780 }]) {
    for (const n of [3, 6, 9]) {
      const size = sceneSize(pane, n)
      expect(size.w).toBeLessThanOrEqual(pane.w)
      expect(size.h).toBeLessThanOrEqual(pane.h)
      for (const row of ringRows(named(n), size.w, size.h)) {
        expect(row.x + row.w).toBeLessThanOrEqual(size.w)
        expect(row.y - ROW_PX / 2).toBeGreaterThanOrEqual(0)
        expect(row.y + ROW_PX / 2).toBeLessThanOrEqual(size.h)
      }
    }
  }
})
