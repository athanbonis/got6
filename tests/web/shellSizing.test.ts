import { expect, test } from "vitest"
import { BIG_SHAPE } from "../../web/src/shell/shellGeometry.js"
import { shapeAt, sizeLook, snapToDevice } from "../../web/src/shell/shellSizing.js"
import { shellPaths } from "../../web/src/shell/shellPaths.js"
import { defaultLayers } from "../../web/src/shell/shellLayers.js"

test("rings and line weight by size: fewer and firmer when small, BIG_SHAPE untouched from 65px up", () => {
  const rows = [16, 24, 30, 32, 64].map((px) => sizeLook(px, 1))
  expect(rows.map((r) => r.rings)).toEqual([3, 4, 5, 5, 8])
  expect(rows.map((r) => r.hair)).toEqual([1, 1, 1, 1, 1])
  for (const px of [65, 176, 300, 800]) expect(shapeAt(px, 2)).toEqual(BIG_SHAPE)
})

test("the 33-48px step has fewer rings (the Channel shell adds busy layers) and a light ink", () => {
  expect(sizeLook(44, 1)).toMatchObject({ rings: 3, ink: 0.7 })
  for (const px of [16, 24, 30, 44, 64]) expect(sizeLook(px, 1).rings).toBeLessThan(BIG_SHAPE.lines)
})

test("the line weight is a whole number of device pixels, at least one", () => {
  for (const dpr of [1, 1.5, 2, 3]) {
    for (const px of [16, 24, 30, 32, 64]) {
      const device = sizeLook(px, dpr).hair * dpr
      expect(device).toBeGreaterThanOrEqual(1)
      expect(Math.abs(device - Math.round(device))).toBeLessThan(1e-9)
    }
  }
  expect(snapToDevice(0.9, 3)).toBeCloseTo(1, 9)
  expect(snapToDevice(0.1, 2)).toBe(0.5)
  expect(snapToDevice(1, Number.NaN)).toBe(1)
})

test("only size changes the look: a small shell keeps BIG_SHAPE's proportions and wave", () => {
  const small = shapeAt(24, 2)
  expect({ ...small, lines: 0, hair: 0, ink: 0, points: 0, vw: 0, vh: 0 }).toEqual({ ...BIG_SHAPE, lines: 0, hair: 0, ink: 0, points: 0, vw: 0, vh: 0 })
  expect(small.vw / small.vh).toBeCloseTo(BIG_SHAPE.vw / BIG_SHAPE.vh, 9)
})

test("the tab icon's paths come from the same shape: one per ring and layer, inside the box", () => {
  const paths = shellPaths(24, 2)
  expect(paths).toHaveLength(sizeLook(24, 2).rings * defaultLayers("idle").length)
  for (const p of paths) {
    expect(p.width).toBeGreaterThan(0)
    for (const n of p.d.match(/-?\d+\.\d+/g) ?? []) expect(Math.abs(Number(n) - 12)).toBeLessThan(16)
  }
})

test("16px is the solid 3-ring look, the same as the favicon", () => {
  expect(sizeLook(16, 1)).toMatchObject({ rings: 3, ink: 1.5, zoom: 1.7 })
})
