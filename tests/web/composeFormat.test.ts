import { describe, expect, test } from "vitest"
import { activeStyles, applyEdit, continueList, formatEdit, formatForKey, toggleInline, toggleList, type TextEdit } from "../../web/src/composeFormat.js"

// "|" marks the caret, "[" and "]" a selection.
function parse(marked: string): { value: string; start: number; end: number } {
  const caret = marked.indexOf("|")
  if (caret !== -1) return { value: marked.replace("|", ""), start: caret, end: caret }
  const start = marked.indexOf("[")
  const end = marked.indexOf("]") - 1
  return { value: marked.replace("[", "").replace("]", ""), start, end }
}

function show(value: string, edit: TextEdit): string {
  const next = applyEdit(value, edit)
  if (edit.selectionStart === edit.selectionEnd) return `${next.slice(0, edit.selectionStart)}|${next.slice(edit.selectionStart)}`
  return `${next.slice(0, edit.selectionStart)}[${next.slice(edit.selectionStart, edit.selectionEnd)}]${next.slice(edit.selectionEnd)}`
}

function inline(marked: string, style: "bold" | "italic" | "strike" | "code"): string {
  const { value, start, end } = parse(marked)
  return show(value, toggleInline(value, { start, end }, style))
}

function list(marked: string, style: "bullet" | "numbered"): string {
  const { value, start, end } = parse(marked)
  return show(value, toggleList(value, { start, end }, style))
}

function enter(marked: string): string | null {
  const { value, start, end } = parse(marked)
  const edit = continueList(value, { start, end })
  return edit === null ? null : show(value, edit)
}

describe("toggleInline", () => {
  test("wraps the selection and keeps it selected", () => {
    expect(inline("say [hello] now", "bold")).toBe("say **[hello]** now")
    expect(inline("say [hello] now", "italic")).toBe("say _[hello]_ now")
    expect(inline("say [hello] now", "strike")).toBe("say ~~[hello]~~ now")
    expect(inline("say [hello] now", "code")).toBe("say `[hello]` now")
  })

  test("leaves spaces around the selection outside the markers", () => {
    expect(inline("say[ hello ]now", "bold")).toBe("say **[hello]** now")
  })

  test("an empty selection puts the caret between new markers", () => {
    expect(inline("a |b", "bold")).toBe("a **|**b")
  })

  test("toggling twice gives back the text", () => {
    expect(inline("a **|**b", "bold")).toBe("a |b")
    expect(inline("say **[hello]** now", "bold")).toBe("say [hello] now")
  })

  test("unwraps a selection that includes its markers", () => {
    expect(inline("say [**hello**] now", "bold")).toBe("say [hello] now")
  })

  test("unwraps the span the caret sits in", () => {
    expect(inline("say **hel|lo** now", "bold")).toBe("say hel|lo now")
    expect(inline("x `a|b` y", "code")).toBe("x a|b y")
  })

  test("does not unwrap a span on another line or outside the caret", () => {
    expect(inline("**a** b|", "bold")).toBe("**a** b**|**")
    expect(inline("**a\nb|**", "bold")).toBe("**a\nb**|****")
  })

  test("bold and italic markers do not clash", () => {
    expect(inline("**[a]**", "italic")).toBe("**_[a]_**")
  })

  test("a selection over several lines wraps each line", () => {
    expect(inline("[one\n\ntwo]", "bold")).toBe("[**one**\n\n**two**]")
    expect(inline("[**one**\n**two**]", "bold")).toBe("[one\ntwo]")
  })
})

describe("toggleList", () => {
  test("prefixes the caret's line and moves the caret with it", () => {
    expect(list("ab|c", "bullet")).toBe("- ab|c")
    expect(list("x\nab|c", "numbered")).toBe("x\n1. ab|c")
  })

  test("starts a list on an empty line", () => {
    expect(list("|", "bullet")).toBe("- |")
  })

  test("prefixes each selected line, skipping blank ones, and numbers them", () => {
    expect(list("[a\n\nb\nc]", "numbered")).toBe("[1. a\n\n2. b\n3. c]")
    expect(list("[a\nb]", "bullet")).toBe("[- a\n- b]")
  })

  test("toggles off when every line already is that kind", () => {
    expect(list("[- a\n- b]", "bullet")).toBe("[a\nb]")
    expect(list("- ab|c", "bullet")).toBe("ab|c")
  })

  test("switches the kind of list", () => {
    expect(list("[- a\n- b]", "numbered")).toBe("[1. a\n2. b]")
  })

  test("a selection ending at a line start leaves that line alone", () => {
    expect(list("[a\n]b", "bullet")).toBe("[- a]\nb")
  })
})

