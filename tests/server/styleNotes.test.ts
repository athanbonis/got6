import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import type { EngineSnapshot } from "../../src/server/engine/engine.js"
import { createMemoryLeadDesk } from "../../src/server/lead/leadDesk.js"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { leadIntroText, leadMcpTools } from "../../src/server/lead/leadTools.js"
import { LEAD_NOTE_STYLE_TOOL, LEAD_TOOL_NAMES } from "../../src/server/engine/toolNames.js"
import { LEAD_TOOL_TIERS } from "../../src/server/lead/leadStructural.js"
import { createNoteLimiter, createStyleNotes, noteStyle, NOTES_PER_HOUR, type StyleNotes } from "../../src/server/settings/styleNotes.js"
import { registerStyleNotesRoutes } from "../../src/server/settings/styleNotesRoutes.js"
import { toneParagraph } from "../../src/shared/leadModes.js"
import { addNoteLine, checkNotesText, MAX_NOTE_LENGTH, MAX_NOTE_LINES, MAX_NOTES_BYTES, styleNotesParagraph } from "../../src/shared/styleNotes.js"

describe("style notes helpers", () => {
  test("an edit is trimmed, blank lines dropped, and over-long lines refused", () => {
    expect(checkNotesText("  short  \n\n  tight   replies \r\n")).toEqual({ ok: true, text: "short\ntight replies\n" })
    expect(checkNotesText("").ok).toBe(true)
    expect(checkNotesText("x".repeat(MAX_NOTE_LENGTH + 1)).ok).toBe(false)
    expect(checkNotesText("x".repeat(MAX_NOTE_LENGTH)).ok).toBe(true)
    expect(checkNotesText(Array.from({ length: MAX_NOTE_LINES + 1 }, (_, i) => `n${i}`).join("\n")).ok).toBe(false)
    expect(checkNotesText(Array.from({ length: MAX_NOTE_LINES }, (_, i) => `n${i}`).join("\n")).ok).toBe(true)
    expect(checkNotesText(5).ok).toBe(false)
  })

  test("the byte cap counts bytes, not characters", () => {
    const line = "é".repeat(MAX_NOTE_LENGTH)
    const text = Array.from({ length: 13 }, () => line).join("\n")
    expect(text.length).toBeLessThan(MAX_NOTES_BYTES)
    expect(checkNotesText(text).ok).toBe(false)
  })

  test("adding a line refuses blanks, long lines, repeats and a full file", () => {
    expect(addNoteLine("", " Keep it short. ")).toEqual({ ok: true, text: "Keep it short.\n" })
    expect(addNoteLine("Keep it short.\n", "keep it SHORT.").ok).toBe(false)
    expect(addNoteLine("", "   ").ok).toBe(false)
    expect(addNoteLine("", 7).ok).toBe(false)
    expect(addNoteLine("", "x".repeat(MAX_NOTE_LENGTH + 1)).ok).toBe(false)
    const full = Array.from({ length: MAX_NOTE_LINES }, (_, i) => `n${i}`).join("\n")
    const refused = addNoteLine(full, "one more")
    expect(refused.ok).toBe(false)
    const big = Array.from({ length: 12 }, (_, i) => `${i}${"é".repeat(MAX_NOTE_LENGTH - 3)}`).join("\n")
    expect(addNoteLine(big, "é".repeat(MAX_NOTE_LENGTH)).ok).toBe(false)
  })

  test("the paragraph is style only, and empty without notes", () => {
    expect(styleNotesParagraph("")).toBe("")
    expect(styleNotesParagraph(" \n\n")).toBe("")
    const text = styleNotesParagraph("Short.\nNo emoji.\n")
    expect(text).toContain("How the owner likes it:")
    expect(text).toContain("- Short.\n- No emoji.")
    expect(text).toContain("every fact, rule, limit and card above stays the same")
  })
})

function memoryNotes(initial = ""): { notes: StyleNotes; saved: () => string } {
  let text = initial
  return { notes: createStyleNotes({ load: async () => text, persist: async (next) => void (text = next) }), saved: () => text }
}

describe("the lead's prompt", () => {
  test("carries the notes next to the mode, and is unchanged without them", () => {
    const plain = leadIntroText("Boss", "memo", "wingman")
    expect(leadIntroText("Boss", "memo", "wingman", "")).toBe(plain)
    const withNotes = leadIntroText("Boss", "memo", "wingman", "Short.\n")
    expect(withNotes).toContain(toneParagraph("wingman"))
    expect(withNotes).toContain("How the owner likes it:\n- Short.")
    expect(withNotes.replace(`${styleNotesParagraph("Short.\n")}\n\n`, "")).toBe(plain)
    expect(plain).toContain(LEAD_NOTE_STYLE_TOOL)
    expect(plain).not.toContain("How the owner likes it")
  })
})

