import { expect, test } from "vitest"
import { changelogSectionText, inlinePieces, parseChangelog } from "../../src/shared/changelog.js"

const TEXT = `# Changelog

## Unreleased

### New
- Lead is the home page.
- Use \`got6 update\` to update.

### Fixed

### Removed
* Board tab.

## v1.2.0 - 2026-12-05

### Changed
- Calmer look.

## v1.1.0 - 2026-11-01

### Security
- Answers go to the right agent.
`

test("parses sections, groups and lines in file order, skipping empty groups", () => {
  const sections = parseChangelog(TEXT)
  expect(sections.map((section) => section.title)).toEqual(["Unreleased", "v1.2.0", "v1.1.0"])
  expect(sections[0]?.date).toBeNull()
  expect(sections[1]?.date).toBe("2026-12-05")
  expect(sections[0]?.groups).toEqual([
    { title: "New", lines: ["Lead is the home page.", "Use `got6 update` to update."] },
    { title: "Removed", lines: ["Board tab."] },
  ])
})

test("empty or unrelated text gives no sections", () => {
  expect(parseChangelog("")).toEqual([])
  expect(parseChangelog("just words\n- a bullet")).toEqual([])
})

test("finds one version's raw section", () => {
  expect(changelogSectionText(TEXT, "v1.2.0")).toBe("### Changed\n- Calmer look.")
  expect(changelogSectionText(TEXT, "v1.3.0")).toBeNull()
  expect(changelogSectionText("## v1.0.0\n\n## v0.9.0\n- x", "v1.0.0")).toBeNull()
})

test("splits code spans and leaves HTML as plain text", () => {
  expect(inlinePieces("Run `a b` now")).toEqual([
    { code: false, text: "Run " },
    { code: true, text: "a b" },
    { code: false, text: " now" },
  ])
  expect(inlinePieces("<b>x</b> `<i>`")).toEqual([
    { code: false, text: "<b>x</b> " },
    { code: true, text: "<i>" },
  ])
  expect(inlinePieces("one ` tick")).toEqual([{ code: false, text: "one ` tick" }])
})

test("links: http(s) only, anything else stays plain text", () => {
  expect(inlinePieces("See [docs](https://example.com/a?b=1) now")).toEqual([
    { code: false, text: "See " },
    { code: false, text: "docs", href: "https://example.com/a?b=1" },
    { code: false, text: " now" },
  ])
  expect(inlinePieces("[x](javascript:alert(1))")).toEqual([{ code: false, text: "x" }, { code: false, text: ")" }])
  expect(inlinePieces("[x](JaVaScRiPt:alert)")).toEqual([{ code: false, text: "x" }])
  expect(inlinePieces("[x](data:text/html,hi) [y](/rel)")).toEqual([
    { code: false, text: "x" },
    { code: false, text: " " },
    { code: false, text: "y" },
  ])
})

test("bold, code and HTML mix without becoming markup", () => {
  expect(inlinePieces("**big** `[a](https://x.io)` <b>t</b>")).toEqual([
    { code: false, text: "big", bold: true },
    { code: false, text: " " },
    { code: true, text: "[a](https://x.io)" },
    { code: false, text: " <b>t</b>" },
  ])
})
