import type { Block, Inline } from "./richText.js"

// Local paths as plain text, for the phone: it can't open files on the computer, so a path link there would be dead.
function inlines(content: Inline[]): Inline[] {
  return content.flatMap((node): Inline[] => {
    if (node.kind === "path") return node.children ? inlines(node.children) : [{ kind: node.code ? "code" : "text", text: node.path }]
    if (node.kind === "link" || node.kind === "bold" || node.kind === "italic" || node.kind === "strike") return [{ ...node, children: inlines(node.children) }]
    return [node]
  })
}

export function plainPaths(blocks: Block[]): Block[] {
  return blocks.map((block): Block => {
    if ("content" in block) return { ...block, content: inlines(block.content) }
    if (block.kind === "table") return { ...block, header: block.header.map(inlines), rows: block.rows.map((row) => row.map(inlines)) }
    return block
  })
}