describe("continueList", () => {
  test("adds the next item", () => {
    expect(enter("- one|")).toBe("- one\n- |")
    expect(enter("* one|")).toBe("* one\n* |")
    expect(enter("1. one|")).toBe("1. one\n2. |")
    expect(enter("  9. one|")).toBe("  9. one\n  10. |")
  })

  test("splits an item at the caret", () => {
    expect(enter("- on|e")).toBe("- on\n- |e")
  })

  test("an empty item ends the list", () => {
    expect(enter("- one\n- |")).toBe("- one\n|")
    expect(enter("1. one\n2. |")).toBe("1. one\n|")
  })

  test("is not about lists elsewhere", () => {
    expect(enter("hello|")).toBeNull()
    expect(enter("-|")).toBeNull()
    expect(enter("-| one")).toBeNull()
    expect(enter("[- one\nb]")).toBeNull()
    expect(enter("3.5 apples|")).toBeNull()
  })
})

describe("activeStyles", () => {
  function active(marked: string): string[] {
    const { value, start, end } = parse(marked)
    return [...activeStyles(value, { start, end })].sort()
  }

  test("reports the styles around the caret or selection", () => {
    expect(active("a **b|c** d")).toEqual(["bold"])
    expect(active("- **_x|_**")).toEqual(["bold", "bullet", "italic"])
    expect(active("[~~a~~]")).toEqual(["strike"])
    expect(active("plain|")).toEqual([])
    expect(active("[1. a\n2. b]")).toEqual(["numbered"])
  })
})

describe("formatForKey", () => {
  const key = (key: string, extra: Partial<Parameters<typeof formatForKey>[0]> = {}) =>
    formatForKey({ key, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...extra })

  test("maps the shortcuts", () => {
    expect(key("b")).toBe("bold")
    expect(key("B")).toBe("bold")
    expect(key("i")).toBe("italic")
    expect(key("e")).toBe("code")
    expect(key("X", { shiftKey: true })).toBe("strike")
    expect(key("*", { shiftKey: true, code: "Digit8" })).toBe("bullet")
    expect(key("&", { shiftKey: true, code: "Digit7" })).toBe("numbered")
    expect(key("b", { ctrlKey: false, metaKey: true })).toBe("bold")
  })

  test("leaves other keys alone", () => {
    expect(key("j")).toBeNull()
    expect(key("b", { ctrlKey: false })).toBeNull()
    expect(key("b", { altKey: true })).toBeNull()
    expect(key("x")).toBeNull()
    expect(key("b", { shiftKey: true })).toBeNull()
  })
})

test("formatEdit picks the list or inline toggle", () => {
  expect(applyEdit("a", formatEdit("a", { start: 0, end: 1 }, "bullet"))).toBe("- a")
  expect(applyEdit("a", formatEdit("a", { start: 0, end: 1 }, "bold"))).toBe("**a**")
})

test("Ctrl+K makes a link: the selection is its text and the address placeholder is selected", () => {
  expect(formatForKey({ key: "k", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })).toBe("link")
  expect(formatForKey({ key: "K", ctrlKey: false, metaKey: true, altKey: false, shiftKey: false })).toBe("link")
  expect(formatForKey({ key: "k", ctrlKey: true, metaKey: false, altKey: false, shiftKey: true })).toBeNull()
  const value = "see the docs now"
  const edit = formatEdit(value, { start: 8, end: 12 }, "link")
  const next = applyEdit(value, edit)
  expect(next).toBe("see the [docs](https://) now")
  expect(next.slice(edit.selectionStart, edit.selectionEnd)).toBe("https://")
  const empty = formatEdit("", { start: 0, end: 0 }, "link")
  expect(applyEdit("", empty)).toBe("[link](https://)")
  const url = "https://example.com/a"
  const fromUrl = formatEdit(url, { start: 0, end: url.length }, "link")
  expect(applyEdit(url, fromUrl)).toBe("[](https://example.com/a)")
  expect(fromUrl.selectionStart).toBe(1)
  expect(activeStyles(next, { start: 9, end: 9 }).has("link")).toBe(false)
})
