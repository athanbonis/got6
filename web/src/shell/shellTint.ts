// The working tint of a layer: how far its lines move from the text colour to the working colour. Pure.

// weight: how much the shell is working or asking (0..1). breath: the shell's breathing, sin(t * 1.2), -1..1 (0 for reduced motion).
// Between 0.4 and 0.65 of the way to the working colour at full weight: a tint of the line, not a new colour.
export function workingTint(weight: number, breath: number): number {
  return Math.max(0, Math.min(1, weight)) * (0.52 + 0.13 * breath)
}

function channels(css: string): [number, number, number] | null {
  const m = /^(?:rgba?\(|color\(srgb\s+)([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(css.trim())
  if (m === null) return null
  const k = css.trim().startsWith("color(") ? 255 : 1
  return [Number(m[1]) * k, Number(m[2]) * k, Number(m[3]) * k]
}

// Mixes two resolved CSS colours (rgb() or color(srgb …)); k 0 is a, 1 is b. Anything else gives b.
export function mixColors(a: string, b: string, k: number): string {
  const x = channels(a)
  const y = channels(b)
  if (x === null || y === null) return b
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * k))
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
}
