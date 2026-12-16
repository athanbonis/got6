import { expect, test } from "vitest"
import { CUT_MARK, fitNotebook, hasNotebookHeading } from "../../src/server/handover/notebookFit.js"

const LIMIT = 8192
const fit = (text: string, limit = LIMIT): string => {
  const result = fitNotebook(text, limit)
  expect(result.text.length).toBeLessThanOrEqual(limit)
  return result.text
}
const marks = (text: string): number => text.split(CUT_MARK).length - 1
const filler = (length: number): string => "word ".repeat(Math.ceil(length / 5)).slice(0, length).trimEnd()

const LONE_HALF = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

const STATE = "Current state\nDone: the parser.\nNext: the docs."
const OWNER = "Owner preferences\nPlain words."
const LINKS = "Links\nhttps://example.test/pr/1"

test("a notebook that fits is left alone, also right at the limit", () => {
  const text = "a".repeat(LIMIT)
  expect(fitNotebook(text, LIMIT)).toEqual({ text, cut: false })
  expect(fitNotebook(`${text}b`, LIMIT).cut).toBe(true)
})

test("too long: Current state, Owner preferences and Links stay whole, the long others are shortened with a mark each", () => {
  const text = fit(`## Goal\nShip it.\n\n## Decisions\n${filler(9000)}\n\n## Open questions\n${filler(5000)}\n\n## ${STATE}\n\n## ${OWNER}\n\n## ${LINKS}`)
  for (const kept of [STATE, OWNER, LINKS]) expect(text).toContain(`## ${kept}`)
  expect(text).toContain("## Goal\nShip it.\n")
  expect(text).toContain("## Decisions\nword")
  expect(text).toContain("## Open questions\nword")
  expect(marks(text)).toBe(2)
  expect(text.length).toBeGreaterThan(LIMIT - 100)
})

test("headings at other levels, in other case, numbered, with notes, or in bold are known too", () => {
  for (const [state, owner, links] of [
    ["# CURRENT STATE (what is done, what is next)", "### owner preferences", "###### Links:"],
    ["## 4. Current state", "## 👤 Owner's preferences", "## **Links**"],
    ["**Current state**", "**Owner preferences:**", "__Links__:"],
  ]) {
    const text = fit(`# Notebook\n\n# Decisions\n${filler(12_000)}\n\n${state}\nstate-end\n\n${owner}\nowner-end\n\n${links}\nlinks-end`)
    expect(text).toContain(`${state}\nstate-end`)
    expect(text).toContain(`${owner}\nowner-end`)
    expect(text.endsWith(`${links}\nlinks-end`)).toBe(true)
    expect(marks(text)).toBe(1)
  }
})

test("deeper headings belong to a kept section", () => {
  const state = `## Current state\n### Done\nparser\n### Decisions today\n${filler(2000)}\n### Next\ndocs`
  expect(fit(`## Decisions\n${filler(12_000)}\n\n${state}\n\n## ${LINKS}`)).toContain(state)
})

test("a # line inside a code fence is no heading; a fence that never closes hides no section", () => {
  const state = "## Current state\n```sh\n# Goal\nmake\n```\nstate-end"
  expect(fit(`## Decisions\n${filler(12_000)}\n${state}`)).toContain(state)
  expect(fit(`## Decisions\n\`\`\`\n${filler(12_000)}\n\n## ${STATE}`)).toContain(`## ${STATE}`)
})

test("a fence cut open is closed, so the sections after it still read as sections", () => {
  const text = fit(`## Decisions\n\`\`\`\`ts\n${filler(12_000)}\n\`\`\`\`\n\n## ${STATE}`)
  expect(text).toContain(`\n\`\`\`\`\n${CUT_MARK}\n\n## Current state`)
})

test("without headings the start is kept, with a mark at the end", () => {
  const text = fit(`START ${filler(20_000)}`)
  expect(text.startsWith("START")).toBe(true)
  expect(text.endsWith(CUT_MARK)).toBe(true)
  expect(marks(text)).toBe(1)
})

test("one huge section, kept or not, is cut and says so", () => {
  for (const name of ["Decisions", "Current state"]) {
    const text = fit(`## ${name}\n${filler(50_000)}`)
    expect(text.startsWith(`## ${name}\nword`)).toBe(true)
    expect(text.endsWith(CUT_MARK)).toBe(true)
    expect(text.length).toBeGreaterThan(LIMIT - 50)
  }
})

test("a huge kept section leaves the small ones whole", () => {
  const text = fit(`## Goal\nShip it.\n\n## Current state\n${filler(50_000)}\n\n## ${OWNER}\n\n## ${LINKS}`)
  for (const whole of ["## Goal\nShip it.", `## ${OWNER}`, `## ${LINKS}`]) expect(text).toContain(whole)
  expect(marks(text)).toBe(1)
})

test("kept sections that together are over the limit share it; the others keep their first line", () => {
  const text = fit(`## Goal\n${filler(3000)}\n\n## Current state\n${filler(6000)}\n\n## Owner preferences\n${filler(6000)}\n\n## ${LINKS}`)
  for (const heading of ["## Goal\nword", "## Current state\nword", "## Owner preferences\nword", `## ${LINKS}`]) expect(text).toContain(heading)
  expect(marks(text)).toBe(3)
})

test("hundreds of small sections still fit, with the kept ones whole and a mark", () => {
  const many = Array.from({ length: 600 }, (_, index) => `## Note ${index}\nabcdefghijkl`).join("\n")
  const text = fit(`${many}\n## ${STATE}`)
  expect(text).toContain(`## ${STATE}`)
  expect(marks(text)).toBe(1)
  expect(marks(fit(Array.from({ length: 900 }, () => `## Links\nabcdefghijkl`).join("\n")))).toBe(1)
})

test("never half a surrogate pair, and Windows line ends are fine", () => {
  for (const pad of ["", "x"]) expect(fit(`## Decisions\r\n${pad}${"😀".repeat(9000)}\r\n\r\n## Links\r\nend`)).not.toMatch(LONE_HALF)
  expect(fit(`## Decisions\r\n${filler(9000)}\r\n\r\n## Links\r\nend`).endsWith("## Links\nend")).toBe(true)
})

test("every limit and length holds", () => {
  for (let limit = 60; limit < 1200; limit += 37) fit(`## Goal\n${filler(300)}\n\`\`\`\n${filler(200)}\n\`\`\`\n## Current state\n${filler(500)}\n\n## Links\n${filler(400)}`, limit)
})

test("a reply with a known heading looks like a notebook; an error or an answer does not", () => {
  expect(hasNotebookHeading("## Goal\nx")).toBe(true)
  expect(hasNotebookHeading("**Current state**\nx")).toBe(true)
  expect(hasNotebookHeading("API Error: overloaded")).toBe(false)
  expect(hasNotebookHeading("```\n# Goal\n```")).toBe(false)
})
