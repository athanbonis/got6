import { expect, test } from "vitest"
import { shellSvg, wordmarkSvg } from "../../web/src/shell/shellAssetSvg.js"
import { sizeLook } from "../../web/src/shell/shellSizing.js"
import { defaultLayers } from "../../web/src/shell/shellLayers.js"

test("an asset is the shell's rings and layers, drawn with the size's own look", () => {
  const svg = shellSvg({ w: 64, h: 64, px: 52, fg: "#fff", as: 16 })
  expect(svg.match(/<path /g)).toHaveLength(sizeLook(16, 1).rings * defaultLayers("idle").length)
})

test("the tile, the dot and the line scale are optional", () => {
  expect(shellSvg({ w: 8, h: 8, px: 8, fg: "#000" })).not.toContain("<rect")
  expect(shellSvg({ w: 8, h: 8, px: 8, fg: "#000", bg: "#111", round: 2, dot: true })).toContain('class="unread"')
  const a = shellSvg({ w: 64, h: 64, px: 64, fg: "#000" }).match(/stroke-width="([\d.]+)"/)![1]
  const b = shellSvg({ w: 64, h: 64, px: 64, fg: "#000", lineScale: 2 }).match(/stroke-width="([\d.]+)"/)![1]
  expect(Number(b)).toBeCloseTo(Number(a) * 2, 2)
})

test("the wordmark names the app", () => {
  expect(wordmarkSvg("#111")).toContain(">Got6<")
})
