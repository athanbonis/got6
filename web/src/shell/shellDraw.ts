import { ease, explodeLook, finishedFlash, lineLook, shellPoint, type ShellShape, type Weights } from "./shellGeometry.js"
import type { ShellLayer } from "./shellLayers.js"
import { mixColors, workingTint } from "./shellTint.js"

// The canvas side of the shell: reads the theme's colours and strokes the layers. Thin; the math is in shellGeometry.ts.

export interface ShellColors {
  text: string
  muted: string
  needs: string
  // The working token; drawing mixes it into the line colour.
  working: string
  rule: string
  display: string
  ui: string
}

const TOKENS = { text: "--text", muted: "--muted", needs: "--needs", working: "--working", rule: "--line-strong" } as const

// The theme tokens are light-dark() values; a probe element lets the browser resolve them to plain colours.
export function readShellColors(host: HTMLElement): ShellColors {
  const probe = document.createElement("span")
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none"
  host.appendChild(probe)
  const out: Record<string, string> = {}
  for (const [key, token] of Object.entries(TOKENS)) {
    probe.style.color = `var(${token})`
    out[key] = getComputedStyle(probe).color
  }
  const style = getComputedStyle(host)
  host.removeChild(probe)
  return { text: out.text, muted: out.muted, needs: out.needs, working: out.working, rule: out.rule, display: style.getPropertyValue("--font-display").trim() || "serif", ui: style.getPropertyValue("--font-ui").trim() || "sans-serif" }
}

export interface DrawInput {
  ctx: CanvasRenderingContext2D
  scale: number
  w: number
  h: number
  shape: ShellShape
  layers: readonly ShellLayer[]
  weights: Weights
  t: number
  age: number
  reduce: boolean
  exploded: number
  labels: boolean
  colors: ShellColors
  finished: boolean
  // The layer picked in the spaces view: the others step back.
  selected?: number | null
  // The gap between open layers, in design units; the default when left out.
  gap?: number
}

const GAP = 56

export function drawShell(d: DrawInput): void {
  const { ctx, shape, layers, weights, w, h, colors } = d
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.setTransform(d.scale, 0, 0, d.scale, 0, 0)
  ctx.lineJoin = "round"
  ctx.lineCap = "round"
  const sc = Math.min(w / shape.vw, h / shape.vh)
  const ex = ease(d.exploded)
  const look = explodeLook(ex, d.gap)
  const flash = finishedFlash(d.reduce, d.finished, d.age)
  const cx = w / 2 + sc * look.shift
  const cy = h / 2
  const mid = (layers.length - 1) / 2
  if (ex > 0.02 && d.labels) {
    ctx.save()
    ctx.globalAlpha = 0.3 * ex
    ctx.strokeStyle = colors.muted
    ctx.lineWidth = 0.6
    ctx.setLineDash([2, 4])
    ctx.beginPath()
    ctx.moveTo(cx, cy - sc * (mid * (d.gap ?? GAP) + 50) * ex)
    ctx.lineTo(cx, cy + sc * (mid * (d.gap ?? GAP) + 50) * ex)
    ctx.stroke()
    ctx.restore()
  }
  const rows: { y: number; layer: ShellLayer; dim: boolean }[] = []
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i]
    const hotNow = layer.hot && weights[3] > 0 ? weights[3] : 0
    const busy = (weights[2] + weights[3]) * layer.busy
    const bob = d.reduce ? 0 : ex * 2.5 * Math.sin(d.t * 0.7 + i * 1.3)
    const oy = cy + sc * ((i - mid) * look.gap + bob)
    const picked = d.selected === undefined || d.selected === null ? 1 : d.selected === i ? 1.5 : 0.28
    const tint = layer.working ? workingTint(weights[2] + weights[3], d.reduce ? 0 : Math.sin(d.t * 1.2)) : 0
    ctx.strokeStyle = hotNow > 0.02 ? colors.needs : tint > 0.01 ? mixColors(colors.text, colors.working, tint) : colors.text
    for (let j = 0; j < shape.lines; j++) {
      const q = shape.lines > 1 ? j / (shape.lines - 1) - 0.5 : 0
      const st = lineLook({ hair: shape.hair, weights, busy, hot: hotNow, q, layer: i, faint: layer.faint, reduce: d.reduce, flash })
      ctx.lineWidth = st.width * (picked > 1 ? 1.3 : 1)
      ctx.globalAlpha = Math.min(1, st.alpha * shape.ink * Math.min(picked, 1))
      ctx.beginPath()
      for (let z = 0; z <= shape.points; z++) {
        const p = shellPoint({ r: (z * Math.PI * 2) / shape.points, q, layer: i, t: d.t, weights, busy, hot: hotNow, age: d.age, reduce: d.reduce, guilloche: shape.guilloche })
        const px = cx + sc * p.x * look.scale
        const py = oy + sc * p.y * look.scale * look.flatten
        if (z) ctx.lineTo(px, py)
        else ctx.moveTo(px, py)
      }
      ctx.stroke()
    }
    if (d.labels && ex > 0.02 && layer.label !== null) rows.push({ y: oy, layer, dim: picked < 1 })
  }
  ctx.globalAlpha = 1
  if (!d.labels || ex <= 0.02) return
  const fs = w > 520 ? 15 : 13.5
  const fsub = fs - 3
  const lx = w / 2 + sc * 45
  // Rows closer than two lines of text (a phone's width): the name alone, centred on its rule; the sub line is left to the page's list.
  const showSub = sc * look.gap >= fs + fsub + 6
  for (const row of rows) {
    const hot = row.layer.hot
    ctx.globalAlpha = ex * ex * (row.layer.faint ? 0.7 : 1) * (row.dim ? 0.4 : 1)
    ctx.strokeStyle = colors.rule
    ctx.lineWidth = 0.7
    ctx.beginPath()
    ctx.moveTo(cx + sc * 128, row.y)
    ctx.lineTo(lx - 8, row.y)
    ctx.stroke()
    ctx.textBaseline = "alphabetic"
    ctx.textAlign = "left"
    ctx.fillStyle = hot ? colors.needs : colors.text
    ctx.font = `${fs}px ${colors.display}`
    ctx.fillText(row.layer.label ?? "", lx, showSub ? row.y - 1 : row.y + fs * 0.32)
    if (!showSub) continue
    ctx.fillStyle = hot ? colors.needs : colors.muted
    ctx.font = `${fsub}px ${colors.ui}`
    ctx.fillText(row.layer.sub, lx, row.y + fsub + 3)
  }
  ctx.globalAlpha = 1
}
