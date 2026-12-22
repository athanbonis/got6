import { expect, test } from "vitest"
import { backgroundOf, contrastRatio, directionWords, evaluatePage, isInlineInText, loadMetrics, outcomeOf, parseColour, readMinutes, sentenceLengths, wordCount, type PageFacts, type ScopeFacts, type TapFact } from "../../src/shared/visualRules.js"

const scope = (over: Partial<ScopeFacts> = {}): ScopeFacts => ({ width: 390, scrollWidth: 390, texts: [], edges: [], clipped: [], boxes: [], taps: [], images: [], gaps: [], spacing: [], ...over })
const page = (over: Partial<PageFacts> = {}): PageFacts => ({ vw: 390, vh: 844, scrollWidth: 390, scrollHeight: 844, board: false, scope: scope(), frames: [], text: "One short line here.", listSizes: [], siblingMax: 0, domDepth: 3, listNesting: 0, colours: [], headings: 1, longestBlock: 4, ...over })
const tap = (over: Partial<TapFact> = {}): TapFact => ({ at: "button", tag: "button", display: "block", w: 100, h: 44, label: "Go", parentText: false, ...over })
const codes = (issues: { code: string }[]): string[] => issues.map((i) => i.code)

test("colours parse and contrast follows WCAG", () => {
  expect(parseColour("rgb(0, 0, 0)")).toEqual({ r: 0, g: 0, b: 0, a: 1 })
  expect(parseColour("rgba(10, 20, 30, 0.5)")?.a).toBe(0.5)
  expect(parseColour("nonsense")).toBeNull()
  const black = parseColour("rgb(0,0,0)")
  const white = parseColour("rgb(255,255,255)")
  if (black === null || white === null) throw new Error("parse")
  expect(contrastRatio(black, white)).toBeCloseTo(21, 0)
  expect(contrastRatio(white, white)).toBe(1)
})

test("the background is composited over white, and unknown behind an image", () => {
  expect(backgroundOf([], false)).toEqual({ r: 255, g: 255, b: 255, a: 1 })
  expect(backgroundOf(["rgb(0, 0, 0)"], false)?.r).toBe(0)
  expect(backgroundOf(["rgb(0, 0, 0)"], true)).toBeNull()
  const half = backgroundOf(["rgba(0, 0, 0, 0.5)"], false)
  expect(Math.round(half?.r ?? 0)).toBe(128)
})

test("low contrast is an error when far under, a warning when close; large text needs less", () => {
  const text = (fg: string, size = 16, weight = 400) => ({ at: "p", text: "hello world", fg, bg: [], bgImage: false, size, weight })
  expect(codes(evaluatePage(page({ scope: scope({ texts: [text("rgb(29, 28, 26)")] }) })).issues)).not.toContain("contrast")
  const far = evaluatePage(page({ scope: scope({ texts: [text("rgb(220, 220, 220)")] }) })).issues.find((i) => i.code === "contrast")
  expect(far?.sev).toBe("error")
  const near = evaluatePage(page({ scope: scope({ texts: [text("rgb(130, 130, 130)")] }) })).issues.find((i) => i.code === "contrast")
  expect(near?.sev).toBe("warn")
  // 3.5:1 passes at 28px but not at 16px.
  expect(codes(evaluatePage(page({ scope: scope({ texts: [text("rgb(130, 130, 130)", 28)] }) })).issues)).not.toContain("contrast")
})

test("an inline link in running text is exempt from tap size; a lone link is not", () => {
  expect(isInlineInText({ tag: "a", display: "inline", parentText: true })).toBe(true)
  expect(isInlineInText({ tag: "a", display: "inline", parentText: false })).toBe(false)
  expect(isInlineInText({ tag: "a", display: "inline-block", parentText: true })).toBe(false)
  expect(isInlineInText({ tag: "button", display: "inline", parentText: true })).toBe(false)
  const inline = evaluatePage(page({ scope: scope({ taps: [tap({ tag: "a", display: "inline", parentText: true, w: 60, h: 18 })] }) }))
  expect(codes(inline.issues)).not.toContain("tap-target")
  const lone = evaluatePage(page({ scope: scope({ taps: [tap({ tag: "a", display: "block", parentText: false, w: 60, h: 18 })] }) }))
  expect(lone.issues.find((i) => i.code === "tap-target")?.sev).toBe("error")
  // Under 44 on a phone is a warning, never an error.
  const phone = evaluatePage(page({ scope: scope({ taps: [tap({ h: 36 })] }) }))
  expect(phone.issues.find((i) => i.code === "tap-target")?.sev).toBe("warn")
})

test("a small jump link to a place on the page is a warning, never a hold; other small links still hold", () => {
  const jump = evaluatePage(page({ scope: scope({ taps: [tap({ tag: "a", display: "inline", w: 8, h: 17, label: "1", jump: true })] }) }))
  expect(jump.issues.find((i) => i.code === "tap-target")?.sev).toBe("warn")
  const away = evaluatePage(page({ scope: scope({ taps: [tap({ tag: "a", display: "inline", w: 8, h: 17, label: "1", jump: false })] }) }))
  expect(away.issues.find((i) => i.code === "tap-target")?.sev).toBe("error")
  const button = evaluatePage(page({ scope: scope({ taps: [tap({ w: 20, h: 20, jump: true })] }) }))
  expect(button.issues.find((i) => i.code === "tap-target")?.sev).toBe("warn")
  expect(outcomeOf([{ name: "desktop", page: page({ vw: 1280, scope: scope({ width: 1280, taps: [tap({ tag: "a", w: 41, h: 17, jump: true })] }) }) }])).toMatchObject({ state: "checked", errors: [] })
})

