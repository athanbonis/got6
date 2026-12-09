import { expect, test } from "vitest"
import { parseRichText, type Block, type Inline } from "../../web/src/richText.js"
import { plainPaths } from "../../web/src/plainPaths.js"

function kinds(inlines: Inline[]): string[] {
  return inlines.flatMap((node) => ("children" in node && node.children ? [node.kind, ...kinds(node.children)] : [node.kind]))
}

function allKinds(blocks: Block[]): string[] {
  return blocks.flatMap((block) => {
    if ("content" in block) return kinds(block.content)
    if (block.kind === "table") return [...block.header, ...block.rows.flat()].flatMap(kinds)
    return []
  })
}

test("a plain-text path becomes plain text", () => {
  const blocks = parseRichText("See C:\\repo\\notes.md now")
  expect(allKinds(blocks)).toContain("path")
  const plain = plainPaths(blocks)
  expect(allKinds(plain)).not.toContain("path")
  expect(plain).toEqual([{ kind: "paragraph", content: [{ kind: "text", text: "See " }, { kind: "text", text: "C:\\repo\\notes.md" }, { kind: "text", text: " now" }] }])
})

test("a path in a code span stays code, and a labelled path keeps only its label", () => {
  const code = plainPaths([{ kind: "paragraph", content: [{ kind: "path", path: "/tmp/a.ts", posix: true, code: true }] }])
  expect(code).toEqual([{ kind: "paragraph", content: [{ kind: "code", text: "/tmp/a.ts" }] }])
  const labelled = plainPaths([{ kind: "paragraph", content: [{ kind: "path", path: "/tmp/a.ts", posix: true, code: false, children: [{ kind: "text", text: "the file" }] }] }])
  expect(labelled).toEqual([{ kind: "paragraph", content: [{ kind: "text", text: "the file" }] }])
})

test("paths inside bold, lists and tables are flattened too; links and the rest are untouched", () => {
  const blocks = parseRichText("**C:\\x\\y.md** and https://example.com\n\n- /tmp/z.ts\n\n| a |\n| - |\n| /tmp/q.ts |")
  const plain = plainPaths(blocks)
  expect(allKinds(plain)).not.toContain("path")
  expect(allKinds(plain)).toContain("bold")
  expect(allKinds(plain)).toContain("url")
  expect(plainPaths([{ kind: "code", language: null, text: "/tmp/a" }, { kind: "blank" }])).toEqual([{ kind: "code", language: null, text: "/tmp/a" }, { kind: "blank" }])
})
