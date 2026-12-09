import { expect, test } from "vitest"
import { helperLabel, helperTitle, LABEL_H, SAT_R, satelliteLayout, type Rect } from "../../web/src/helperNodes.js"

const card = { x: 100, y: 100, w: 200, h: 54 }
const from = { x: 600, y: 360 }
const helper = (id: string, extra: { task?: string; type?: string } = {}) => ({ id, ...extra })
// Neighbours as the graph lays them out: a grid with gaps.
const neighbours: Rect[] = [
  { x: 330, y: 100, w: 200, h: 54 },
  { x: 100, y: 184, w: 200, h: 54 },
  { x: 330, y: 184, w: 200, h: 54 },
]

const inside = (px: number, py: number, r: Rect): boolean => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h
const overlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const dotBox = (n: { x: number; y: number }): Rect => ({ x: n.x - SAT_R, y: n.y - SAT_R, w: SAT_R * 2, h: SAT_R * 2 })
const labelBox = (n: { label: string; labelAt: { x: number; y: number } }): Rect => {
  const w = Array.from(n.label).length * 5.6
  return { x: n.labelAt.x - w / 2, y: n.labelAt.y - LABEL_H, w, h: LABEL_H }
}

test("no helpers, no nodes", () => {
  expect(satelliteLayout(card, from, [])).toEqual({ nodes: [], more: null })
})

test("nodes sit outside every card, on the side away from the centre", () => {
  const { nodes, more } = satelliteLayout(card, from, [helper("a"), helper("b")], neighbours)
  expect(more).toBeNull()
  expect(nodes).toHaveLength(2)
  for (const n of nodes) {
    expect(n.x < card.x + card.w / 2 || n.y < card.y + card.h / 2).toBe(true)
    for (const c of [card, ...neighbours]) {
      expect(overlap(dotBox(n), c)).toBe(false)
      expect(overlap(labelBox(n), c)).toBe(false)
    }
  }
})

test("lines start on the card's edge and never cross another card", () => {
  const list = [helper("a"), helper("b"), helper("c"), helper("d")]
  const { nodes } = satelliteLayout(card, from, list, neighbours)
  for (const n of nodes) {
    const { x1, y1, x2, y2 } = n.line
    const onEdge = Math.abs(x1 - card.x) < 1e-6 || Math.abs(x1 - card.x - card.w) < 1e-6 || Math.abs(y1 - card.y) < 1e-6 || Math.abs(y1 - card.y - card.h) < 1e-6
    expect(onEdge).toBe(true)
    for (const c of neighbours) {
      for (let t = 0; t <= 1; t += 0.02) expect(inside(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, c)).toBe(false)
    }
  }
})

test("nodes and labels never overlap each other", () => {
  const list = Array.from({ length: 4 }, (_, i) => helper(`h${i}`, { task: `Explore area number ${i}` }))
  const { nodes } = satelliteLayout(card, from, list, neighbours)
  const boxes = nodes.flatMap((n) => [dotBox(n), labelBox(n)])
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i], boxes[j])).toBe(false)
})

test("past the cap the rest fold into a badge on the card", () => {
  const list = Array.from({ length: 7 }, (_, i) => helper(`h${i}`))
  const { nodes, more } = satelliteLayout(card, from, list, [])
  expect(nodes.map((n) => n.id)).toEqual(["h0", "h1", "h2", "h3"])
  expect(more?.count).toBe(3)
  expect(more && inside(more.x, more.y, card)).toBe(true)
  expect(satelliteLayout(card, from, list, [], 2).more?.count).toBe(5)
})

test("no room at all: every helper collapses into the badge", () => {
  const walls: Rect[] = [{ x: -2000, y: -2000, w: 4000, h: 4000 }]
  const { nodes, more } = satelliteLayout(card, from, [helper("a"), helper("b")], walls)
  expect(nodes).toEqual([])
  expect(more?.count).toBe(2)
})

test("a helper whose label has no room folds into the badge", () => {
  // A wall of cards leaves space for one satellite only.
  const crowd: Rect[] = [
    { x: 100, y: 0, w: 200, h: 54 },
    { x: -140, y: 100, w: 200, h: 54 },
    { x: 330, y: 100, w: 200, h: 54 },
    { x: 100, y: 184, w: 200, h: 54 },
  ]
  const { nodes, more } = satelliteLayout(card, from, [helper("a"), helper("b"), helper("c"), helper("d")], crowd)
  expect(nodes.length + (more?.count ?? 0)).toBe(4)
  for (const n of nodes) for (const c of crowd) expect(overlap(labelBox(n), c)).toBe(false)
})

test("label is the named type, else the first words of the task, cut to about 12", () => {
  expect(helperLabel({ type: "Explore", task: "Map the settings pages" })).toBe("Explore")
  expect(helperLabel({ type: "general-purpose", task: "Find where retries are set" })).toBe("Find where")
  expect(helperLabel({ task: "Fix the bug" })).toBe("Fix the bug")
  expect(helperLabel({ task: "Investigate authentication flows" })).toBe("Investigate…")
  expect(helperLabel({ type: "a-very-long-named-type" })).toBe("a-very-long…")
  expect(helperLabel({})).toBe("Helper")
})

test("title shows the task and the model, or same as agent", () => {
  expect(helperTitle({ task: "Map settings", model: "haiku" })).toBe("Map settings\nModel: haiku")
  expect(helperTitle({ task: "Map settings" })).toBe("Map settings\nModel: same as agent")
  expect(helperTitle({ type: "Explore" })).toBe("Explore\nModel: same as agent")
  expect(helperTitle({})).toBe("Helper\nModel: same as agent")
})
