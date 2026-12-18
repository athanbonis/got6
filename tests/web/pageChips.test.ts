import { describe, expect, it } from "vitest"
import { pageLine, pageLinePaths } from "../../web/src/pageChips.js"
import { parseRichText } from "../../web/src/richText.js"

const P = "/home/me/Got6/spaces/x/report.html"

describe("pageLine", () => {
  it("takes a page alone on its line", () => {
    expect(pageLinePaths(parseRichText(`Done.\n\n${P}\n`))).toEqual(new Set([P]))
  })
  it("takes a page alone in a list item", () => {
    expect(pageLinePaths(parseRichText(`- ${P}`))).toEqual(new Set([P]))
  })
  it("keeps a page inside running text as a path", () => {
    expect(pageLinePaths(parseRichText(`See ${P} for the numbers.`)).size).toBe(0)
  })
  it("skips other files", () => {
    expect(pageLinePaths(parseRichText("/home/me/notes.md")).size).toBe(0)
  })
  it("keeps a Markdown label", () => {
    const [block] = parseRichText(`[The report](${P})`)
    expect(block.kind === "paragraph" ? pageLine(block.content) : null).toEqual({ path: P, label: "The report" })
  })
})
