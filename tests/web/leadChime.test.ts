import { expect, test } from "vitest"
import type { Message } from "../../src/shared/types.js"
import { playChime, readLeadSound, shouldChime, writeLeadSound, type ChimeInput } from "../../web/src/leadChime.js"

const reply = (paneId: string, id = "r"): Message => ({ id, paneId, workspaceId: "w1", agentName: "Got6", agentType: "x", at: "2026-11-25T10:00:00Z", kind: "reply", text: "Done.", transcriptPath: "" })

function input(extra: Partial<ChimeInput> = {}): ChimeInput {
  return { sound: true, hidden: true, message: reply("w9:p9"), notified: new Set(), leadPaneId: "w9:p9", ...extra }
}

test("chime: a new lead reply while the window is unfocused", () => {
  expect(shouldChime(input())).toBe(true)
})

test("chime: not when off, focused, already seen, not the lead, no lead, or old", () => {
  expect(shouldChime(input({ sound: false }))).toBe(false)
  expect(shouldChime(input({ hidden: false }))).toBe(false)
  expect(shouldChime(input({ notified: new Set(["r"]) }))).toBe(false)
  expect(shouldChime(input({ message: reply("w1:p1") }))).toBe(false)
  expect(shouldChime(input({ leadPaneId: null }))).toBe(false)
  expect(shouldChime(input({ after: "2026-11-25T10:00:00Z" }))).toBe(false)
  expect(shouldChime(input({ after: "2026-11-25T09:00:00Z" }))).toBe(true)
})

test("the sound choice is on by default and survives blocked storage", () => {
  const data = new Map<string, string>()
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) }
  expect(readLeadSound(store)).toBe(true)
  writeLeadSound(false, store)
  expect(readLeadSound(store)).toBe(false)
  const boom = (): never => {
    throw new Error("blocked")
  }
  expect(readLeadSound({ getItem: boom, setItem: boom })).toBe(true)
  expect(() => writeLeadSound(true, { getItem: boom, setItem: boom })).not.toThrow()
})

test("playing without Web Audio fails silently", () => {
  expect(() => playChime()).not.toThrow()
})

test("chime: never for the lead's quiet turn", () => {
  expect(shouldChime(input({ message: { ...reply("w9:p9"), text: "(quiet)", quiet: true } as Message }))).toBe(false)
  expect(shouldChime(input({ message: { ...reply("w9:p9"), text: " (Quiet)\n" } as Message }))).toBe(false)
})
