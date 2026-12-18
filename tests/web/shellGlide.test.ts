import { expect, test } from "vitest"
import { onLightPage, shapeAt, tailShape, TAIL_BOX_PX, TAIL_LOOK_PX, TAIL_PAD_PX } from "../../web/src/shell/shellSizing.js"
import { decideGlide, AVATAR_PX, glideMove, glideOffsets, SHELL_DRAWN_PX, GLIDE_MS, snapshotOf, SWAP_MS, TRAVEL_MS, type GlideMessage } from "../../web/src/shell/shellGlide.js"

const at = (min: number): string => new Date(Date.UTC(2026, 0, 1, 12, min)).toISOString()
const prompt = (id: string, min: number): GlideMessage => ({ id, kind: "prompt", at: at(min) })
const reply = (id: string, min: number): GlideMessage => ({ id, kind: "reply", at: at(min) })
const before: GlideMessage[] = [reply("r0", 1), prompt("p1", 5)]
const shown = snapshotOf("lead", true, before)
const arrive = (prev: ReturnType<typeof snapshotOf> | null, messages: GlideMessage[], more: Partial<{ spaceId: string; reduced: boolean; inFlight: boolean }> = {}) =>
  decideGlide(prev, { spaceId: "lead", messages, reduced: false, inFlight: false, ...more })

test("a reply that lands live while the shell shows glides to that reply", () => {
  expect(arrive(shown, [...before, reply("r1", 6)])).toEqual({ kind: "glide", id: "r1" })
})

test("the first render (a reload) never glides, even with a reply on screen", () => {
  expect(arrive(null, [...before, reply("r1", 6)])).toBeNull()
})

test("messages loaded after an empty first render do not glide", () => {
  expect(arrive(snapshotOf("lead", true, []), [...before, reply("r1", 6)])).toBeNull()
})

test("old messages arriving from history do not glide", () => {
  expect(arrive(shown, [reply("old", 0), ...before])).toBeNull()
  expect(arrive(shown, [reply("old", 3), ...before])).toBeNull()
})

test("no glide if the shell was not showing", () => {
  expect(arrive(snapshotOf("lead", false, before), [...before, reply("r1", 6)])).toBeNull()
})

test("switching chats never glides", () => {
  expect(arrive(snapshotOf("other", true, before), [...before, reply("r1", 6)])).toBeNull()
})

test("a prompt or other message is not a reply", () => {
  expect(arrive(shown, [...before, prompt("p2", 6)])).toBeNull()
})

test("two replies landing together: one glide, to the first", () => {
  expect(arrive(shown, [...before, reply("r1", 6), reply("r2", 6)])).toEqual({ kind: "glide", id: "r1" })
})

test("a second reply while a glide runs does not start another", () => {
  const first = arrive(shown, [...before, reply("r1", 6)])
  expect(first).not.toBeNull()
  // The shell is gone by the next render, and a glide is running.
  const after = snapshotOf("lead", false, [...before, reply("r1", 6)])
  expect(arrive(after, [...before, reply("r1", 6), reply("r2", 7)], { inFlight: true })).toBeNull()
  // Even if the lead is working again and the shell shows, the running glide holds.
  const again = snapshotOf("lead", true, [...before, reply("r1", 6)])
  expect(arrive(again, [...before, reply("r1", 6), reply("r2", 7)], { inFlight: true })).toBeNull()
})

test("after a glide ends the next live reply glides again", () => {
  const msgs = [...before, reply("r1", 6), prompt("p2", 8)]
  expect(arrive(snapshotOf("lead", true, msgs), [...msgs, reply("r2", 9)])).toEqual({ kind: "glide", id: "r2" })
})

test("reduced motion fades instead of gliding", () => {
  expect(arrive(shown, [...before, reply("r1", 6)], { reduced: true })).toEqual({ kind: "fade", id: "r1" })
  expect(arrive(null, [...before, reply("r1", 6)], { reduced: true })).toBeNull()
})

test("the glide is 450 ms: the shell lands, swaps with the avatar, and only then the bubble comes in", () => {
  expect(GLIDE_MS).toBe(450)
  const { travel, swap } = glideOffsets()
  expect(travel).toBeCloseTo(TRAVEL_MS / GLIDE_MS)
  expect(swap).toBeCloseTo((TRAVEL_MS + SWAP_MS) / GLIDE_MS)
  expect(swap).toBeLessThan(1)
})

test("the shell lands on the avatar's centre, shrunk to the avatar's size", () => {
  const { dx, dy, scale } = glideMove({ x: 195, y: 300 }, { x: 28, y: 310 })
  expect(dx).toBe(-167)
  expect(dy).toBe(10)
  expect(scale).toBeCloseTo(22 / 44)
})

test("draws a 44px look in a roomier box, and the glide lands on the 22px avatar", () => {
  expect(TAIL_LOOK_PX).toBe(44)
  expect(TAIL_BOX_PX).toBeGreaterThan(TAIL_LOOK_PX)
  expect(TAIL_PAD_PX * 2 + TAIL_LOOK_PX).toBe(TAIL_BOX_PX)
  expect(tailShape(2, false)).toEqual(shapeAt(44, 2))
  expect(SHELL_DRAWN_PX).toBe(TAIL_LOOK_PX)
  expect(glideMove({ x: 195, y: 300 }, { x: 40, y: 330 })).toEqual({ dx: -155, dy: 30, scale: AVATAR_PX / 44 })
})

test("makes the lines firmer on a light page only", () => {
  expect(onLightPage("rgb(20, 22, 26)")).toBe(true)
  expect(onLightPage("rgb(240, 240, 240)")).toBe(false)
  expect(onLightPage("nonsense")).toBe(false)
  const dark = tailShape(1, false)
  const light = tailShape(1, true)
  expect(light.ink).toBeGreaterThanOrEqual(1.5)
  expect(light.hair).toBeGreaterThanOrEqual(dark.hair)
  expect(dark).toEqual(shapeAt(44, 1))
})

test("leaves the other tiny shells as they were", () => {
  expect(shapeAt(24, 2).ink).toBe(1.4)
  expect(shapeAt(44, 2).ink).toBe(0.7)
})
