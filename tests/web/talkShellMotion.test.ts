import { readFileSync } from "node:fs"
import { expect, test } from "vitest"
import { levelTarget, shellLook, smoothLevel } from "../../web/src/talkShellMotion.js"

test("quiet and bad levels give 0, loud speech gives 1, in between rises", () => {
  expect(levelTarget(0)).toBe(0)
  expect(levelTarget(0.012)).toBe(0)
  expect(levelTarget(Number.NaN)).toBe(0)
  expect(levelTarget(1)).toBe(1)
  expect(levelTarget(0.03)).toBeGreaterThan(0)
  expect(levelTarget(0.06)).toBeGreaterThan(levelTarget(0.03))
})

test("smoothing rises faster than it falls and never overshoots", () => {
  const up = smoothLevel(0, 1, 50)
  const down = 1 - smoothLevel(1, 0, 50)
  expect(up).toBeGreaterThan(down)
  expect(smoothLevel(0, 1, 100000)).toBeLessThanOrEqual(1)
  expect(smoothLevel(0.5, 0.5, 16)).toBe(0.5)
  expect(smoothLevel(0.2, 1, -5)).toBe(0.2)
})

test("the look stays near rest when quiet and swells with the level, clamped", () => {
  expect(shellLook(0)).toEqual({ scale: 1, opacity: 0.85 })
  expect(shellLook(1)).toEqual({ scale: 1.12, opacity: 1 })
  expect(shellLook(5)).toEqual(shellLook(1))
  expect(shellLook(Number.NaN)).toEqual(shellLook(0))
})

test("Talk reuses the graph's big ShellCanvas (live, no labels, not pressable), moves only transform and opacity, and holds still with reduced motion", () => {
  const read = (file: string) => readFileSync(new URL(`../../web/src/${file}`, import.meta.url), "utf8")
  const shell = read("TalkShell.tsx")
  expect(shell).toContain('import { ShellCanvas } from "./shell/ShellCanvas.js"')
  expect(shell).toMatch(/<ShellCanvas size="big"[^>]*labels=\{false\}/)
  expect(shell).not.toMatch(/onToggle|onPick|moving=\{false\}/)
  const css = read("voice.css")
  const block = css.slice(css.indexOf(".talk-shell {"), css.indexOf(".talk-label {"))
  expect(block).not.toMatch(/box-shadow|filter|background|width:|margin/)
  expect(block).toContain("prefers-reduced-motion")
  expect(css).not.toContain("talk-orb")
})