describe("note_style tool", () => {
  const snapshot: EngineSnapshot = { spaces: [{ id: "desk", label: "Lead desk" }], agents: [] }
  function list(offer: { notes: StyleNotes; limiter?: { take: () => boolean } } | null) {
    const desk = createMemoryLeadDesk()
    return leadMcpTools({
      active: () => "ok",
      snapshot: () => snapshot,
      messages: () => [],
      acknowledged: () => new Set(),
      waiting: () => new Map(),
      deskWorkspaceId: () => "desk",
      decisions: () => desk.data().decisions,
      addDecision: (decision) => desk.addDecision(decision),
      withdraw: (id, reason) => desk.close(id, { how: "withdrawn", at: "t", reason }),
      ...(offer ? { noteStyle: (input: unknown) => noteStyle(offer.notes, offer.limiter ?? createNoteLimiter(), input) } : {}),
    })
  }

  test("is a just-do lead tool, offered only where notes are kept", () => {
    const { notes } = memoryNotes()
    expect(LEAD_TOOL_NAMES).toContain(LEAD_NOTE_STYLE_TOOL)
    expect(LEAD_TOOL_TIERS[LEAD_NOTE_STYLE_TOOL]).toBe("just_do")
    expect(list({ notes }).map((tool) => tool.name)).toContain(LEAD_NOTE_STYLE_TOOL)
    expect(list(null).map((tool) => tool.name)).not.toContain(LEAD_NOTE_STYLE_TOOL)
  })

  test("adds a line, refuses over the caps, and stays under the hourly limit", async () => {
    const { notes, saved } = memoryNotes()
    const tool = list({ notes })?.find((one) => one.name === LEAD_NOTE_STYLE_TOOL)
    expect((await tool?.call({ note: "Keep replies to three lines." }))?.isError).toBe(false)
    expect(saved()).toBe("Keep replies to three lines.\n")
    expect((await tool?.call({ note: "x".repeat(MAX_NOTE_LENGTH + 1) }))?.isError).toBe(true)
    expect((await tool?.call({}))?.isError).toBe(true)
    expect(saved()).toBe("Keep replies to three lines.\n")
    const full = memoryNotes(Array.from({ length: MAX_NOTE_LINES }, (_, i) => `n${i}`).join("\n"))
    const refused = await list({ notes: full.notes })?.find((one) => one.name === LEAD_NOTE_STYLE_TOOL)?.call({ note: "extra" })
    expect(refused?.isError).toBe(true)
    expect(full.saved().split("\n")).toHaveLength(MAX_NOTE_LINES)
  })

  test("the limiter stops a flood", async () => {
    let now = 0
    const limiter = createNoteLimiter(() => now)
    const { notes } = memoryNotes()
    for (let i = 0; i < NOTES_PER_HOUR; i++) expect((await noteStyle(notes, limiter, { note: `n${i}` })).ok).toBe(true)
    expect((await noteStyle(notes, limiter, { note: "more" })).ok).toBe(false)
    now = 3_600_001
    expect((await noteStyle(notes, limiter, { note: "later" })).ok).toBe(true)
  })
})

describe("style notes routes", () => {
  let app: FastifyInstance
  let held: ReturnType<typeof memoryNotes>
  beforeEach(async () => {
    held = memoryNotes("Short.\n")
    app = Fastify()
    registerStyleNotesRoutes(app, held.notes)
    await app.ready()
  })
  afterEach(async () => {
    await app.close()
  })
  const put = (payload: unknown, headers: Record<string, string> = {}) => app.inject({ method: "PUT", url: "/api/style-notes", payload: JSON.stringify(payload), headers: { "content-type": "application/json", ...headers } })

  test("views, edits and resets", async () => {
    expect((await app.inject({ method: "GET", url: "/api/style-notes" })).json()).toEqual({ text: "Short.\n" })
    const saved = await put({ text: " Plain words. \n\nNo emoji." })
    expect(saved.json()).toEqual({ text: "Plain words.\nNo emoji.\n" })
    expect(held.saved()).toBe("Plain words.\nNo emoji.\n")
    const reset = await app.inject({ method: "DELETE", url: "/api/style-notes" })
    expect(reset.json()).toEqual({ text: "" })
    expect(held.saved()).toBe("")
  })

  test("refuses bad text and a big body", async () => {
    expect((await put({ text: "x".repeat(MAX_NOTE_LENGTH + 1) })).statusCode).toBe(400)
    expect((await put({ nope: 1 })).statusCode).toBe(400)
    expect((await put({ text: "a".repeat(20_000) })).statusCode).toBe(413)
    expect(held.saved()).toBe("Short.\n")
  })

  test("the lead cannot edit or reset", async () => {
    expect((await put({ text: "mine" }, { [LEAD_HEADER]: "1" })).statusCode).toBe(403)
    expect((await app.inject({ method: "DELETE", url: "/api/style-notes", headers: { [LEAD_HEADER]: "1" } })).statusCode).toBe(403)
    expect(held.saved()).toBe("Short.\n")
  })
})
