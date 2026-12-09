import { describe, expect, test } from "vitest"
import { expandPastes, isLongPaste, lineCount, normalizePaste, pasteLabel, pastedSegments, pasteToken, pasteTokens, tokenDeleteEdit } from "../../web/src/pastedText.js"

const lines = (count: number): string => Array.from({ length: count }, (_, i) => `line ${i}`).join("\n")
const kept = new Map([
  [1, "first\npaste"],
  [2, "second"],
])
const lookup = (id: number): string | undefined => kept.get(id)
const known = (id: number): boolean => kept.has(id)

describe("isLongPaste", () => {
  test("over 1,500 characters or 30 lines", () => {
    expect(isLongPaste("x".repeat(1500))).toBe(false)
    expect(isLongPaste("x".repeat(1501))).toBe(true)
    expect(isLongPaste(lines(30))).toBe(false)
    expect(isLongPaste(lines(31))).toBe(true)
  })

  test("a trailing newline is not a line", () => {
    expect(lineCount("a\nb\n")).toBe(2)
    expect(isLongPaste(`${lines(30)}\n`)).toBe(false)
  })

  test("Windows line ends count once", () => {
    expect(normalizePaste("a\r\nb\rc")).toBe("a\nb\nc")
    expect(isLongPaste(lines(30).replaceAll("\n", "\r\n"))).toBe(false)
  })
})

describe("labels", () => {
  test("lines, or characters for one long line", () => {
    expect(pasteLabel(lines(120))).toBe("Pasted text · 120 lines")
    expect(pasteLabel("x".repeat(2000))).toBe("Pasted text · 2,000 characters")
    expect(pasteToken(3, lines(40))).toBe("[Pasted text #3 · 40 lines]")
  })
})

describe("expandPastes", () => {
  test("puts each paste in its placeholder's place and marks where", () => {
    const value = `see ${pasteToken(1, "x")} and ${pasteToken(2, "x")}!`
    const { text, pastes } = expandPastes(value, lookup)
    expect(text).toBe("see first\npaste and second!")
    expect(pastes.map((range) => text.slice(range.start, range.end))).toEqual(["first\npaste", "second"])
  })

  test("plain text and unknown placeholders stay as typed", () => {
    expect(expandPastes("no pastes", lookup)).toEqual({ text: "no pastes", pastes: [] })
    expect(expandPastes("[Pasted text #9 · 3 lines]", lookup)).toEqual({ text: "[Pasted text #9 · 3 lines]", pastes: [] })
  })

  test("a copied placeholder is never sent twice", () => {
    const token = pasteToken(2, "x")
    const { text, pastes } = expandPastes(`${token} ${token}`, lookup)
    expect(text).toBe(`second ${token}`)
    expect(pastes).toEqual([{ start: 0, end: 6 }])
  })
})

describe("tokenDeleteEdit", () => {
  const token = pasteToken(1, "x")
  const value = `a ${token} b`
  const end = 2 + token.length

  test("Backspace at a placeholder's end takes all of it", () => {
    expect(tokenDeleteEdit(value, { start: end, end }, "Backspace", known)).toMatchObject({ start: 2, end, text: "" })
  })

  test("Delete at its start takes all of it", () => {
    expect(tokenDeleteEdit(value, { start: 2, end: 2 }, "Delete", known)).toMatchObject({ start: 2, end, text: "" })
  })

  test("leaves other keys, selections and plain text alone", () => {
    expect(tokenDeleteEdit(value, { start: 1, end: 1 }, "Backspace", known)).toBeNull()
    expect(tokenDeleteEdit(value, { start: 2, end: 2 }, "Backspace", known)).toBeNull()
    expect(tokenDeleteEdit(value, { start: 2, end: end }, "Backspace", known)).toBeNull()
    expect(tokenDeleteEdit(value, { start: end, end }, "x", known)).toBeNull()
  })

  test("finds only kept placeholders", () => {
    expect(pasteTokens(`${token} [Pasted text #7 · 2 lines]`, known)).toEqual([{ id: 1, start: 0, end: token.length }])
  })
})

describe("pastedSegments", () => {
  test("splits a sent message around its pastes", () => {
    expect(pastedSegments("see PASTE now", [{ start: 4, end: 9 }])).toEqual([
      { kind: "text", text: "see " },
      { kind: "paste", text: "PASTE" },
      { kind: "text", text: " now" },
    ])
  })

  test("a message without pastes is one text part", () => {
    expect(pastedSegments("hi", undefined)).toEqual([{ kind: "text", text: "hi" }])
  })

  test("a paste that is the whole message", () => {
    expect(pastedSegments("PASTE", [{ start: 0, end: 5 }])).toEqual([{ kind: "paste", text: "PASTE" }])
  })
})
