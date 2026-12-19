import { readFileSync } from "node:fs"
import { expect, test } from "vitest"
import { BIG_FPS, drawDue, fpsOf, frameStep, loopNeeded, MAX_DT, TINY_FPS, type Drawable } from "../../web/src/shell/shellScheduler.js"
import { backdropMode, idleLeft, inputEffect, movedEnough } from "../../web/src/shell/shellIdle.js"
import { BACK_AFTER_MS } from "../../web/src/liveCalm.js"

const item = (over: Partial<Drawable> = {}): Drawable => ({ visible: true, fps: 30, waited: 0, dirty: false, animated: true, ...over })

test("big runs near 30 fps and tiny near 12", () => {
  expect(fpsOf("big")).toBe(BIG_FPS)
  expect(fpsOf("tiny")).toBe(TINY_FPS)
})

test("an animated shell draws at its pace, not every frame", () => {
  expect(drawDue(item({ waited: 0.016 }))).toBe(false)
  expect(drawDue(item({ waited: 1 / 30 }))).toBe(true)
  expect(drawDue(item({ fps: 12, waited: 0.05 }))).toBe(false)
  expect(drawDue(item({ fps: 12, waited: 0.084 }))).toBe(true)
})

test("an offscreen shell never draws", () => {
  expect(drawDue(item({ visible: false, waited: 5, dirty: true }))).toBe(false)
})

test("a still shell draws only when changed, at once", () => {
  expect(drawDue(item({ animated: false, waited: 9 }))).toBe(false)
  expect(drawDue(item({ animated: false, dirty: true, waited: 0 }))).toBe(true)
})

test("the loop pauses while the page is hidden and with no shells", () => {
  expect(frameStep({ now: 1000, last: 900, hidden: true })).toBeNull()
  expect(frameStep({ now: 1100, last: 1000, hidden: false })).toBeCloseTo(0.08)
  expect(frameStep({ now: 9000, last: 1000, hidden: false })).toBe(MAX_DT)
  expect(loopNeeded(0, false)).toBe(false)
  expect(loopNeeded(2, true)).toBe(false)
  expect(loopNeeded(2, false)).toBe(true)
})

test("the idle time is the Live graph's three minutes", () => {
  expect(BACK_AFTER_MS).toBe(180_000)
  expect(idleLeft(0, 60_000)).toBe(120_000)
  expect(idleLeft(0, 180_000)).toBe(0)
  expect(idleLeft(0, 999_999)).toBe(0)
})

test("any input restarts the idle clock and sends a centred shell back", () => {
  const f = { centred: true, exploded: false, onShell: false }
  for (const kind of ["key", "move", "press", "wheel", "touch", "focus"] as const) expect(inputEffect({ ...f, kind })).toEqual({ restart: true, back: true, close: false })
  expect(inputEffect({ ...f, centred: false, kind: "key" })).toEqual({ restart: true, back: false, close: false })
})

test("touching the shell itself keeps it; exploded layers close on Escape or other input, not on a move", () => {
  expect(inputEffect({ kind: "press", centred: true, exploded: false, onShell: true }).back).toBe(false)
  const open = { centred: true, exploded: true, onShell: false }
  expect(inputEffect({ ...open, kind: "key", key: "Escape" })).toEqual({ restart: true, back: false, close: true })
  expect(inputEffect({ ...open, kind: "move" })).toEqual({ restart: true, back: false, close: false })
  expect(inputEffect({ ...open, kind: "key", key: "a" })).toEqual({ restart: true, back: true, close: true })
})

test("pointer jitter is not input", () => {
  expect(movedEnough(null, { x: 1, y: 1 })).toBe(true)
  expect(movedEnough({ x: 10, y: 10 }, { x: 12, y: 11 })).toBe(false)
  expect(movedEnough({ x: 10, y: 10 }, { x: 20, y: 10 })).toBe(true)
})

test("the big shell is mounted only on an empty chat or when idle", () => {
  expect(backdropMode({ empty: false, centred: false, covered: false })).toBe(null)
  expect(backdropMode({ empty: true, centred: false, covered: false })).toBe("empty")
  expect(backdropMode({ empty: false, centred: true, covered: false })).toBe("idle")
  expect(backdropMode({ empty: true, centred: true, covered: false })).toBe("idle")
  expect(backdropMode({ empty: true, centred: true, covered: true })).toBe(null)
})

test("the lead's tiny shell is the feed's last line while it works, and its working text stays for screen readers", () => {
  const channel = readFileSync(new URL("../../web/src/Channel.tsx", import.meta.url), "utf8")
  const line = channel.slice(channel.indexOf("function WorkingLine"), channel.indexOf("type ChannelLine"))
  expect(line).toMatch(/quiet \? \(\s*<span className="visually-hidden">\{text\}<\/span>/)
  expect(line).toContain('aria-live="polite"')
  // Inside the feed, right before it closes: after the last message, above the cards and the box; none when no one works.
  expect(channel).toMatch(/\{inLeadChat && leadShell === null && <ShellGlideTail view=\{shellGlide\} \/>\}[\s\S]*?<\/ol>/)
  expect(channel).toContain("pending: inLeadChat && leadShell === null && workText !== null")
})
