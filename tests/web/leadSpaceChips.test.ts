import { describe, expect, test } from "vitest"
import type { DoneEntry } from "../../src/shared/leadDone.js"
import type { Message, Space } from "../../src/shared/types.js"
import { messageSpaces } from "../../web/src/leadSpaceChips.js"

const space = (id: string, label: string, emoji?: string): Space => ({ id, label, emoji }) as Space
const SPACES = [space("a", "Orderify PRD-2.9", "🛒"), space("b", "Orderify PRD-1.4"), space("c", "Got6", "🖥️"), space("d", "Fourth"), space("desk", "Lead")]
const reply = (id: string, at: string, extra: object = {}): Message => ({ kind: "reply", id, at, text: "mentions Got6 in words", paneId: "lead", workspaceId: "desk", transcriptPath: "", ...extra }) as Message
const prompt = (id: string, at: string): Message => ({ kind: "prompt", id, at, text: "hi", paneId: "lead", workspaceId: "desk", queued: false }) as Message
const done = (at: string, ...ids: (string | null)[]): DoneEntry => ({
  at,
  tool: "send_to_agent",
  summary: "",
  result: "sent",
  targets: ids.map((id) => ({ kind: "agent", id: `p-${id}`, name: "x", workspaceId: id })),
})

describe("messageSpaces", () => {
  test("a reply is about the spaces its turn targeted, with emoji and name", () => {
    const out = messageSpaces([prompt("m0", "2026-12-15T10:00:00Z"), reply("r1", "2026-12-15T10:05:00Z")], [done("2026-12-15T10:02:00Z", "a")], SPACES, "desk")
    expect(out.get("r1")).toEqual({ chips: [{ id: "a", label: "Orderify PRD-2.9", emoji: "🛒" }], more: 0 })
  })

  test("no chip without a target, and the text is never read", () => {
    const out = messageSpaces([reply("r1", "2026-12-15T10:05:00Z")], [], SPACES, "desk")
    expect(out.has("r1")).toBe(false)
  })

  test("a space without an emoji has none", () => {
    const out = messageSpaces([reply("r1", "2026-12-15T10:05:00Z")], [done("2026-12-15T10:01:00Z", "b")], SPACES, "desk")
    expect(out.get("r1")?.chips[0]).toEqual({ id: "b", label: "Orderify PRD-1.4", emoji: null })
  })

  test("two spaces in one turn, each once, in the order touched", () => {
    const out = messageSpaces([reply("r1", "2026-12-15T10:05:00Z")], [done("2026-12-15T10:01:00Z", "c", "a"), done("2026-12-15T10:02:00Z", "c")], SPACES, "desk")
    expect(out.get("r1")?.chips.map((chip) => chip.id)).toEqual(["c", "a"])
  })

  test("more than two: the first two and a count", () => {
    const out = messageSpaces([reply("r1", "2026-12-15T10:05:00Z")], [done("2026-12-15T10:01:00Z", "a", "b", "c", "d")], SPACES, "desk")
    expect(out.get("r1")).toMatchObject({ more: 2 })
    expect(out.get("r1")?.chips).toHaveLength(2)
  })

  test("only the turn counts: before the previous message or after this one is not it", () => {
    const messages = [reply("r1", "2026-12-15T10:05:00Z"), reply("r2", "2026-12-15T10:10:00Z")]
    const entries = [done("2026-12-15T10:01:00Z", "a"), done("2026-12-15T10:07:00Z", "b"), done("2026-12-15T10:12:00Z", "c")]
    const out = messageSpaces(messages, entries, SPACES, "desk")
    expect(out.get("r1")?.chips.map((chip) => chip.id)).toEqual(["a"])
    expect(out.get("r2")?.chips.map((chip) => chip.id)).toEqual(["b"])
  })

  test("the desk, unknown spaces and targets with no space are left out; quiet replies get none", () => {
    const entries = [done("2026-12-15T10:01:00Z", "desk", "gone", null)]
    expect(messageSpaces([reply("r1", "2026-12-15T10:05:00Z")], entries, SPACES, "desk").has("r1")).toBe(false)
    expect(messageSpaces([reply("r1", "2026-12-15T10:05:00Z", { quiet: true })], [done("2026-12-15T10:01:00Z", "a")], SPACES, "desk").has("r1")).toBe(false)
  })

  test("a reply's stored spaces count, reads included, and the Done feed is not mixed in", () => {
    const out = messageSpaces([reply("r1", "2026-12-15T10:05:00Z", { spaces: ["c"] })], [done("2026-12-15T10:01:00Z", "a")], SPACES, "desk")
    expect(out.get("r1")?.chips.map((chip) => chip.id)).toEqual(["c"])
  })

  test("an old reply without the field falls back to the Done feed; a stored empty list means no chip", () => {
    const entries = [done("2026-12-15T10:01:00Z", "a")]
    expect(messageSpaces([reply("old", "2026-12-15T10:05:00Z")], entries, SPACES, "desk").get("old")?.chips.map((chip) => chip.id)).toEqual(["a"])
    expect(messageSpaces([reply("new", "2026-12-15T10:05:00Z", { spaces: [] })], entries, SPACES, "desk").has("new")).toBe(false)
  })

  test("stored spaces that are gone, the desk, or repeated are cleaned; over two gives +N", () => {
    const out = messageSpaces([reply("r1", "2026-12-15T10:05:00Z", { spaces: ["gone", "desk", "a", "a", "b", "c"] })], [], SPACES, "desk")
    expect(out.get("r1")?.chips.map((chip) => chip.id)).toEqual(["a", "b"])
    expect(out.get("r1")?.more).toBe(1)
  })
})
