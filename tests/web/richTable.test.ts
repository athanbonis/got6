import { expect, test } from "vitest"
import { collapsedText } from "../../web/src/derive.js"
import { linkButtons } from "../../web/src/linkKinds.js"
import { parseRichText, toPlainText, type Block, type Inline } from "../../web/src/richText.js"
import { splitTableRow, tableAlignments } from "../../web/src/richTable.js"

function text(value: string): Inline {
  return { kind: "text", text: value }
}

function cell(value: string): Inline[] {
  return value === "" ? [] : [text(value)]
}

function para(value: string): Block {
  return { kind: "paragraph", content: [text(value)] }
}

test("splitTableRow: outer pipes are optional and cells are trimmed", () => {
  expect(splitTableRow("| a | b |")).toEqual(["a", "b"])
  expect(splitTableRow("a | b")).toEqual(["a", "b"])
  expect(splitTableRow("  |a|  b  ")).toEqual(["a", "b"])
  expect(splitTableRow("| a | |")).toEqual(["a", ""])
})

test("splitTableRow: an escaped pipe stays in its cell", () => {
  expect(splitTableRow("| a \\| b | c |")).toEqual(["a | b", "c"])
  expect(splitTableRow("| a \\|")).toEqual(["a |"])
})

test("splitTableRow: a line without a pipe is not a row", () => {
  expect(splitTableRow("just text")).toBeNull()
  expect(splitTableRow("only \\| escaped")).toBeNull()
})

test("tableAlignments: dashes with optional colons", () => {
  expect(tableAlignments("| --- | :-- | --: | :-: |")).toEqual([null, "left", "right", "center"])
  expect(tableAlignments("-|-")).toEqual([null, null])
})

test("tableAlignments: anything else is not a separator", () => {
  expect(tableAlignments("---")).toBeNull()
  expect(tableAlignments("| -- x | --- |")).toBeNull()
  expect(tableAlignments("| : | --- |")).toBeNull()
  expect(tableAlignments("| a | b |")).toBeNull()
})

test("a pipe table becomes a table block", () => {
  expect(parseRichText("| Name | Size |\n| :--- | ---: |\n| a | 1 |\n| b | 2 |")).toEqual([
    {
      kind: "table",
      align: ["left", "right"],
      header: [cell("Name"), cell("Size")],
      rows: [
        [cell("a"), cell("1")],
        [cell("b"), cell("2")],
      ],
    },
  ])
})

test("cells get inline formatting, and an escaped pipe shows as a pipe", () => {
  const [table] = parseRichText("| a | b |\n|---|---|\n| **bold** `x` | one \\| two |")
  if (table.kind !== "table") throw new Error("not a table")
  expect(table.rows[0][0]).toEqual([{ kind: "bold", children: [text("bold")] }, text(" "), { kind: "code", text: "x" }])
  expect(table.rows[0][1]).toEqual([text("one | two")])
})

test("short rows are padded and extra cells dropped", () => {
  const [table] = parseRichText("| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |")
  if (table.kind !== "table") throw new Error("not a table")
  expect(table.rows).toEqual([
    [cell("1"), []],
    [cell("1"), cell("2")],
  ])
})

test("a table needs a matching separator right under the header", () => {
  expect(parseRichText("| a | b |\n| --- |\n| 1 | 2 |")[0].kind).toBe("paragraph")
  expect(parseRichText("a | b\nc | d")).toEqual([{ kind: "paragraph", content: [text("a | b\nc | d")] }])
})

test("a table ends at a blank line or a line without a pipe, and can follow a paragraph", () => {
  const blocks = parseRichText("Here:\n| a |\n|---|\n| 1 |\nafter\n\n| 2 |")
  expect(blocks.map((block) => block.kind)).toEqual(["paragraph", "table", "paragraph", "blank", "paragraph"])
  expect(blocks[0]).toEqual(para("Here:"))
  expect(blocks[2]).toEqual(para("after"))
})

test("a header-only table has no rows", () => {
  expect(parseRichText("| a | b |\n|---|---|")).toEqual([{ kind: "table", align: [null, null], header: [cell("a"), cell("b")], rows: [] }])
})

test("pipes in code fences stay code", () => {
  expect(parseRichText("```\n| a |\n|---|\n```")).toEqual([{ kind: "code", language: null, text: "| a |\n|---|" }])
})

test("toPlainText keeps the cells, one row per line", () => {
  expect(toPlainText("| a | **b** |\n|---|---|\n| 1 | 2 |")).toBe("a | b\n1 | 2")
})

test("links in cells get link buttons", () => {
  const blocks = parseRichText("| a |\n|---|\n| https://github.com/o/r/pull/1 |")
  expect(linkButtons(blocks).map((button) => button.url)).toEqual(["https://github.com/o/r/pull/1"])
})

test("a folded long table still starts as a table", () => {
  const rows = Array.from({ length: 30 }, (_, i) => `| ${i} | x |`)
  const source = ["| n | v |", "|---|---|", ...rows].join("\n")
  const folded = collapsedText(source)
  expect(folded).not.toBeNull()
  const blocks = parseRichText(folded ?? "", { preview: true })
  expect(blocks).toHaveLength(1)
  const [table] = blocks
  if (table.kind !== "table") throw new Error("not a table")
  expect(table.rows.length).toBe(10)
})
