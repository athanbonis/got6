import { lineLook, shellPoint, weightsOf } from "./shellGeometry.js"
import { defaultLayers } from "./shellLayers.js"
import { shapeAt } from "./shellSizing.js"

// The shell at rest as SVG paths, from the same shape, layers and sizing the canvas uses (so the tab-bar icon is the same shell).
// A still frame of the idle shell, in a px-by-px box; stroke with currentColor, width and opacity as given.

export interface ShellPath {
  d: string
  width: number
  opacity: number
}

const REST_T = 1.3 // the canvas's starting clock

export function shellPaths(px: number, dpr: number): ShellPath[] {
  const shape = shapeAt(px, dpr)
  const layers = defaultLayers("idle")
  const weights = weightsOf("idle")
  const sc = Math.min(px / shape.vw, px / shape.vh)
  const out: ShellPath[] = []
  for (let i = layers.length - 1; i >= 0; i--) {
    for (let j = 0; j < shape.lines; j++) {
      const q = shape.lines > 1 ? j / (shape.lines - 1) - 0.5 : 0
      const look = lineLook({ hair: shape.hair, weights, busy: 0, hot: 0, q, layer: i, faint: layers[i].faint, reduce: false, flash: 0 })
      let d = ""
      for (let z = 0; z <= shape.points; z++) {
        const p = shellPoint({ r: (z * Math.PI * 2) / shape.points, q, layer: i, t: REST_T, weights, busy: 0, hot: 0, age: 0, reduce: false, guilloche: shape.guilloche })
        d += `${z ? "L" : "M"}${(px / 2 + sc * p.x).toFixed(2)} ${(px / 2 + sc * p.y).toFixed(2)}`
      }
      out.push({ d: `${d}Z`, width: look.width, opacity: Math.min(1, look.alpha * shape.ink) })
    }
  }
  return out
}
