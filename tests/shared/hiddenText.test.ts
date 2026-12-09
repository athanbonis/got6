import { expect, test } from "vitest"
import { plainLine } from "../../src/shared/panelText.js"
import { visibleText, withoutHidden } from "../../src/shared/hiddenText.js"

test("withoutHidden drops controls, bidi overrides and zero-width characters; keeps newlines and tabs", () => {
  expect(withoutHidden("a‮b​c﻿d\u0007e\u001b[31m\u0085f⁦g؜h\r\ni\tj")).toBe("abcde[31mfgh\ni\tj")
  expect(withoutHidden("plain ünïcode ✓")).toBe("plain ünïcode ✓")
})

test("plainLine: one line, no hidden characters, capped", () => {
  expect(plainLine("  CI ‮gniliaf‬ \n  on​ main\u0000 ", 100)).toBe("CI gniliaf on main")
  expect(plainLine("a\u0007 ​ b", 100)).toBe("a b")
  expect(plainLine("abcdef", 4)).toBe("abc…")
})

test("withoutHidden drops tag characters, invisible fillers, annotation marks and variation selectors but U+FE0F", () => {
  const hidden = "\u{E0001}\u{E0041}\u{E007F}\u00AD\u034F\u115F\u1160\u3164\uFFA0\u180E\uFFF9\uFFFA\uFFFB\uFE00\uFE0E"
  expect(withoutHidden(`a${hidden}b`)).toBe("ab")
  expect(withoutHidden("a\u200Db")).toBe("ab")
  expect(visibleText("x\u{E0041}\u00ADy")).toBe("x[U+E0041][U+00AD]y")
})

test("withoutHidden keeps real emoji: U+FE0F, skin tones and joined sequences", () => {
  for (const emoji of ["❤️", "👍🏽", "👨‍👩‍👧", "🏳️‍🌈", "👩🏽‍💻", "✓"]) expect(withoutHidden(`ok ${emoji} done`)).toBe(`ok ${emoji} done`)
  expect(plainLine("Nice ❤️ 👍🏽\u{E0041}", 100)).toBe("Nice ❤️ 👍🏽")
})
