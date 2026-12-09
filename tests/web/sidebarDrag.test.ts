import { expect, test } from "vitest"
import { blockKey, dropTarget, headerKey, markEdge, spaceKey, type DropRow } from "../../web/src/sidebarDrag.js"

// Group g1: c, d; group g2: empty; Spaces, last: a, b. Rows are 20px tall.
const ROWS: DropRow[] = [
  { kind: "header", groupId: "g1", top: 0, bottom: 20 },
  { kind: "space", spaceId: "c", groupId: "g1", top: 20, bottom: 40 },
  { kind: "space", spaceId: "d", groupId: "g1", top: 40, bottom: 60 },
  { kind: "header", groupId: "g2", top: 100, bottom: 120 },
  { kind: "header", groupId: null, top: 160, bottom: 180 },
  { kind: "space", spaceId: "a", groupId: null, top: 180, bottom: 200 },
  { kind: "space", spaceId: "b", groupId: null, top: 200, bottom: 220 },
]

const space = (id: string, groupId: string | null) => ({ kind: "space" as const, id, groupId })

test("a space dropped on the top half of a row goes before it, on the bottom half after it", () => {
  expect(dropTarget(space("a", null), ROWS, 25)).toEqual({ drop: { kind: "space", groupId: "g1", before: "c" }, mark: { key: spaceKey("c"), edge: "before" } })
  expect(dropTarget(space("a", null), ROWS, 35)).toEqual({ drop: { kind: "space", groupId: "g1", before: "d" }, mark: { key: spaceKey("c"), edge: "after" } })
  expect(dropTarget(space("a", null), ROWS, 55)).toEqual({ drop: { kind: "space", groupId: "g1", before: null }, mark: { key: spaceKey("d"), edge: "after" } })
  expect(dropTarget(space("c", "g1"), ROWS, 185)?.drop).toEqual({ kind: "space", groupId: null, before: "a" })
})

test("a space dropped on a header joins that section last", () => {
  expect(dropTarget(space("a", null), ROWS, 110)).toEqual({ drop: { kind: "space", groupId: "g2", before: null }, mark: { key: headerKey("g2"), edge: "into" } })
  expect(dropTarget(space("c", "g1"), ROWS, 170)).toEqual({ drop: { kind: "space", groupId: null, before: null }, mark: { key: headerKey(null), edge: "into" } })
})

test("in a gap the nearest row decides; dropping where it already is does nothing", () => {
  expect(dropTarget(space("a", null), ROWS, 65)?.drop).toEqual({ kind: "space", groupId: "g1", before: null })
  expect(dropTarget(space("a", null), ROWS, 95)?.drop).toEqual({ kind: "space", groupId: "g2", before: null })
  expect(dropTarget(space("a", null), ROWS, 185)).toBeNull()
  expect(dropTarget(space("a", null), ROWS, 205)).toBeNull()
  expect(dropTarget(space("a", null), ROWS, 195)).toBeNull()
  expect(dropTarget(space("b", null), ROWS, 170)).toBeNull()
  expect(dropTarget(space("a", null), ROWS, 170)?.drop).toEqual({ kind: "space", groupId: null, before: null })
  expect(dropTarget(space("a", null), [], 10)).toBeNull()
})

test("a group goes before or after the group under the pointer; over Spaces it goes last, never into it", () => {
  const g2 = { kind: "group" as const, id: "g2" }
  expect(dropTarget(g2, ROWS, 5)).toEqual({ drop: { kind: "group", before: "g1" }, mark: { key: blockKey("g1"), edge: "before" } })
  // g1's block runs 0 to 60, so 50 is its bottom half: after g1 is where g2 already is.
  expect(dropTarget(g2, ROWS, 50)).toBeNull()
  expect(dropTarget(g2, ROWS, 190)).toBeNull()
  const g1 = { kind: "group" as const, id: "g1" }
  expect(dropTarget(g1, ROWS, 115)).toEqual({ drop: { kind: "group", before: null }, mark: { key: blockKey("g2"), edge: "after" } })
  expect(dropTarget(g1, ROWS, 190)).toEqual({ drop: { kind: "group", before: null }, mark: { key: blockKey("g2"), edge: "after" } })
  expect(dropTarget(g1, ROWS, 105)).toBeNull()
  expect(dropTarget(g1, ROWS.slice(4), 170)).toBeNull()
})

test("a row shows the mark only when it is the marked one", () => {
  expect(markEdge({ key: spaceKey("a"), edge: "after" }, spaceKey("a"))).toBe("after")
  expect(markEdge({ key: spaceKey("a"), edge: "after" }, spaceKey("b"))).toBeNull()
  expect(markEdge(null, spaceKey("a"))).toBeNull()
})
