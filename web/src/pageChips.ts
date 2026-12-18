import type { Block, Inline } from "./richText.js"
import { artifactLineId } from "./artifactDraw.js"

export type PageLine = { path: string; label?: string }

const PAGE = /\.html?$/i
const LINE_KINDS = new Set<Block["kind"]>(["paragraph", "bullet", "numbered"])

function flat(nodes: readonly Inline[]): string {
  return nodes.map((node) => ("text" in node ? node.text : "children" in node && node.children ? flat(node.children) : "")).join("")
}

// A line that holds one local page and nothing else shows as the page chip in its place, not as a path.
export function pageLine(content: readonly Inline[]): PageLine | null {
  const rest = content.filter((node) => !(node.kind === "text" && node.text.trim() === ""))
  if (rest.length !== 1) return null
  const node = rest[0]
  if (node.kind !== "path" || !PAGE.test(node.path)) return null
  const label = node.children ? flat(node.children).trim() : ""
  return label === "" ? { path: node.path } : { path: node.path, label }
}

// The pages already shown as a chip on their own line, so the row under the bubble skips them.
export function pageLinePaths(blocks: readonly Block[]): Set<string> {
  const found = new Set<string>()
  for (const block of blocks) {
    if (!LINE_KINDS.has(block.kind) || !("content" in block)) continue
    const line = pageLine(block.content)
    if (line !== null) found.add(line.path)
  }
  return found
}

// A line that is only `artifact:<id>` (show_artifact's answer): the artifact chip in its place.
export function artifactLine(content: readonly Inline[]): string | null {
  const rest = content.filter((node) => !(node.kind === "text" && node.text.trim() === ""))
  return rest.length === 1 && rest[0].kind === "text" ? artifactLineId(rest[0].text) : null
}
