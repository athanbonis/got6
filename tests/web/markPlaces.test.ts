import { expect, test } from "vitest"
import { placeMarks, type MarkLabel, type MarkPlace, type Room } from "../../web/src/leadShell/markPlaces.js"
import { marksRoom } from "../../web/src/leadShell/leadShellCards.js"

// Letters 7 px wide, name lines 16 px, the status 14 px: close to the real ones, wrapped as a browser does.
const CHAR = 7
const LINE = 16
const STATUS = 14

function linesOf(name: string, width: number): number {
  let lines = 1
  let at = 0
  for (const word of name.split(" ")) {
    const w = word.length * CHAR
    if (at > 0 && at + CHAR + w <= width) at += CHAR + w
    else {
      if (at > 0) lines++
      const rows = Math.ceil(w / width)
      lines += rows - 1
      at = w - (rows - 1) * width
    }
  }
  return lines
}

const label = (name: string, index: number): MarkLabel => ({
  id: name,
  drift: [0, 6, 2][index % 3]!,
  word: Math.max(...name.split(" ").map((word) => word.length * CHAR), 60),
  height: (width, lines) => Math.min(lines, linesOf(name, width)) * LINE + STATUS,
})

const LONG = ["Webshop 2.11 Per-Customer Invoices", "Warehouse Label Printing", "Webshop 2.13 Open Baskets", "Storefront PR previews", "Kitchen Screen Zones", "Loyalty Points Import and Export", "Bookings Calendar Sync Rewrite", "Courier Tracking Status Page", "Supplier Price List Uploads", "Staff Rota Phone Notifications"]
const FOLD = "+5 unfinished"

interface Box {
  l: number
  r: number
  t: number
  b: number
}

// The words and the glyph, grown by the drift each way.
function boxes(mark: MarkLabel, at: MarkPlace): Box[] {
  const out = (from: number, to: number, high: number): Box => ({ l: at.left ? at.x - to - mark.drift : at.x + from - mark.drift, r: at.left ? at.x - from + mark.drift : at.x + to + mark.drift, t: at.y - high / 2 - mark.drift, b: at.y + high / 2 + mark.drift })
  return [out(20, 20 + at.width, mark.height(at.width, at.lines ?? 99)), out(1, 11, 10)]
}

const apart = (a: Box, b: Box): number => Math.max(a.l - b.r, b.l - a.r, a.t - b.b, b.t - a.b)

function expectClear(names: readonly string[], spot: { cx: number; cy: number; r: number }, room: Room): Map<string, MarkPlace> {
  const marks = names.map(label)
  const places = placeMarks(marks, spot, room)
  expect(places.size).toBe(names.length)
  const drawn = marks.map((mark) => ({ mark, at: places.get(mark.id)!, boxes: boxes(mark, places.get(mark.id)!) }))
  drawn.forEach((one, i) => {
    for (const box of one.boxes) {
      expect(box.l, one.mark.id).toBeGreaterThanOrEqual(8)
      expect(box.r, one.mark.id).toBeLessThanOrEqual(room.width - 8)
      expect(box.t, one.mark.id).toBeGreaterThanOrEqual(room.top)
      expect(box.b, one.mark.id).toBeLessThanOrEqual(room.bottom)
      const dx = Math.max(box.l, Math.min(spot.cx, box.r)) - spot.cx
      const dy = Math.max(box.t, Math.min(spot.cy, box.b)) - spot.cy
      expect(Math.hypot(dx, dy), one.mark.id).toBeGreaterThan(spot.r)
    }
    for (const other of drawn.slice(i + 1)) {
      for (const a of one.boxes) for (const b of other.boxes) expect(apart(a, b), `${one.mark.id} / ${other.mark.id}`).toBeGreaterThan(0)
      // Tap areas, 44 px or the label's height, do not overlap either.
      const tall = (x: typeof one): number => Math.max(44, x.mark.height(x.at.width, x.at.lines ?? 99))
      if (one.at.left === other.at.left) expect(Math.abs(one.at.y - other.at.y)).toBeGreaterThanOrEqual((tall(one) + tall(other)) / 2)
    }
  })
  return places
}

