import { expect, test } from "vitest"
import { buildCard, hasHiddenChars, MAX_ARGS, MAX_CARD_CHARS, parseCommandInput, REFUSED_HIDDEN, REFUSED_LINES, REFUSED_SHAPE, REFUSED_TOO_LONG } from "../../src/server/lead/commandCard.js"

const base = { program: "gh", args: ["pr", "list"], folder: "/work/space" }

test("a program, a list of string arguments and a folder are taken as they are", () => {
  expect(parseCommandInput(base)).toEqual({ ok: true, input: base })
  expect(parseCommandInput({ program: "git", folder: "/work" })).toEqual({ ok: true, input: { program: "git", args: [], folder: "/work" } })
})

test("anything else in the shape is refused: a command line string, non-string arguments, no folder", () => {
  for (const bad of [null, "gh pr list", { program: "gh pr list" }, { ...base, args: "pr list" }, { ...base, args: ["a", 1] }, { ...base, program: "" }, { ...base, folder: "" }, { ...base, folder: 3 }, { args: [], folder: "/x" }]) {
    expect(parseCommandInput(bad)).toEqual({ ok: false, message: REFUSED_SHAPE })
  }
})

test("control characters, text-direction marks and invisible characters are refused wherever they are", () => {
  const bad = ["a\nb", "a\tb", "a\rb", "a\u0000b", "a\u001bb", "a\u007fb", "a\u202eb", "a\u2066b", "a\u200bb", "a\u200db", "a\u00adb", "a\ufeffb", "a\u3164b", "a\u00a0b", "a\u3000b", "a\u2028b", "a\ud800b", "a\u{e0041}b"]
  for (const text of bad) {
    expect(hasHiddenChars(text), JSON.stringify(text)).toBe(true)
    expect(parseCommandInput({ ...base, args: ["ok", text] })).toEqual({ ok: false, message: text.includes("\n") ? REFUSED_LINES : REFUSED_HIDDEN })
    expect(parseCommandInput({ ...base, program: text })).toEqual({ ok: false, message: REFUSED_HIDDEN })
    expect(parseCommandInput({ ...base, folder: text })).toEqual({ ok: false, message: REFUSED_HIDDEN })
  }
})

test("plain text, quotes, spaces and ordinary non-English letters are fine", () => {
  for (const text of ["--title", "fix: it's \"done\"", "two words", "über-straße", "日本語", "a\\b", "${HOME}", "x;y|z", ""]) expect(hasHiddenChars(text), text).toBe(false)
})

test("too many arguments, or a card that would not show in full, is refused rather than cut", () => {
  expect(parseCommandInput({ ...base, args: Array.from({ length: MAX_ARGS + 1 }, () => "a") })).toEqual({ ok: false, message: REFUSED_TOO_LONG })
  const parts = { program: "gh", file: "/usr/bin/gh", prefix: [], args: ["x".repeat(MAX_CARD_CHARS)], folder: "/work" }
  expect(buildCard(parts)).toEqual({ ok: false, message: REFUSED_TOO_LONG })
})

test("the card shows the program, its real file, every argument on its own line, and the real folder", () => {
  const card = buildCard({ program: "gh", file: "/usr/bin/gh", prefix: [], args: ["pr", "create", "--title", "a b", "", "say \"hi\""], folder: "/work/space" })
  if (!card.ok) throw new Error(card.message)
  expect(card.toolName).toBe("Run command")
  const lines = card.description.split("\n")
  expect(lines).toContain('Program: "gh"')
  expect(lines).toContain('Runs this file: "/usr/bin/gh"')
  expect(lines).toContain("Arguments (6), one per line:")
  expect(lines).toContain('  1: "pr"')
  expect(lines).toContain('  4: "a b"')
  expect(lines).toContain('  5: ""')
  expect(lines).toContain('  6: "say \\"hi\\""')
  expect(lines).toContain('Starts in the folder: "/work/space"')
  expect(card.description).toContain("not a sandbox")
})

test("two arguments are never run together on the card", () => {
  const joined = buildCard({ program: "git", file: "/usr/bin/git", prefix: [], args: ["commit -m x"], folder: "/w" })
  const split = buildCard({ program: "git", file: "/usr/bin/git", prefix: [], args: ["commit", "-m", "x"], folder: "/w" })
  if (!joined.ok || !split.ok) throw new Error("no card")
  expect(joined.description).not.toBe(split.description)
})

test("a script that runs first (a Windows npm shim) is on the card too", () => {
  const card = buildCard({ program: "tool", file: "C:\\node\\node.exe", prefix: ["C:\\npm\\tool.js"], args: [], folder: "C:\\w" })
  if (!card.ok) throw new Error(card.message)
  expect(card.description).toContain('With the script: "C:\\\\npm\\\\tool.js"')
  expect(card.description).toContain("Arguments: none")
})

test("a real path with a hidden character is refused, not shown", () => {
  expect(buildCard({ program: "x", file: "/bin/x\u202e", prefix: [], args: [], folder: "/w" })).toEqual({ ok: false, message: REFUSED_HIDDEN })
})
