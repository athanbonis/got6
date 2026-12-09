import { describe, expect, test } from "vitest"
import { applyEdit } from "../../web/src/composeFormat.js"
import { SHORTCODES, shortcodeEmoji } from "../../web/src/emojiShortcodes.js"
import { emojiMatches, emojiPickEdit, emojiQuery, typedConversion, undoneCaret } from "../../web/src/emojiTyping.js"

// Types one character at the caret, the way the box sees it.
function type(before: string, caret: number, char: string): { after: string; caret: number } {
  return { after: before.slice(0, caret) + char + before.slice(caret), caret: caret + 1 }
}

function convert(before: string, char: string, caret = before.length): string | null {
  const typed = type(before, caret, char)
  const result = typedConversion(before, typed.after, typed.caret)
  return result === null ? null : applyEdit(typed.after, result.edit)
}

describe("shortcode data", () => {
  test("a few hundred names, each unique and plain", () => {
    expect(SHORTCODES.length).toBeGreaterThan(300)
    expect(new Set(SHORTCODES.map((entry) => entry.name)).size).toBe(SHORTCODES.length)
    for (const entry of SHORTCODES) {
      expect(entry.name).toMatch(/^[a-z0-9_+-]+$/)
      expect(entry.emoji).not.toBe("")
    }
    expect(shortcodeEmoji("thumbsup")).toBe("👍")
    expect(shortcodeEmoji("nope_not_here")).toBeNull()
  })
})

describe("emojiQuery", () => {
  test("needs a colon and at least two letters before the caret", () => {
    expect(emojiQuery(":thu", 4)).toEqual({ start: 0, end: 4, query: "thu" })
    expect(emojiQuery("hi :th", 6)).toEqual({ start: 3, end: 6, query: "th" })
    expect(emojiQuery(":t", 2)).toBeNull()
    expect(emojiQuery("thu", 3)).toBeNull()
  })

  test("not glued to a word, a time or a url", () => {
    expect(emojiQuery("abc:thu", 7)).toBeNull()
    expect(emojiQuery("at 10:30", 8)).toBeNull()
    expect(emojiQuery("see https://x.io/:abc", 21)).toBeNull()
  })

  test("only at the caret and not mid-word", () => {
    expect(emojiQuery(":thu rest", 4)).toEqual({ start: 0, end: 4, query: "thu" })
    expect(emojiQuery(":thumb", 4)).toBeNull()
    expect(emojiQuery(":thu ", 5)).toBeNull()
  })

  test("not inside code", () => {
    expect(emojiQuery("`a :thu", 7)).toBeNull()
    expect(emojiQuery("```\n:thu", 8)).toBeNull()
    expect(emojiQuery("`a` :thu", 8)).not.toBeNull()
  })
})

describe("emojiMatches", () => {
  test("prefix matches before substring matches, up to eight", () => {
    const names = emojiMatches("thu").map((entry) => entry.name)
    expect(names[0]).toBe("thumbsup")
    expect(names).toContain("thumbsdown")
    expect(emojiMatches("e").length).toBeLessThanOrEqual(8)
    const fire = emojiMatches("fire").map((entry) => entry.name)
    expect(fire[0]).toBe("fire")
    const prefixed = fire.map((name) => name.startsWith("fire"))
    expect(prefixed).toEqual([...prefixed].sort((a, b) => Number(b) - Number(a)))
    expect(prefixed).toContain(false)
  })

  test("one row per emoji and case does not matter", () => {
    const emojis = emojiMatches("THINK").map((entry) => entry.emoji)
    expect(new Set(emojis).size).toBe(emojis.length)
    expect(emojis[0]).toBe("🤔")
  })

  test("nothing for an unknown word", () => {
    expect(emojiMatches("zzqx")).toEqual([])
  })
})

