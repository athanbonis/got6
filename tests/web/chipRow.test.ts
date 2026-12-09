import { expect, test } from "vitest"
import { chipRow, sameLink } from "../../web/src/chipRow.js"
import { parseRichText } from "../../web/src/richText.js"

const PR = "https://github.com/acme/billing/pull/219"
const COMMIT = "https://github.com/acme/billing/commit/4f2c9a1d0e"
const JIRA = "https://acme.atlassian.net/browse/PAY-1234"
const chips = (text: string): string[] => chipRow(parseRichText(text)).map((chip) => chip.text)

test("a bare URL already shows inline, so it gets no chip", () => {
  expect(chips(`Opened ${PR}, pushed ${COMMIT}, ticket ${JIRA}.`)).toEqual([])
})

test("a labelled link whose ref is not on screen keeps a labelled chip", () => {
  const row = chipRow(parseRichText(`[Opened the fix](${PR}) for the rounding bug.`))
  expect(row.map((chip) => chip.text)).toEqual(["billing #219"])
  expect(row[0].url).toBe(PR)
  expect(chips(`[the push](${COMMIT})`)).toEqual(["billing 4f2c9a1"])
  expect(chips(`[the ticket](${JIRA})`)).toEqual(["PAY-1234"])
})

test("no chip when the ref is written in the text or the link's label", () => {
  expect(chips(`[#219](${PR}) is open`)).toEqual([])
  expect(chips(`PR #219 is open: [here](${PR})`)).toEqual([])
  expect(chips(`last push \`4f2c9a1\`, [see](${COMMIT})`)).toEqual([])
  expect(chips(`[here](${JIRA}) closes pay-1234`)).toEqual([])
})

test("a ref that only looks alike still gets its chip", () => {
  expect(chips(`#2190 and #21 [fix](${PR})`)).toEqual(["billing #219"])
  expect(chips(`PAY-12345 [ticket](${JIRA})`)).toEqual(["PAY-1234"])
})

test("the same link written twice gives one chip, and none if also bare", () => {
  expect(chips(`[a](${PR}) and [b](${PR}/files)`)).toEqual(["billing #219"])
  expect(chips(`[a](${PR}) and ${PR}`)).toEqual([])
})

test("links without a ref keep a short label", () => {
  expect(chips("[notes](https://docs.google.com/document/d/abcdefghij12/edit)")).toEqual(["Google doc"])
  expect(chips("[thread](https://acme.slack.com/archives/C123/p1700000000000100)")).toEqual(["Slack message"])
})

test("sameLink ignores host case, hash and end slash", () => {
  expect(sameLink("https://WWW.Example.com/a/#x")).toBe(sameLink("https://example.com/a"))
  expect(sameLink(PR)).toBe(sameLink(`${PR}/`))
})
