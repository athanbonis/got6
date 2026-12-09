import { describe, expect, test } from "vitest"
import { insideOpenFence, isFencedSelection, toggleFence } from "../../web/src/codeFence.js"
import { activeStyles, applyEdit, toggleInline } from "../../web/src/composeFormat.js"

// "[" and "]" mark the selection.
function fence(marked: string): string {
  const start = marked.indexOf("[")
  const end = marked.indexOf("]") - 1
  const value = marked.replace("[", "").replace("]", "")
  const edit = toggleFence(value, { start, end })
  const next = applyEdit(value, edit)
  return `${next.slice(0, edit.selectionStart)}[${next.slice(edit.selectionStart, edit.selectionEnd)}]${next.slice(edit.selectionEnd)}`
}

describe("toggleFence", () => {
  test("puts the selected lines in a block", () => {
    expect(fence("[a\nb]")).toBe("```\n[a\nb]\n```")
  })

  test("the fences go on their own lines", () => {
    expect(fence("x [a\nb] y")).toBe("x \n```\n[a\nb]\n```\n y")
  })

  test("whole lines keep their last newline outside", () => {
    expect(fence("[a\nb\n]c")).toBe("```\n[a\nb]\n```\nc")
  })

  test("toggling a block takes the fences off", () => {
    expect(fence("[```\na\nb\n```]")).toBe("[a\nb]")
    expect(fence("[```ts\na\n```]")).toBe("[a]")
  })

  test("Ctrl+E on several lines makes a block, not per-line code", () => {
    const edit = toggleInline("a\nb", { start: 0, end: 3 }, "code")
    expect(applyEdit("a\nb", edit)).toBe("```\na\nb\n```")
  })

  test("a selected block counts as code", () => {
    expect(isFencedSelection("```\na\n```\n", { start: 0, end: 11 })).toBe(true)
    expect([...activeStyles("```\na\n```", { start: 0, end: 9 })]).toContain("code")
    expect(isFencedSelection("a\nb", { start: 0, end: 3 })).toBe(false)
  })
})

describe("insideOpenFence", () => {
  const at = (marked: string): boolean => insideOpenFence(marked.replace("|", ""), marked.indexOf("|"))

  test("on a line that opens a block", () => {
    expect(at("```|")).toBe(true)
    expect(at("```ts|")).toBe(true)
  })

  test("inside a block still open", () => {
    expect(at("```\nconst a = 1|")).toBe(true)
    expect(at("hi\n```\n\n|")).toBe(true)
  })

  test("not on the closing line or after it", () => {
    expect(at("```\na\n```|")).toBe(false)
    expect(at("```\na\n```\nmore|")).toBe(false)
  })

  test("not in plain text or inline code", () => {
    expect(at("hello|")).toBe(false)
    expect(at("say `x`|")).toBe(false)
  })

  test("a second block opens again", () => {
    expect(at("```\na\n```\n```\nb|")).toBe(true)
  })
})
