import { shellPaths } from "./shellPaths.js"

// The logo and app icons as SVG text, from the same shape, layers and sizing as the live shell (see scripts/renderShellAssets.ts).

export interface ShellSvgInput {
  w: number
  h: number
  // The shell's box (it is centred in w by h).
  px: number
  fg: string
  bg?: string
  // Corner radius of the tile.
  round?: number
  // Draw the look of this size into the box (a favicon is drawn with the 16px look).
  as?: number
  // 2 turns the 0.6px hairline into a 1.2px line.
  lineScale?: number
  // The unread dot, with its classes in the favicon's style block.
  dot?: boolean
}

const UNREAD_STYLE = ".unread{fill:#c2410c;stroke:#ffffff}@media (prefers-color-scheme:dark){.unread{fill:#f08a5d;stroke:#151513}}"

export function shellSvg(i: ShellSvgInput): string {
  const paths = shellPaths(i.px, 1, { as: i.as, lineScale: i.lineScale })
  const body = paths.map((p) => `<path d="${p.d}" stroke-width="${p.width.toFixed(3)}" stroke-opacity="${p.opacity.toFixed(3)}"/>`).join("")
  const tile = i.bg === undefined ? "" : `<rect width="${i.w}" height="${i.h}"${i.round ? ` rx="${i.round}"` : ""} fill="${i.bg}"/>`
  const dot = i.dot ? `<circle class="unread" cx="49.5" cy="14.5" r="10" stroke-width="3.5"/>` : ""
  const style = i.dot ? `<style>${UNREAD_STYLE}</style>` : ""
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${i.w}" height="${i.h}" viewBox="0 0 ${i.w} ${i.h}">${style}${tile}<g transform="translate(${(i.w - i.px) / 2} ${(i.h - i.px) / 2})" fill="none" stroke="${i.fg}" stroke-linejoin="round" stroke-linecap="round">${body}</g>${dot}</svg>`
}

// Shell and the word, side by side, for a header or a README.
export function wordmarkSvg(ink: string): string {
  const mark = shellSvg({ w: 64, h: 64, px: 64, fg: ink, lineScale: 2 })
  const inner = mark.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "")
  return `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="64" viewBox="0 0 220 64"><title>Got6</title>${inner}<text x="76" y="44" font-family="Georgia, 'Times New Roman', serif" font-size="38" font-weight="600" fill="${ink}">Got6</text></svg>`
}