describe("emojiPickEdit", () => {
  test("replaces the typed shortcode with the emoji and puts the caret after it", () => {
    const text = "ok :thu done"
    const query = emojiQuery(text, 7)
    expect(query).not.toBeNull()
    if (query === null) return
    const edit = emojiPickEdit(query, "👍")
    expect(applyEdit(text, edit)).toBe("ok 👍 done")
    expect(edit.selectionStart).toBe(3 + "👍".length)
  })
})

describe("typedConversion: shortcodes", () => {
  test("a closing colon turns a known shortcode into its emoji", () => {
    expect(convert("nice :thumbsup", ":")).toBe("nice 👍")
    expect(convert(":tada", ":")).toBe("🎉")
    expect(convert("a :+1", ":")).toBe("a 👍")
  })

  test("unknown names, glued words, code and urls stay", () => {
    expect(convert(":notanemoji", ":")).toBeNull()
    expect(convert("x:tada", ":")).toBeNull()
    expect(convert("`:tada", ":")).toBeNull()
    expect(convert("```\n:tada", ":")).toBeNull()
    expect(convert("https://x.io/:tada", ":")).toBeNull()
  })
})

describe("typedConversion: smileys", () => {
  const cases: Array<[string, string]> = [
    [":)", "🙂"],
    [":D", "😄"],
    [";)", "😉"],
    [":(", "🙁"],
    ["<3", "❤️"],
    [":P", "😛"],
  ]
  test.each(cases)("%s then a space", (smiley, emoji) => {
    expect(convert(`hi ${smiley}`, " ")).toBe(`hi ${emoji} `)
    expect(convert(smiley, " ")).toBe(`${emoji} `)
  })

  test("only when a space follows and nothing is glued before", () => {
    expect(convert("hi :)", "x")).toBeNull()
    expect(convert("hi:)", " ")).toBeNull()
    expect(convert("f(:)", " ")).toBeNull()
  })

  test("not inside code or a url", () => {
    expect(convert("`a :)", " ")).toBeNull()
    expect(convert("```js\nx = :)", " ")).toBeNull()
    expect(convert("https://x.io/a:)", " ")).toBeNull()
    expect(convert("`a` :)", " ")).toBe("`a` 🙂 ")
  })

  test("works in the middle of the text and leaves the rest alone", () => {
    const before = "a :) b :) c"
    expect(convert(before, " ", 9)).toBe("a :) b 🙂  c")
  })
})

describe("typedConversion: only what was just typed", () => {
  test("no conversion for pastes, deletions or replaced text", () => {
    expect(typedConversion("hi", "hi :) ", 6)).toBeNull()
    expect(typedConversion("hi :) x", "hi :) ", 6)).toBeNull()
    expect(typedConversion("hi :)x", "hi :) ", 6)).toBeNull()
  })

  test("the caret must sit just after the typed character", () => {
    expect(typedConversion("hi :)", "hi :) ", 5)).toBeNull()
  })
})

describe("undoneCaret", () => {
  test("when Ctrl+Z brings the typed text back, the caret goes after it", () => {
    const before = "hi :) there"
    const typed = type(before, 5, " ")
    const result = typedConversion(before, typed.after, typed.caret)
    if (result === null) throw new Error("expected a conversion")
    expect(applyEdit(typed.after, result.edit)).toBe("hi 🙂  there")
    expect(undoneCaret(result.undo, "hi :)  there")).toBe(6)
  })

  test("shortcodes come back with both colons", () => {
    const before = "go :rocket"
    const typed = type(before, before.length, ":")
    const result = typedConversion(before, typed.after, typed.caret)
    if (result === null) throw new Error("expected a conversion")
    expect(undoneCaret(result.undo, "go :rocket:")).toBe(11)
  })

  test("nothing for any other text", () => {
    const typed = type("hi :)", 5, " ")
    const result = typedConversion("hi :)", typed.after, typed.caret)
    if (result === null) throw new Error("expected a conversion")
    expect(undoneCaret(result.undo, "hi 🙂 x")).toBeNull()
    expect(undoneCaret(result.undo, "hi :)")).toBeNull()
  })
})