test("sideways scroll and edges are errors on a page", () => {
  const result = evaluatePage(page({ scope: scope({ scrollWidth: 600, edges: [{ at: "div.wide", right: 600 }] }) }))
  expect(codes(result.issues)).toEqual(expect.arrayContaining(["h-overflow", "element-overflow"]))
})

test("a board page skips page overflow and taps, and checks each frame at its own width", () => {
  const wide = scope({ width: 1280, scrollWidth: 1700, edges: [{ at: "div.row", right: 1700 }], taps: [tap({ w: 20, h: 20 })] })
  const board = evaluatePage(page({ vw: 1280, board: true, scope: wide }))
  expect(codes(board.issues)).not.toContain("h-overflow")
  expect(codes(board.issues)).not.toContain("tap-target")
  expect(codes(board.issues)).not.toContain("element-overflow")
  // The same facts without board mode are errors.
  expect(codes(evaluatePage(page({ vw: 1280, scope: wide })).issues)).toEqual(expect.arrayContaining(["h-overflow", "tap-target"]))
  const frame = { at: "div.frame", width: 390, scope: scope({ width: 390, scrollWidth: 520, taps: [tap({ w: 20, h: 20 })] }) }
  const bad = evaluatePage(page({ vw: 1280, board: true, scope: wide, frames: [frame] }))
  expect(bad.issues.filter((i) => i.sev === "error").map((i) => i.msg).join("|")).toContain("[390px frame]")
  expect(codes(bad.issues)).toEqual(expect.arrayContaining(["h-overflow", "tap-target"]))
  const good = evaluatePage(page({ vw: 1280, board: true, scope: wide, frames: [{ ...frame, scope: scope({ width: 390 }) }] }))
  expect(good.issues.filter((i) => i.sev === "error")).toEqual([])
})

test("overlapping text boxes are an error", () => {
  const boxes = [
    { at: "a", l: 0, t: 0, r: 100, b: 20 },
    { at: "b", l: 10, t: 5, r: 110, b: 25 },
  ]
  expect(codes(evaluatePage(page({ scope: scope({ boxes }) })).issues)).toContain("overlap")
})

test("words, sentences and reading time", () => {
  expect(wordCount("a b  c\nd")).toBe(4)
  expect(sentenceLengths("Short. This one has five words. Ok.")).toEqual([5])
  expect(readMinutes(230)).toBe(1)
  expect(readMinutes(115)).toBe(0.5)
  const m = loadMetrics(page({ text: "Two things need you. Read the short note, then pick one.", listSizes: [3, 7], scrollHeight: 1688 }))
  expect(m).toMatchObject({ words: 11, screens: 2, maxListItems: 7, maxSentenceWords: 7 })
})

test("load limits warn on a desktop view only, and never as errors", () => {
  const long = Array.from({ length: 600 }, () => "word").join(" ")
  const desktop = evaluatePage(page({ vw: 1280, text: long, listSizes: [12], longestBlock: 200 }))
  expect(codes(desktop.issues)).toEqual(expect.arrayContaining(["load-list", "load-reading", "load-wall"]))
  expect(desktop.issues.every((i) => i.sev === "warn")).toBe(true)
  expect(evaluatePage(page({ vw: 390, text: long, listSizes: [12] })).issues).toEqual([])
})

test("the outcome joins both views, names the phone ones and splits errors from warnings", () => {
  const desktop = page({ vw: 1280, scope: scope({ width: 1280, scrollWidth: 1280 }) })
  const phone = page({ scope: scope({ scrollWidth: 500 }) })
  const out = outcomeOf([
    { name: "desktop", page: desktop },
    { name: "phone", page: phone },
  ])
  expect(out.state).toBe("checked")
  if (out.state !== "checked") return
  expect(out.errors).toHaveLength(1)
  expect(out.errors[0]?.msg).toMatch(/^phone: /)
  expect(outcomeOf([])).toMatchObject({ state: "not_checked" })
})

test("place words in the text are one warning, never an error; plain left or right alone are fine", () => {
  expect(directionWords("Option B is on the right. See the table below, or the Left column above.")).toEqual(["on the right", "below", "left column", "above"])
  expect(directionWords("Two steps left. You were right. Leftover, belowground.")).toEqual([])
  const { issues } = evaluatePage(page({ text: "The chart on the right shows it." }))
  expect(issues.filter((i) => i.code === "direction-words")).toEqual([expect.objectContaining({ sev: "warn", msg: expect.stringContaining('"on the right"') })])
  expect(evaluatePage(page()).issues.some((i) => i.code === "direction-words")).toBe(false)
  const both = outcomeOf([{ name: "desktop", page: page({ vw: 1280, text: "See below." }) }, { name: "phone", page: page({ text: "See below." }) }])
  expect(both.state === "checked" && both.warnings.filter((i) => i.code === "direction-words").length).toBe(1)
  expect(both.state === "checked" && both.errors.length).toBe(0)
})
