// Renders the logo and app icons from the shell's own code (web/src/shell: shape, layers, sizing), so they follow the shell when it changes.
// Usage: PW_DIR=<folder with playwright-core> CHROME_PATH=<chromium> npx tsx scripts/renderShellAssets.ts [--check]
// Writes web/public (favicons, apple-touch, icon-192/512) and docs/brand (splash, social, wordmark). --check lists what it would write.
import { mkdirSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { shellSvg, wordmarkSvg } from "../web/src/shell/shellAssetSvg.js"

const root = path.resolve(import.meta.dirname, "..")
const INK = "#FAF9F5"
const TILE = "#1F1E1B"
const LINE = 2 // a 1.2 css px line on the large renders

interface Asset {
  file: string
  svg: string
  // PNG output: the page size and pixel ratio; omitted for an SVG file.
  png?: { w: number; h: number; dsf: number }
}

const icon = (size: number, round: number): string => shellSvg({ w: size, h: size, px: Math.round(size * 1.3), fg: INK, bg: TILE, round, lineScale: LINE })

const assets: Asset[] = [
  // The favicon is drawn with the 16px look (3 rings), which also holds at 32.
  { file: "web/public/favicon.svg", svg: shellSvg({ w: 64, h: 64, px: 52, fg: INK, bg: TILE, round: 16, as: 16 }) },
  { file: "web/public/favicon-unread.svg", svg: shellSvg({ w: 64, h: 64, px: 52, fg: INK, bg: TILE, round: 16, as: 16, dot: true }) },
  { file: "web/public/apple-touch-icon.png", svg: icon(180, 0), png: { w: 180, h: 180, dsf: 1 } },
  { file: "web/public/icon-192.png", svg: icon(192, 48), png: { w: 192, h: 192, dsf: 1 } },
  { file: "web/public/icon-512.png", svg: icon(512, 128), png: { w: 512, h: 512, dsf: 1 } },
  { file: "docs/brand/splash.png", svg: shellSvg({ w: 390, h: 844, px: 420, fg: INK, bg: TILE, lineScale: LINE }), png: { w: 390, h: 844, dsf: 3 } },
  { file: "docs/brand/social.png", svg: shellSvg({ w: 1200, h: 630, px: 800, fg: INK, bg: TILE, lineScale: LINE }), png: { w: 1200, h: 630, dsf: 1 } },
  { file: "docs/brand/wordmark.svg", svg: wordmarkSvg("#1F1E1B") },
  { file: "docs/brand/wordmark-light.svg", svg: wordmarkSvg(INK) },
]

if (process.argv.includes("--check")) {
  for (const a of assets) console.log(a.file, a.png ? `${a.png.w * a.png.dsf}x${a.png.h * a.png.dsf}` : "svg")
  process.exit(0)
}

for (const a of assets.filter((x) => !x.png)) {
  mkdirSync(path.dirname(path.join(root, a.file)), { recursive: true })
  writeFileSync(path.join(root, a.file), `${a.svg}\n`)
}
const need = createRequire(`${process.env.PW_DIR ?? process.cwd()}/`)
const { chromium } = (() => {
  try {
    return need("playwright-core")
  } catch {
    return need("playwright")
  }
})()
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
try {
  for (const a of assets.filter((x) => x.png)) {
    const png = a.png!
    const page = await browser.newPage({ viewport: { width: png.w, height: png.h }, deviceScaleFactor: png.dsf })
    await page.setContent(`<!doctype html><body style="margin:0;background:transparent">${a.svg}</body>`)
    mkdirSync(path.dirname(path.join(root, a.file)), { recursive: true })
    await page.screenshot({ path: path.join(root, a.file), omitBackground: true, clip: { x: 0, y: 0, width: png.w, height: png.h } })
    await page.close()
  }
} finally {
  await browser.close()
}