// A phone with no card: the drawing just over the middle of a 770 px frame.
const phone = (w: number): [{ cx: number; cy: number; r: number }, Room] => [{ cx: w / 2, cy: 365, r: (220 * w * 0.68) / 800 }, { width: w, ...marksRoom(770, 0, 8) }]

test("long names on a phone: whole, clear of each other and the drawing, inside the screen", () => {
  for (const w of [320, 360, 390, 430])
    for (const names of [LONG.slice(0, 6), [...LONG.slice(0, 6), FOLD]]) {
      const places = expectClear(names, ...phone(w))
      for (const place of places.values()) expect(place.lines).toBeNull()
    }
})

test("long, short and one very long word mixed stay clear", () => {
  for (const w of [320, 360, 390, 430]) expectClear(["Internationalisationworkbench", "api", LONG[0]!, "docs", LONG[5]!, "web", FOLD], ...phone(w))
})

test("ten long names and the fold in a wide frame", () => {
  for (const w of [760, 1024, 1280]) expectClear([...LONG, FOLD], { cx: w / 2, cy: 400, r: 200 }, { width: w, ...marksRoom(800, 0, 64) })
})

test("little height, a card open: a side short of room stops its names at two lines, the other keeps them whole", () => {
  // At 222 the right side, two marks above the middle and one below, has to move down to keep its names.
  for (const bottom of [246, 222]) {
    const places = expectClear([...LONG.slice(0, 6), FOLD], { cx: 195, cy: bottom / 2 + 4, r: 50 }, { width: 390, top: 8, bottom })
    const lines = (left: boolean): (number | null)[] => [...new Set([...places.values()].filter((place) => place.left === left).map((place) => place.lines))]
    expect(lines(true)).toEqual([2])
    expect(lines(false)).toEqual([null])
  }
})

test("short names keep their places round the drawing", () => {
  const [spot, room] = phone(390)
  const names = ["infra", "api", "web", "docs", "pay", "app"]
  const places = expectClear(names, spot, room)
  const ring = spot.r * 1.22
  ;[-140, -40, 40, 180, 140, 0].forEach((degrees, i) => {
    const at = places.get(names[i]!)!
    const angle = (degrees * Math.PI) / 180
    expect(Math.hypot(at.x - (spot.cx + ring * Math.cos(angle)), at.y - (spot.cy + ring * Math.sin(angle)))).toBeLessThan(4)
  })
})

test("a taller label moves its neighbour out, and the marks follow the drawing", () => {
  const [spot, room] = phone(390)
  const names = ["infra", "api", "web", "docs", "pay", "app"]
  const short = placeMarks(names.map(label), spot, room)
  const grown = placeMarks(["infra", "api", "web", LONG[0]!, "pay", "app"].map(label), spot, room)
  expect(grown.get("infra")!.y).toBeLessThan(short.get("infra")!.y)
  expect(grown.get("api")!.y).toBe(short.get("api")!.y)
  const lower = placeMarks(names.map(label), { ...spot, cy: spot.cy + 50 }, room)
  expect(lower.get("api")!.y).toBe(short.get("api")!.y + 50)
})

test("no room at all still gives every mark a place of its own", () => {
  const places = placeMarks([...LONG, FOLD].map(label), { cx: 500, cy: 90, r: 40 }, { width: 1000, top: 64, bottom: 120 })
  const left = [...places.values()].filter((place) => place.left).map((place) => place.y).sort((a, b) => a - b)
  expect(places.size).toBe(11)
  left.slice(1).forEach((y, i) => expect(y - left[i]!).toBeGreaterThanOrEqual(44))
  expect(placeMarks([], { cx: 0, cy: 0, r: 0 }, { width: 0, top: 0, bottom: 0 }).size).toBe(0)
})
