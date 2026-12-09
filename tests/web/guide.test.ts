import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"
import { guideSections } from "../../web/src/guide.js"
import { parseRichText } from "../../web/src/richText.js"

const faq = readFileSync(fileURLToPath(new URL("../../docs/faq.md", import.meta.url)), "utf8")

test("splits groups and questions, leaving out the title and intro", () => {
  const markdown = ["# Title", "", "Intro.", "", "## One", "", "### Q1?", "", "A1 line.", "", "- a", "- b", "", "### Q2?", "A2.", "## Two", "### Q3?", "A3."].join("\n")
  expect(guideSections(markdown)).toEqual([
    {
      title: "One",
      questions: [
        { question: "Q1?", answer: "A1 line.\n\n- a\n- b" },
        { question: "Q2?", answer: "A2." },
      ],
    },
    { title: "Two", questions: [{ question: "Q3?", answer: "A3." }] },
  ])
})

test("reads Windows line ends, and ignores questions before any group", () => {
  expect(guideSections("### Lost?\r\nNo.\r\n## G\r\n### Q?\r\nA.\r\n")).toEqual([{ title: "G", questions: [{ question: "Q?", answer: "A." }] }])
})

test("the FAQ has its four groups, each question answered", () => {
  const sections = guideSections(faq)
  expect(sections.map((section) => section.title)).toEqual(["What Got6 is", "How it works behind the scenes", "Safety and limits", "Troubleshooting"])
  for (const { questions } of sections) {
    expect(questions.length).toBeGreaterThan(0)
    for (const { answer } of questions) expect(answer).not.toBe("")
  }
})

test("the FAQ renders as plain lines and lists, without code blocks or quotes", () => {
  for (const { questions } of guideSections(faq)) {
    for (const { answer } of questions) {
      const kinds = new Set(parseRichText(answer).map((block) => block.kind))
      for (const kind of kinds) expect(["paragraph", "bullet", "numbered", "blank"]).toContain(kind)
    }
  }
})
